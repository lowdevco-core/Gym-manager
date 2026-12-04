from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Q
from rest_framework import serializers, viewsets
from rest_framework.decorators import action, api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from billing.services import next_member_code
from core.models import Gym
from core.push import notify_staff
from core.throttles import throttle
from core.services import audit, normalize_phone, send_email
from core.views import GymScoped, resolve_branch, resolve_branch_id
from members.models import Member

from .models import Lead, LeadNote


class LeadNoteSerializer(serializers.ModelSerializer):
    by = serializers.CharField(source="by.display_name", default=None)

    class Meta:
        model = LeadNote
        fields = ["id", "note", "by", "created_at"]


class LeadSerializer(serializers.ModelSerializer):
    notes = LeadNoteSerializer(many=True, read_only=True)

    class Meta:
        model = Lead
        fields = ["id", "name", "phone", "email", "source", "interest", "status", "trial_date", "assigned_to", "member",
                  "created_on", "notes"]
        read_only_fields = ["member", "created_on"]

    def validate_phone(self, v):
        if not (v := normalize_phone(v)):
            raise serializers.ValidationError("Enter a 10-digit mobile number.")
        return v

    def validate_assigned_to(self, u):
        if u and u.gym_id != self.context["request"].user.gym_id:
            raise serializers.ValidationError("Unknown staff member.")
        return u

    def validate(self, d):
        # booking a trial date moves an early-stage lead to "trial booked"
        status = d.get("status", getattr(self.instance, "status", Lead.NEW))
        if d.get("trial_date") and status in (Lead.NEW, Lead.CONTACTED):
            d["status"] = Lead.TRIAL
        if d.get("status") == Lead.JOINED and not getattr(self.instance, "member_id", None):
            raise serializers.ValidationError("Use 'Convert to member' to mark a lead as joined.")
        return d


def welcome(lead):
    send_email(lead.gym, lead.email, "lead_welcome", lead=lead, name=lead.name)


class LeadViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Lead.objects.prefetch_related("notes__by")
    serializer_class = LeadSerializer
    http_method_names = ["get", "post", "patch"]

    def get_queryset(self):
        qs = super().get_queryset()
        bid = resolve_branch_id(self.request)
        if bid is not None:
            qs = qs.filter(branch_id=bid)
        p = self.request.query_params
        if st := p.get("status"):
            qs = qs.filter(status__in=Lead.OPEN) if st == "open" else qs.filter(status=st)
        if q := p.get("q"):
            qs = qs.filter(Q(name__icontains=q) | Q(phone__contains=q))
        return qs

    def perform_create(self, s):
        u = self.request.user
        branch = resolve_branch(self.request) or u.branch
        lead = s.save(gym_id=u.gym_id, branch=branch, assigned_to=s.validated_data.get("assigned_to") or u)
        audit(u, "lead.create", lead, name=lead.name, source=lead.source)
        welcome(lead)

    def perform_update(self, s):
        audit(self.request.user, "lead.update", s.save(), data=self.request.data)

    @action(detail=True, methods=["post"])
    def note(self, request, pk=None):
        lead = self.get_object()
        text = (request.data.get("note") or "").strip()[:300]
        if not text:
            return Response({"detail": "Write a note."}, status=400)
        LeadNote.objects.create(lead=lead, note=text, by=request.user)
        if lead.status == Lead.NEW:
            lead.status = Lead.CONTACTED
            lead.save(update_fields=["status"])
        lead = self.get_queryset().get(pk=lead.pk)
        return Response(LeadSerializer(lead).data)

    @action(detail=True, methods=["post"])
    def convert(self, request, pk=None):
        """Lead -> member in one click. Billing happens next on the member page."""
        lead = self.get_object()
        if lead.member_id:
            return Response({"member": lead.member_id})
        gym = request.user.gym
        branch = lead.branch or request.user.branch or gym.branches.first()
        if branch is None:
            return Response({"detail": "Create a branch first (Settings)."}, status=400)
        with transaction.atomic():
            # a returning ex-member enquiring again: reuse their record so history, dues and referrals stay in one place
            m = Member.objects.filter(gym=gym, phone=lead.phone).first() or Member.objects.create(
                gym=gym, branch=branch, code=next_member_code(gym), name=lead.name, phone=lead.phone, email=lead.email)
            lead.member, lead.status = m, Lead.JOINED
            lead.save(update_fields=["member", "status"])
        audit(request.user, "lead.convert", lead, member=m.code)
        return Response({"member": m.id}, status=201)


@api_view(["POST"])
@authentication_classes([])  # public form: no session, so no CSRF; the secret token in the URL identifies the gym
@permission_classes([AllowAny])
@throttle("lead")
def public_lead(request, token):
    """Website forms, Instagram/Facebook lead ads (via n8n/Zapier) post here.
    Rate limited per IP (generous: Zapier/n8n send every gym's leads from a few shared IPs)."""
    gym = Gym.objects.filter(lead_token=token).first()
    if not gym:
        return Response({"detail": "Unknown form."}, status=404)
    name = str(request.data.get("name") or "").strip()[:200]
    phone = normalize_phone(request.data.get("phone"))
    if not name or not phone:
        return Response({"detail": "Name and a valid phone are required."}, status=400)
    sources = {s for s, _ in Lead.SOURCES}
    source = request.data.get("source") if request.data.get("source") in sources else "website"
    interest = str(request.data.get("interest") or request.data.get("message") or "")[:200]
    email = str(request.data.get("email") or "").strip()[:254]
    try:
        validate_email(email) if email else None
    except DjangoValidationError:
        email = ""  # a typo in the address shouldn't lose the lead
    existing = Lead.objects.filter(gym=gym, phone=phone, status__in=Lead.OPEN).first()
    if existing:  # same person enquiring again: note it, don't create a duplicate or re-send the welcome
        LeadNote.objects.create(lead=existing, note=f"Enquired again via {source}: {interest}"[:300])
        return Response({"ok": True})
    lead = Lead.objects.create(gym=gym, branch=gym.branches.first(), name=name, phone=phone, email=email, source=source,
                               interest=interest)
    welcome(lead)
    notify_staff(gym, f"New lead: {name}", f"{source.title()} enquiry{': ' + interest if interest else ''}")
    return Response({"ok": True}, status=201)
