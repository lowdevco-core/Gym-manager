import re

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.tokens import default_token_generator
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import AuditLog, Branch, Gym, MessageLog, User, make_gym_code
from .permissions import IsOwner, OwnerWritesOnly
from .throttles import throttle
from .crypto import seal
from .services import SMTP_PORTS, TEMPLATES, audit, deliver, normalize_phone, render_email_html, send_email, wa_link



class GymScoped:
    """Every queryset is limited to the logged-in staff member's gym."""

    gym_field = "gym"

    def get_queryset(self):
        return super().get_queryset().filter(**{self.gym_field: self.request.user.gym_id})


def resolve_branch_id(request):
    """Returns selected branch_id or None ('All branches').
    Restricted non-owner staff are strictly locked to their assigned branch_id."""
    u = request.user
    if not u.is_authenticated or not u.gym_id:
        return None
    if not u.is_owner and u.restrict_to_branch:
        return u.branch_id or -1
    raw = request.query_params.get("branch") if hasattr(request, "query_params") else request.GET.get("branch")
    if not raw:
        raw = request.headers.get("X-Branch-Id")
    if not raw or str(raw).strip().lower() in ("all", "none", ""):
        return None
    try:
        bid = int(raw)
    except (TypeError, ValueError):
        return None
    if Branch.objects.filter(pk=bid, gym_id=u.gym_id).exists():
        return bid
    return None


def resolve_branch(request):
    """Resolves active Branch object for creating records / check-ins."""
    u = request.user
    bid = resolve_branch_id(request)
    if bid and bid > 0:
        return Branch.objects.filter(pk=bid, gym_id=u.gym_id).first()
    if bid == -1:
        return None
    return u.branch or u.gym.branches.first()


UPI_ID = re.compile(r"^[\w.\-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}$")


class GymSerializer(serializers.ModelSerializer):
    # secrets are write-only and encrypted; a blank value keeps the saved one
    razorpay_key_secret = serializers.CharField(write_only=True, required=False, allow_blank=True)
    razorpay_webhook_secret = serializers.CharField(write_only=True, required=False, allow_blank=True)
    smtp_password = serializers.CharField(write_only=True, required=False, allow_blank=True)
    razorpay_ready = serializers.BooleanField(read_only=True)
    razorpay_webhook_set = serializers.SerializerMethodField()
    smtp_password_set = serializers.SerializerMethodField()
    uid = serializers.SerializerMethodField()
    platform_email_ready = serializers.SerializerMethodField()

    class Meta:
        model = Gym
        exclude = ["created_at"]
        read_only_fields = ["lead_token", "code"]

    def get_uid(self, g):
        return g.code.lower()

    def get_platform_email_ready(self, _):
        return bool(settings.EMAIL_HOST and not settings.EMAIL_BACKEND.endswith("console.EmailBackend"))

    def get_razorpay_webhook_set(self, g):
        return bool(g.razorpay_webhook_secret)

    def get_smtp_password_set(self, g):
        return bool(g.smtp_password)

    def validate_smtp_host(self, v):
        v = v.strip().lower()
        if v and not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", v):
            raise serializers.ValidationError("Enter a mail server like smtp.gmail.com.")
        return v

    def validate_smtp_port(self, v):
        if v not in SMTP_PORTS:
            raise serializers.ValidationError("Use a mail port: 587 (STARTTLS), 465 (SSL), 25 or 2525.")
        return v

    def validate_upi_id(self, v):
        v = v.strip()
        if v and not UPI_ID.match(v):
            raise serializers.ValidationError("Enter a UPI ID like gymname@okicici.")
        return v

    def validate_razorpay_key_id(self, v):
        v = v.strip()
        if v and not v.startswith(("rzp_live_", "rzp_test_")):
            raise serializers.ValidationError("Razorpay key IDs start with rzp_live_ or rzp_test_.")
        return v

    def validate(self, d):
        for k in ("smtp_host", "smtp_user", "smtp_from"):
            if k in d and isinstance(d[k], str):
                d[k] = d[k].strip()
        for k in ("razorpay_key_secret", "razorpay_webhook_secret", "smtp_password"):
            if k in d:
                v = d.pop(k).strip()
                if v:
                    d[k] = seal(v)
        return d

    def validate_gstin(self, v):
        if v and len(v) != 15:
            raise serializers.ValidationError("GSTIN must be 15 characters.")
        return v.upper()


class BranchSerializer(serializers.ModelSerializer):
    class Meta:
        model = Branch
        fields = ["id", "name", "code", "address"]


HANDLE = re.compile(r"^[a-z0-9_]{2,30}$")


class StaffSerializer(serializers.ModelSerializer):
    """`username` is what staff type at login (with the gym URL); stored internally as '<gymid>.<username>'."""

    password = serializers.CharField(write_only=True, required=False)
    username = serializers.CharField()
    email = serializers.EmailField(required=True, allow_blank=False)
    branch_name = serializers.CharField(source="branch.name", read_only=True, default=None)

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name", "phone", "email", "role", "branch", "branch_name",
                  "restrict_to_branch", "is_active", "password", "last_login"]
        read_only_fields = ["last_login"]

    def to_representation(self, u):
        data = super().to_representation(u)
        data["username"] = u.handle
        return data

    def validate_username(self, v):
        v = v.strip().lower()
        if not HANDLE.match(v):
            raise serializers.ValidationError("Use 2-30 lowercase letters, numbers or _ (e.g. reception, priya_k).")
        key = User.login_key(self.context["request"].user.gym.code, v)
        if User.objects.filter(username=key).exclude(pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError("Someone in your gym already uses this username.")
        return key

    def validate_email(self, v):
        v = v.strip().lower()
        if not v:
            raise serializers.ValidationError("Email is required.")
        gym_id = self.context["request"].user.gym_id
        if User.objects.filter(gym_id=gym_id, email__iexact=v).exclude(pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError("Someone in your gym already uses this email.")
        return v

    def validate_password(self, v):
        if v:
            validate_password(v)
        return v

    def validate(self, d):
        me = self.context["request"].user
        if self.instance and self.instance.pk == me.pk and (d.get("role", me.role) != me.role or d.get("is_active") is False):
            raise serializers.ValidationError("You can't change your own role or switch off your own login.")
        role = d.get("role", getattr(self.instance, "role", User.RECEPTION))
        restrict = d.get("restrict_to_branch", getattr(self.instance, "restrict_to_branch", False))
        branch = d.get("branch", getattr(self.instance, "branch", None))
        if role == User.OWNER:
            d["restrict_to_branch"] = False
        elif restrict and not branch:
            raise serializers.ValidationError({"branch": "Select a branch to lock this team member to."})
        return d

    def validate_branch(self, b):
        if b and b.gym_id != self.context["request"].user.gym_id:
            raise serializers.ValidationError("Unknown branch.")
        return b

    def create(self, data):
        pw = data.pop("password", None)
        if not pw:
            raise serializers.ValidationError({"password": "Required for new staff."})
        user = User(gym_id=self.context["request"].user.gym_id, **data)
        user.set_password(pw)
        user.save()
        return user

    def update(self, user, data):
        pw = data.pop("password", None)
        user = super().update(user, data)
        if pw:
            user.set_password(pw)
            user.save()
        return user


# what non-owners need to print bills and run the desk; secrets and setup stay with the owner
STAFF_GYM_FIELDS = {"id", "name", "code", "uid", "address", "phone", "email", "gstin", "gst_registered", "gst_rate", "admission_fee",
                    "max_reception_discount_pct", "referral_discount", "upi_id", "whatsapp_click_to_send", "setup_done"}


def me_payload(user):
    gym = GymSerializer(user.gym).data if user.gym_id else None
    if gym and not user.is_owner:
        gym = {k: v for k, v in gym.items() if k in STAFF_GYM_FIELDS}
    return {"id": user.id, "username": user.handle, "email": user.email, "name": user.display_name,
            "role": user.role, "branch": user.branch_id,
            "branch_name": user.branch.name if user.branch_id else None,
            "restrict_to_branch": bool(not user.is_owner and user.restrict_to_branch),
            "gym": gym}


def _find_login_user(gym, ident):
    if "@" in ident:
        return User.objects.filter(gym=gym, email__iexact=ident).first()
    return User.objects.filter(username=User.login_key(gym.code, ident)).first()


@api_view(["GET"])
@permission_classes([AllowAny])
def gym_public_info(request, uid):
    gym = Gym.objects.filter(code__iexact=uid.strip()).first()
    if not gym:
        return Response({"detail": "Gym workspace not found."}, status=404)
    return Response({"uid": gym.code.lower(), "code": gym.code, "name": gym.name})


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def me(request):
    if not request.user.is_authenticated or not request.user.gym_id:
        return Response({"user": None})
    return Response({"user": me_payload(request.user)})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle("login")
def login_view(request):
    code = str(request.data.get("gym_code") or request.data.get("uid") or "").strip()
    ident = str(request.data.get("identifier") or request.data.get("username") or request.data.get("email") or "").strip()
    password = request.data.get("password")
    if not ident or not password:
        return Response({"detail": "Enter your email or username and password."}, status=400)
    if code:
        gym = Gym.objects.filter(code__iexact=code).first()
        candidate = _find_login_user(gym, ident) if gym else None
        user = authenticate(request, username=candidate.username, password=password) if candidate else None
        if not user or not user.gym_id:
            return Response({"detail": "Wrong email, username or password."}, status=400)
        login(request, user)
        return Response({"user": me_payload(user)})
    # Root login without a gym UID in URL: match by email or unique handle
    if "@" in ident:
        qs = User.objects.filter(email__iexact=ident, gym__isnull=False, is_active=True).select_related("gym")
    else:
        qs = User.objects.filter(username__iendswith=f".{ident.lower()}", gym__isnull=False, is_active=True).select_related("gym")
    matches = [u for u in qs if authenticate(request, username=u.username, password=password)]
    if len(matches) == 1:
        login(request, matches[0])
        return Response({"user": me_payload(matches[0])})
    if len(matches) > 1:
        return Response({
            "detail": "Multiple gyms use this login. Choose your gym workspace below.",
            "gyms": [{"name": u.gym.name, "uid": u.gym.code.lower()} for u in matches],
        }, status=400)
    return Response({"detail": "Wrong email, username or password."}, status=400)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle("reset")
def forgot_password(request):
    """Emails a reset link if the login exists and has an email. Same answer either way, so it can't be used to
    discover accounts. Rate limited per IP."""
    code = str(request.data.get("gym_code") or request.data.get("uid") or "").strip()
    ident = str(request.data.get("identifier") or request.data.get("username") or request.data.get("email") or "").strip()
    user = None
    if code and ident:
        gym = Gym.objects.filter(code__iexact=code).first()
        if gym:
            user = _find_login_user(gym, ident)
            if user and not user.is_active:
                user = None
    elif ident:
        if "@" in ident:
            matches = list(User.objects.filter(email__iexact=ident, is_active=True, gym__isnull=False).select_related("gym")[:2])
        else:
            matches = list(User.objects.filter(username__iendswith=f".{ident.lower()}", is_active=True, gym__isnull=False).select_related("gym")[:2])
        if len(matches) == 1:
            user = matches[0]
    if user and user.email and user.gym_id:
        link = f"{settings.APP_URL}/{user.gym.code.lower()}/reset?u={urlsafe_base64_encode(force_bytes(user.pk))}&t={default_token_generator.make_token(user)}"
        send_email(user.gym, user.email, "password_reset", name=user.display_name, username=user.handle, link=link)
    return Response({"detail": "If that login has an email address, a reset link is on its way. "
                               "No email on file? Ask your gym owner to set a new password from the Staff page."})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle("reset")
def reset_password(request):
    try:
        user = User.objects.get(pk=force_str(urlsafe_base64_decode(str(request.data.get("u") or ""))))
    except (User.DoesNotExist, ValueError, TypeError, OverflowError):
        user = None
    if not user or not default_token_generator.check_token(user, str(request.data.get("t") or "")):
        return Response({"detail": "This reset link is invalid or has already been used. Ask for a new one."}, status=400)
    pw = str(request.data.get("password") or "")
    try:
        validate_password(pw, user)
    except DjangoValidationError as e:
        return Response({"password": e.messages}, status=400)
    user.set_password(pw)
    user.save(update_fields=["password"])  # changing the password also invalidates this link
    audit(user, "password.reset", user)
    return Response({"gym_code": user.gym.code, "uid": user.gym.code.lower(), "username": user.handle, "email": user.email})


SIGNUP_FIELDS = ("gym_name", "owner_name", "phone", "email", "password")


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle("signup")
def signup(request):
    """A new business: creates the gym, its main branch and the owner's login, then signs the owner in.
    Rate limited per IP. shortcut: no email verification yet; add one if fake signups show up."""
    d = {k: str(request.data.get(k) or "").strip() for k in SIGNUP_FIELDS}
    d["email"] = d["email"].lower()
    errors = {k: "Required." for k in SIGNUP_FIELDS if not d[k]}
    phone = normalize_phone(d["phone"])
    if d["phone"] and not phone:
        errors["phone"] = "Enter a 10-digit mobile number."
    try:
        validate_email(d["email"]) if d["email"] else None
    except DjangoValidationError:
        errors["email"] = "Enter a valid email."
    if d["password"]:
        try:
            validate_password(d["password"])
        except DjangoValidationError as e:
            errors["password"] = " ".join(e.messages)
    if errors:
        return Response(errors, status=400)
    for attempt in range(5):
        try:
            with transaction.atomic():
                gym = Gym.objects.create(name=d["gym_name"][:200], code=make_gym_code(d["gym_name"]), phone=phone,
                                         email=d["email"], owner_email=d["email"])
                Branch.objects.create(gym=gym, name="Main", code=gym.code[:4])
                first, _, last = d["owner_name"].partition(" ")
                user = User(username=User.login_key(gym.code, "owner"), first_name=first[:150], last_name=last[:150],
                            email=d["email"], phone=phone, gym=gym, role=User.OWNER, branch=gym.branches.first())
                user.set_password(d["password"])
                user.save()
            break
        except IntegrityError:
            if attempt == 4:
                raise
    login(request, user)
    audit(user, "gym.signup", gym, code=gym.code)
    return Response({"user": me_payload(user)}, status=201)


@api_view(["POST"])
@permission_classes([AllowAny])
def logout_view(request):
    logout(request)
    return Response({"ok": True})


@api_view(["GET", "PATCH"])
@permission_classes([IsOwner])
def gym_settings(request):
    gym = request.user.gym
    if request.method == "PATCH":
        s = GymSerializer(gym, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        audit(request.user, "gym.update", gym, fields=list(request.data.keys()))
    return Response(GymSerializer(gym).data)


class BranchViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Branch.objects.all()
    serializer_class = BranchSerializer
    permission_classes = [OwnerWritesOnly]
    http_method_names = ["get", "post", "patch"]

    def perform_create(self, s):
        s.save(gym_id=self.request.user.gym_id)


class StaffViewSet(GymScoped, mixins.ListModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = User.objects.order_by("username")
    serializer_class = StaffSerializer
    permission_classes = [IsOwner]

    def perform_create(self, s):
        audit(self.request.user, "staff.create", s.save())

    def perform_update(self, s):
        audit(self.request.user, "staff.update", s.save(), fields=[k for k in self.request.data if k != "password"])


def _audit_targets(gym_id, rows):
    """Bulk-resolve friendly names for audit log rows without N+1 queries."""
    from billing.models import Coupon, CreditNote, DiscountRequest, Invoice
    from crm.models import Lead
    from members.models import BiometricDevice, Member, Membership, Plan

    by_type = {}
    for a in rows:
        try:
            by_type.setdefault(a.object_type, set()).add(int(a.object_id))
        except (TypeError, ValueError):
            pass

    out = {}
    if ids := by_type.get("Member"):
        for pk, m in Member.objects.filter(gym_id=gym_id, pk__in=ids).in_bulk().items():
            out[("Member", str(pk))] = f"{m.name} ({m.code})"
    if ids := by_type.get("Membership"):
        for ms in Membership.objects.filter(member__gym_id=gym_id, pk__in=ids).select_related("member", "plan"):
            out[("Membership", str(ms.pk))] = f"{ms.member.name} · {ms.plan.name}"
    if ids := by_type.get("Invoice"):
        for inv in Invoice.objects.filter(gym_id=gym_id, pk__in=ids).select_related("member"):
            out[("Invoice", str(inv.pk))] = f"{inv.number} · {inv.member.name}"
    if ids := by_type.get("CreditNote"):
        for cn in CreditNote.objects.filter(gym_id=gym_id, pk__in=ids).select_related("invoice__member"):
            out[("CreditNote", str(cn.pk))] = f"{cn.number} · {cn.invoice.member.name}"
    if ids := by_type.get("Plan"):
        for pk, p in Plan.objects.filter(gym_id=gym_id, pk__in=ids).in_bulk().items():
            out[("Plan", str(pk))] = p.name
    if ids := by_type.get("Coupon"):
        for pk, c in Coupon.objects.filter(gym_id=gym_id, pk__in=ids).in_bulk().items():
            out[("Coupon", str(pk))] = c.code
    if ids := by_type.get("DiscountRequest"):
        for dr in DiscountRequest.objects.filter(gym_id=gym_id, pk__in=ids).select_related("member"):
            out[("DiscountRequest", str(dr.pk))] = f"{dr.member.name} ({dr.member.code})"
    if ids := by_type.get("Lead"):
        for pk, l in Lead.objects.filter(gym_id=gym_id, pk__in=ids).in_bulk().items():
            out[("Lead", str(pk))] = l.name
    if ids := by_type.get("BiometricDevice"):
        for pk, d in BiometricDevice.objects.filter(gym_id=gym_id, pk__in=ids).in_bulk().items():
            out[("BiometricDevice", str(pk))] = d.name
    if ids := by_type.get("User"):
        for pk, u in User.objects.filter(gym_id=gym_id, pk__in=ids).in_bulk().items():
            out[("User", str(pk))] = u.display_name
    if ids := by_type.get("Gym"):
        for pk, g in Gym.objects.filter(pk=gym_id, pk__in=ids).in_bulk().items():
            out[("Gym", str(pk))] = g.name
    return out


class AuditLogViewSet(GymScoped, viewsets.ReadOnlyModelViewSet):
    queryset = AuditLog.objects.select_related("user")
    permission_classes = [IsOwner]

    class serializer_class(serializers.ModelSerializer):
        user = serializers.CharField(source="user.display_name", default=None)
        target = serializers.SerializerMethodField()

        class Meta:
            model = AuditLog
            fields = ["id", "user", "action", "object_type", "object_id", "target", "details", "created_at"]

        def get_target(self, a):
            return self.context.get("targets", {}).get((a.object_type, a.object_id))

    def list(self, request, *args, **kwargs):
        qs = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(qs)
        rows = page if page is not None else list(qs)
        ctx = self.get_serializer_context()
        ctx["targets"] = _audit_targets(request.user.gym_id, rows)
        ser = self.serializer_class(rows, many=True, context=ctx)
        return self.get_paginated_response(ser.data) if page is not None else Response(ser.data)


class MessageLogViewSet(GymScoped, viewsets.ReadOnlyModelViewSet):
    queryset = MessageLog.objects.select_related("member", "lead")

    class serializer_class(serializers.ModelSerializer):
        name = serializers.SerializerMethodField()
        whatsapp = serializers.SerializerMethodField()

        class Meta:
            model = MessageLog
            fields = ["id", "channel", "member", "lead", "name", "to", "template", "subject", "body", "status", "error",
                      "whatsapp", "created_at"]

        def get_name(self, m):
            p = m.member or m.lead
            return p.name if p else None

        def get_whatsapp(self, m):
            return wa_link(m.to, m.body) if m.channel == "whatsapp" and m.to else None

    def get_queryset(self):
        qs = super().get_queryset()
        p = self.request.query_params
        if p.get("channel"):
            qs = qs.filter(channel=p["channel"])
        if p.get("status"):
            qs = qs.filter(status=p["status"])
        return qs

    @action(detail=True, methods=["post"])
    def done(self, request, pk=None):
        """Staff sent it from WhatsApp (or chose to skip it): take it off the to-send list."""
        m = self.get_object()
        if m.channel != "whatsapp" or m.status != "to_send":
            return Response({"detail": "Not waiting to be sent."}, status=400)
        m.status = "skipped" if request.data.get("skip") else "sent"
        m.save(update_fields=["status"])
        return Response(self.get_serializer(m).data)


@api_view(["POST"])
@permission_classes([IsOwner])
def test_email(request):
    """Sends a test email right now (not after commit) so the owner sees SMTP errors immediately."""
    gym = request.user.gym
    to = request.data.get("to") or gym.owner_email or request.user.email
    if not to:
        return Response({"detail": "Enter an address to send the test to."}, status=400)
    subject, body = (t.format(gym=gym.name) for t in TEMPLATES["test"])
    html = render_email_html(gym, subject, body, template="test")
    msg = deliver(MessageLog.objects.create(gym=gym, to=to, template="test", subject=subject, body=body), html=html)
    if msg.status != "sent":
        return Response({"detail": msg.error or f"Sending failed: {msg.status}"}, status=400)
    return Response({"ok": True, "to": to})


@api_view(["GET"])
@permission_classes([AllowAny])
def push_key(request):
    """VAPID public key for the browser's pushManager.subscribe(); blank = notifications are off on this server."""
    from . import push
    return Response({"key": push.public_key()})


@api_view(["POST", "DELETE"])
def push_subscribe(request):
    from . import push
    from .models import PushSubscription
    if request.method == "DELETE":
        PushSubscription.objects.filter(user=request.user, endpoint=str(request.data.get("endpoint", ""))).delete()
        return Response(status=204)
    err = push.save_subscription(request.data, user=request.user)
    return Response({"detail": err}, status=400) if err else Response({"ok": True})
