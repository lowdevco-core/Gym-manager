import csv
import io
from datetime import date, timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Max, Q
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from billing import services as billing
from billing.models import Payment
from core.models import Branch
from core.permissions import OwnerWritesOnly
from core.services import audit
from core.views import GymScoped

from .models import EXPIRING_DAYS, Member, Membership, Plan, PlanPrice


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
        fields = ["id", "name", "kind", "months", "days", "is_active", "current_price", "prices", "price"]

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
    status = serializers.SerializerMethodField()
    invoice_number = serializers.CharField(source="invoice.number", default=None)

    class Meta:
        model = Membership
        fields = ["id", "plan", "plan_name", "start_date", "end_date", "price", "invoice", "invoice_number", "status"]

    def get_status(self, m):
        return m.status()


class MemberSerializer(serializers.ModelSerializer):
    status = serializers.SerializerMethodField()
    end_date = serializers.DateField(source="last_end", read_only=True, default=None)

    class Meta:
        model = Member
        fields = ["id", "code", "name", "phone", "email", "dob", "gender", "address", "gstin", "photo",
                  "branch", "joined_on", "status", "end_date"]
        read_only_fields = ["code"]
        extra_kwargs = {"branch": {"required": False}}

    def get_status(self, m):
        end = getattr(m, "last_end", None)  # not annotated right after create
        if end is None:
            return "none"
        today = date.today()
        if end < today:
            return "expired"
        return "expiring" if end <= today + timedelta(days=EXPIRING_DAYS) else "active"

    def validate_phone(self, v):
        v = "".join(c for c in v if c.isdigit())
        if len(v) == 10:
            v = "91" + v
        if len(v) < 11:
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


class MemberViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Member.objects.all()
    http_method_names = ["get", "post", "patch"]

    def get_serializer_class(self):
        return MemberDetailSerializer if self.action == "retrieve" else MemberSerializer

    def get_queryset(self):
        qs = super().get_queryset().annotate(last_end=Max("memberships__end_date")).order_by("name")
        p = self.request.query_params
        if q := p.get("q"):
            qs = qs.filter(Q(name__icontains=q) | Q(phone__contains=q) | Q(code__icontains=q))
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
        branch = s.validated_data.get("branch") or self.request.user.branch or gym.branches.first()
        if branch is None:
            raise serializers.ValidationError("Create a branch first (Settings).")
        with transaction.atomic():
            m = s.save(gym=gym, branch=branch, code=billing.next_member_code(gym))
        audit(self.request.user, "member.create", m, name=m.name)

    def perform_update(self, s):
        audit(self.request.user, "member.update", s.save(), fields=list(self.request.data.keys()))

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
                parse_payments(d["payments"]),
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

    @action(detail=False, methods=["post"], url_path="import")
    def import_csv(self, request):
        """Diary import. CSV columns: name, phone, plan, start_date, end_date (dates YYYY-MM-DD). No invoices created."""
        if not request.user.is_owner:
            return Response({"detail": "Only the owner can import."}, status=403)
        f = request.FILES.get("file")
        if not f:
            return Response({"detail": "Upload a CSV file."}, status=400)
        gym = request.user.gym
        branch = request.user.branch or gym.branches.first()
        plans = {p.name.lower(): p for p in Plan.objects.filter(gym=gym, kind=Plan.MEMBERSHIP)}
        rows = list(csv.DictReader(io.StringIO(f.read().decode("utf-8-sig"))))
        errors = []
        with transaction.atomic():
            for i, r in enumerate(rows, start=2):
                s = MemberSerializer(data={"name": r.get("name"), "phone": r.get("phone", ""), "branch": branch.id},
                                     context={"request": request})
                plan = plans.get((r.get("plan") or "").strip().lower())
                try:
                    start, end = date.fromisoformat(r["start_date"]), date.fromisoformat(r["end_date"])
                except (KeyError, TypeError, ValueError):
                    start = end = None
                if not s.is_valid() or not plan or not start:
                    errors.append({"row": i, "error": s.errors or ("unknown plan" if not plan else "bad dates")})
                    continue
                m = s.save(gym=gym, code=billing.next_member_code(gym), joined_on=start)
                Membership.objects.create(member=m, plan=plan, start_date=start, end_date=end,
                                          price=plan.price_on(start) or 0)
            if errors:
                transaction.set_rollback(True)  # all-or-nothing so a half import can't happen
        if errors:
            return Response({"imported": 0, "errors": errors}, status=400)
        audit(request.user, "member.import", gym, count=len(rows))
        return Response({"imported": len(rows)})
