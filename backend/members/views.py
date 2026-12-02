import csv
import io
from datetime import date, timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpResponse
from django.utils import timezone
from django.db.models import Max, Q
from rest_framework import serializers, status, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response

from billing import services as billing
from billing.models import Payment
from core.models import Branch, MessageLog
from core.permissions import AnyStaff, IsOwner, OwnerWritesOnly
from core.services import audit, normalize_phone, send_email
from core.views import GymScoped, resolve_branch, resolve_branch_id

from . import importer, services
from .models import EXPIRING_DAYS, Attendance, BiometricDevice, Member, Membership, Plan, PlanPrice


class PlanPriceSerializer(serializers.ModelSerializer):
    class Meta:
        model = PlanPrice
        fields = ["id", "price", "effective_from"]


class PlanSerializer(serializers.ModelSerializer):
    current_price = serializers.SerializerMethodField()
    prices = PlanPriceSerializer(many=True, read_only=True)
    price = serializers.IntegerField(write_only=True, required=False, min_value=0, help_text="paise; sets today's price")

    class Meta:
        model = Plan
        fields = ["id", "name", "kind", "months", "days", "all_branches", "is_active", "current_price", "prices", "price"]

    def get_current_price(self, p):
        return p.price_on(date.today())

    def validate(self, d):
        kind = d.get("kind", getattr(self.instance, "kind", Plan.MEMBERSHIP))
        months, days = d.get("months", getattr(self.instance, "months", 0)), d.get("days", getattr(self.instance, "days", 0))
        if kind == Plan.MEMBERSHIP and not (months or days):
            raise serializers.ValidationError("A membership plan needs months or days.")
        if not self.instance and "price" not in d:
            raise serializers.ValidationError({"price": "Set a price for the new plan."})
        return d

    def save(self, **kw):
        price = self.validated_data.pop("price", None)
        plan = super().save(**kw)
        if price is not None and price != plan.price_on(date.today()):
            PlanPrice.objects.update_or_create(plan=plan, effective_from=date.today(), defaults={"price": price})
        return plan


class PlanViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Plan.objects.prefetch_related("prices")
    serializer_class = PlanSerializer
    permission_classes = [OwnerWritesOnly]
    http_method_names = ["get", "post", "patch"]  # deactivate instead of delete: old invoices point at plans

    def perform_create(self, s):
        audit(self.request.user, "plan.create", s.save(gym_id=self.request.user.gym_id), data=self.request.data)

    def perform_update(self, s):
        audit(self.request.user, "plan.update", s.save(), data=self.request.data)


class MembershipSerializer(serializers.ModelSerializer):
    plan_name = serializers.CharField(source="plan.name")
    all_branches = serializers.BooleanField(source="plan.all_branches", read_only=True)
    status = serializers.SerializerMethodField()
    invoice_number = serializers.CharField(source="invoice.number", default=None)
    freezes = serializers.SerializerMethodField()

    class Meta:
        model = Membership
        fields = ["id", "plan", "plan_name", "all_branches", "start_date", "end_date", "price", "invoice", "invoice_number",
                  "status", "freezes"]

    def get_freezes(self, m):
        return [{"start_date": f.start_date, "end_date": f.end_date, "days": f.days, "reason": f.reason}
                for f in m.freezes.order_by("-start_date")]

    def get_status(self, m):
        return m.status()


class MemberSerializer(serializers.ModelSerializer):
    status = serializers.SerializerMethodField()
    end_date = serializers.DateField(source="last_end", read_only=True, default=None)

    class Meta:
        model = Member
        fields = ["id", "code", "name", "phone", "email", "dob", "gender", "address", "gstin", "photo",
                  "branch", "branch_name", "joined_on", "status", "end_date", "referred_by", "referred_by_name", "referred_by_code",
                  "workout_plan", "diet_plan", "biometric_id"]
        read_only_fields = ["code"]
        extra_kwargs = {"branch": {"required": False}}

    branch_name = serializers.CharField(source="branch.name", read_only=True, default=None)
    referred_by_name = serializers.CharField(source="referred_by.name", read_only=True, default=None)
    referred_by_code = serializers.CharField(source="referred_by.code", read_only=True, default=None)

    def validate_biometric_id(self, v):
        v = v.strip()
        if v and not v.isdigit():
            raise serializers.ValidationError("Use the number enrolled on the machine (digits only).")
        clash = Member.objects.filter(gym=self.context["request"].user.gym_id, biometric_id=v).exclude(pk=getattr(self.instance, "pk", None))
        if v and clash.exists():
            raise serializers.ValidationError(f"Already used by {clash.first().name}.")
        return v

    def validate_referred_by(self, r):
        if r and r.gym_id != self.context["request"].user.gym_id:
            raise serializers.ValidationError("Unknown member.")
        if r and self.instance and r.pk == self.instance.pk:
            raise serializers.ValidationError("A member can't refer themselves.")
        return r

    def get_status(self, m):
        end = getattr(m, "last_end", None)  # not annotated right after create
        if end is None:
            return "none"
        today = date.today()
        if end < today:
            return "expired"
        return "expiring" if end <= today + timedelta(days=EXPIRING_DAYS) else "active"

    def validate_phone(self, v):
        if not (v := normalize_phone(v)):
            raise serializers.ValidationError("Enter a 10-digit mobile number.")
        return v

    def validate_branch(self, b):
        if b.gym_id != self.context["request"].user.gym_id:
            raise serializers.ValidationError("Unknown branch.")
        return b


class MemberDetailSerializer(MemberSerializer):
    memberships = MembershipSerializer(many=True, read_only=True)

    class Meta(MemberSerializer.Meta):
        fields = MemberSerializer.Meta.fields + ["memberships"]


class CheckoutSerializer(serializers.Serializer):
    plan = serializers.IntegerField()
    addons = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    start_date = serializers.DateField(required=False, allow_null=True)
    discount = serializers.IntegerField(required=False, default=0, min_value=0)
    waive_admission = serializers.BooleanField(required=False, default=False)
    payments = serializers.ListField(child=serializers.DictField(), required=False, default=list)
    coupon_code = serializers.CharField(required=False, default="", allow_blank=True, max_length=30)
    approval_id = serializers.IntegerField(required=False, allow_null=True, default=None)


def to_drf(e):
    """Turn a Django ValidationError from the service layer into a 400."""
    return Response({"detail": " ".join(e.messages)}, status=status.HTTP_400_BAD_REQUEST)


def parse_payments(raw):
    modes = {m for m, _ in Payment.MODES}
    out = []
    for p in raw:
        try:
            amount = int(p["amount"])
        except (KeyError, TypeError, ValueError):
            raise serializers.ValidationError("Each payment needs a whole-paise amount.")
        if p.get("mode") not in modes:
            raise serializers.ValidationError(f"Unknown payment mode {p.get('mode')!r}.")
        out.append({"amount": amount, "mode": p["mode"], "reference": str(p.get("reference", ""))[:100]})
    return out


TRAINER_FIELDS = {"workout_plan", "diet_plan"}


class MemberViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Member.objects.select_related("branch").all()
    http_method_names = ["get", "post", "patch"]
    trainer_ok = {"list", "retrieve", "partial_update", "attendance", "at_risk", "nudge"}

    def get_serializer_class(self):
        return MemberDetailSerializer if self.action == "retrieve" else MemberSerializer

    def get_queryset(self):
        qs = super().get_queryset().annotate(last_end=Max("memberships__end_date")).order_by("name")
        p = self.request.query_params
        if not (self.action == "list" and p.get("checkin") == "1"):
            bid = resolve_branch_id(self.request)
            if bid is not None:
                qs = qs.filter(branch_id=bid)
        if q := (p.get("q") or "").strip():
            digits = "".join(c for c in q if c.isdigit())
            cond = Q(name__icontains=q) | Q(phone__contains=q) | Q(code__icontains=q)
            if len(digits) >= 4:
                cond |= Q(phone__contains=digits)
            qs = qs.filter(cond)
        today = date.today()
        soon = today + timedelta(days=EXPIRING_DAYS)
        st = p.get("status")
        if st == "active":
            qs = qs.filter(last_end__gt=soon)
        elif st == "expiring":
            qs = qs.filter(last_end__gte=today, last_end__lte=soon)
        elif st == "expired":
            qs = qs.filter(last_end__lt=today)
        elif st == "none":
            qs = qs.filter(last_end__isnull=True)
        return qs

    def perform_create(self, s):
        gym = self.request.user.gym
        u = self.request.user
        if not u.is_owner and u.restrict_to_branch:
            branch = u.branch
            if branch is None:
                raise serializers.ValidationError("Your account has no assigned branch.")
        else:
            branch = s.validated_data.get("branch") or resolve_branch(self.request)
        if branch is None:
            raise serializers.ValidationError("Create a branch first (Settings).")
        with transaction.atomic():
            m = s.save(gym=gym, branch=branch, code=billing.next_member_code(gym))
        audit(u, "member.create", m, name=m.name)

    def perform_update(self, s):
        u = self.request.user
        if u.role == u.TRAINER and set(self.request.data) - TRAINER_FIELDS:
            raise PermissionDenied("Trainers can only update workout and diet plans.")
        if not u.is_owner and u.restrict_to_branch and "branch" in s.validated_data and s.validated_data["branch"].id != u.branch_id:
            raise PermissionDenied("You cannot transfer a member out of your assigned branch.")
        audit(u, "member.update", s.save(), fields=list(self.request.data.keys()))

    @action(detail=True, methods=["post"])
    def checkout(self, request, pk=None):
        member = self.get_object()
        s = CheckoutSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        gym_plans = Plan.objects.filter(gym=request.user.gym_id)
        try:
            plan = gym_plans.get(pk=d["plan"])
            addons = list(gym_plans.filter(pk__in=d["addons"]))
            invoice, membership = billing.checkout(
                request.user, member, plan, addons, d.get("start_date"), d["discount"], d["waive_admission"],
                parse_payments(d["payments"]), d["coupon_code"], d["approval_id"],
            )
        except Plan.DoesNotExist:
            return Response({"detail": "Unknown plan."}, status=400)
        except DjangoValidationError as e:
            return to_drf(e)
        return Response({"invoice": invoice.id, "membership": MembershipSerializer(membership).data}, status=201)

    @action(detail=True, methods=["post"])
    def freeze(self, request, pk=None):
        member = self.get_object()
        membership = member.current_membership()
        if not membership:
            return Response({"detail": "No membership to freeze."}, status=400)
        try:
            start = date.fromisoformat(request.data["start_date"])
            end = date.fromisoformat(request.data["end_date"])
            fee = int(request.data.get("fee") or 0)
        except (KeyError, ValueError):
            return Response({"detail": "start_date, end_date (YYYY-MM-DD) and a whole-paise fee are needed."}, status=400)
        try:
            f, invoice = billing.freeze_membership(request.user, membership, start, end, request.data.get("reason", ""), fee)
        except DjangoValidationError as e:
            return to_drf(e)
        return Response({"days": f.days, "end_date": membership.end_date, "invoice": invoice and invoice.id})

    @action(detail=False, methods=["get"], url_path="next-code")
    def next_code(self, request):
        return Response({"code": billing.next_member_code(request.user.gym)})

    @action(detail=False, methods=["get"], url_path="at-risk")
    def at_risk(self, request):
        return Response(services.at_risk(request.user.gym_id, branch_id=resolve_branch_id(request)))

    @action(detail=True, methods=["post"])
    def nudge(self, request, pk=None):
        """Records a drop-off check-in WhatsApp nudge for the member and returns the ready-to-send link."""
        member = self.get_object()
        last_seen = member.attendance.aggregate(last=Max("date"))["last"]
        today = date.today()
        ref = last_seen or member.joined_on
        days_absent = (today - ref).days if ref else None
        url = services.nudge_whatsapp_url(member, request.user.gym.name, days_absent)
        body = (
            f"Drop-off check-in nudge sent to {member.name}"
            + (f" ({days_absent} days since last visit)" if days_absent else "")
        )
        msg = MessageLog.objects.create(
            gym_id=request.user.gym_id, member=member, channel="whatsapp",
            to=member.phone, template="absence", subject="Drop-off check-in nudge",
            body=body, status="sent",
        )
        audit(request.user, "member.nudge", member, name=member.name, days_absent=days_absent)
        return Response({"ok": True, "whatsapp": url, "nudged_at": msg.created_at})

    @action(detail=True, methods=["get"])
    def attendance(self, request, pk=None):
        rows = self.get_object().attendance.values("date", "checked_in_at", "allowed", "flags")[:60]
        return Response(list(rows))

    @action(detail=True, methods=["post"], url_path="send-app-link")
    def send_app_link(self, request, pk=None):
        from portal.views import app_link  # portal depends on members

        member = self.get_object()
        if not member.email:
            return Response({"detail": "Add the member's email first."}, status=400)
        send_email(request.user.gym, member.email, "app_link", member, name=member.name, link=app_link(member))
        audit(request.user, "member.app_link", member, name=member.name)
        return Response({"ok": True})

    @action(detail=False, methods=["post"], url_path="import")
    def import_csv(self, request):
        """Bulk CSV / Excel (.xlsx) import with optional dry_run preview & opening balances."""
        if not request.user.is_owner:
            return Response({"detail": "Only the owner can import."}, status=403)
        f = request.FILES.get("file")
        if not f:
            return Response({"detail": "Upload a CSV or Excel (.xlsx) file."}, status=400)
        branch = None
        if raw_bid := request.data.get("branch"):
            branch = Branch.objects.filter(pk=raw_bid, gym_id=request.user.gym_id).first()
        branch = branch or resolve_branch(request) or request.user.gym.branches.first()
        if not branch:
            return Response({"detail": "Create a branch first in Settings."}, status=400)
        dry_run = str(request.query_params.get("dry_run") or request.data.get("dry_run") or "").lower() in ("1", "true", "yes")
        code_status, payload = importer.run_member_import(request, f, branch, dry_run=dry_run)
        return Response(payload, status=code_status)

    @action(detail=False, methods=["get"], url_path="import-template")
    def import_template(self, request):
        if not request.user.is_owner:
            return Response({"detail": "Only the owner can download import templates."}, status=403)
        fmt = (request.query_params.get("fmt") or "xlsx").lower()
        fmt = "csv" if fmt == "csv" else "xlsx"
        data, ctype, fname = importer.generate_template(request.user.gym, fmt=fmt)
        resp = HttpResponse(data, content_type=ctype)
        resp["Content-Disposition"] = f'attachment; filename="{fname}"'
        return resp

    @action(detail=False, methods=["get"])
    def export(self, request):
        if not request.user.is_owner:
            return Response({"detail": "Only the owner can export member data."}, status=403)
        fmt = (request.query_params.get("fmt") or "xlsx").lower()
        fmt = "csv" if fmt == "csv" else "xlsx"
        data, ctype, fname = importer.export_members(request.user.gym_id, self.get_queryset(), fmt=fmt)
        resp = HttpResponse(data, content_type=ctype)
        resp["Content-Disposition"] = f'attachment; filename="{fname}"'
        return resp


def checkin_payload(a, created):
    m = a.member
    ms = m.current_membership()
    days_left = (ms.end_date - a.date).days if ms else None
    if not a.allowed:
        tone = "red"
    elif "dues" in a.flags or (days_left is not None and 0 <= days_left <= 5):
        tone = "amber"
    else:
        tone = "green"
    return {
        "member": m.id,
        "code": m.code,
        "name": m.name,
        "photo": m.photo.url if m.photo else None,
        "branch_name": m.branch.name if m.branch_id else None,
        "checked_in_branch": a.branch.name if a.branch_id else None,
        "plan": ms.plan.name if ms else None,
        "plan_all_branches": ms.plan.all_branches if ms else True,
        "end_date": ms.end_date if ms else None,
        "days_left": days_left,
        "feedback_tone": tone,
        "allowed": a.allowed,
        "flags": a.flags,
        "already": not created,
        "time": a.checked_in_at,
    }


@api_view(["POST"])
@permission_classes([AnyStaff])
def checkin(request):
    """Front-desk check-in: scan QR (member code), select a suggested member, or type code/phone/name."""
    members = Member.objects.filter(gym=request.user.gym_id)
    member = None
    if member_id := request.data.get("member_id"):
        member = members.filter(pk=member_id).first()
    raw = str(request.data.get("code") or "").strip()
    if not member and raw:
        member = members.filter(code__iexact=raw).first()
        if not member:
            norm = normalize_phone(raw)
            if norm:
                by_phone = list(members.filter(phone=norm)[:2])
                if len(by_phone) > 1:
                    return Response(
                        {"detail": "Multiple members share this phone number. Select the member from suggestions or scan their QR code."},
                        status=400,
                    )
                member = by_phone[0] if by_phone else None
        if not member:
            by_name = list(members.filter(name__iexact=raw)[:2])
            if len(by_name) == 1:
                member = by_name[0]
            elif len(by_name) > 1:
                return Response({"detail": f"Multiple members named {raw!r}. Pick one from suggestions."}, status=400)
            else:
                partial = list(members.filter(name__icontains=raw)[:2])
                if len(partial) == 1:
                    member = partial[0]
                elif len(partial) > 1:
                    return Response({"detail": f"Multiple members match {raw!r}. Pick one from suggestions."}, status=400)
    if not member:
        return Response({"detail": f"No member found for {raw or member_id!r}."}, status=404)
    a, created = services.check_in(member, by=request.user, desk_branch=resolve_branch(request))
    return Response(checkin_payload(a, created), status=201 if created else 200)


@api_view(["GET"])
@permission_classes([AnyStaff])
def attendance_today(request):
    qs = Attendance.objects.filter(gym=request.user.gym_id, date=date.today()).select_related("member", "branch")
    bid = resolve_branch_id(request)
    if bid is not None:
        qs = qs.filter(Q(branch_id=bid) | Q(branch__isnull=True, member__branch_id=bid))
    return Response([
        {
            "member": a.member_id,
            "name": a.member.name,
            "code": a.member.code,
            "time": a.checked_in_at,
            "allowed": a.allowed,
            "flags": a.flags,
            "branch": a.branch.name if a.branch_id else None,
        }
        for a in qs
    ])


class BiometricDeviceViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = BiometricDevice.objects.all()
    permission_classes = [IsOwner]

    def get_queryset(self):
        qs = super().get_queryset()
        bid = resolve_branch_id(self.request)
        if bid is not None:
            qs = qs.filter(branch_id=bid)
        return qs

    class serializer_class(serializers.ModelSerializer):
        online = serializers.SerializerMethodField()

        class Meta:
            model = BiometricDevice
            fields = ["id", "name", "serial", "branch", "is_active", "last_seen", "last_ip", "punches", "online"]
            read_only_fields = ["last_seen", "last_ip", "punches"]

        def get_online(self, d):
            # machines check in every few seconds to a minute; 5 minutes of silence means offline
            return bool(d.last_seen and (timezone.now() - d.last_seen).total_seconds() < 300)

        def validate_serial(self, v):
            v = v.strip().upper()
            if not v:
                raise serializers.ValidationError("Enter the serial number (SN) from the machine's label or System Info.")
            if BiometricDevice.objects.filter(serial=v).exclude(pk=getattr(self.instance, "pk", None)).exists():
                raise serializers.ValidationError("This machine is already registered.")
            return v

    def perform_create(self, s):
        try:
            with transaction.atomic():
                d = s.save(gym_id=self.request.user.gym_id)
        except IntegrityError:  # registered elsewhere in the same instant
            raise serializers.ValidationError({"serial": "This machine is already registered."})
        audit(self.request.user, "device.create", d, name=d.name, serial=d.serial)

    def perform_destroy(self, d):
        audit(self.request.user, "device.delete", d, name=d.name, serial=d.serial)
        d.delete()

    @action(detail=False, methods=["get"])
    def setup(self, request):
        """What to type into the machine's Cloud Server settings."""
        host = settings.DEVICE_SERVER_HOST or request.get_host().split(":")[0]
        port = settings.DEVICE_SERVER_PORT or (request.get_port() or "80")
        return Response({"server": host, "port": str(port)})
