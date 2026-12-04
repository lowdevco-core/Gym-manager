"""Member app (PWA) API. Members log in with a private link sent on WhatsApp; no password to remember."""
import base64
import json
import urllib.request
from datetime import date, timedelta

from django.conf import settings
from django.contrib.auth.models import AnonymousUser
from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import HttpResponse
from rest_framework import serializers
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response

from billing import services as billing
from billing.models import Invoice, with_balance
from billing.pdf import invoice_pdf
from billing.views import InvoiceDetailSerializer
from core.crypto import unseal
from core.services import bill_link
from core.throttles import throttle
from members.models import Member, Plan, ProgressLog

SALT = "member-app"
LINK_DAYS = 90


def app_link(member):
    token = signing.dumps({"m": member.pk, "v": member.app_token_version}, salt=SALT)
    return f"{settings.APP_URL}/m/login?t={token}"


class MemberAuth(SessionAuthentication):
    """request.auth = the logged-in Member. CSRF is enforced like staff sessions."""

    def authenticate(self, request):
        s = request._request.session
        m = Member.objects.select_related("gym").filter(pk=s.get("member_id"), app_token_version=s.get("member_v")).first() \
            if s.get("member_id") else None
        if not m:
            return None
        self.enforce_csrf(request)
        return AnonymousUser(), m


class IsMember(BasePermission):
    def has_permission(self, request, view):
        return isinstance(request.auth, Member)


def member_api(methods):
    def wrap(fn):
        return api_view(methods)(authentication_classes([MemberAuth])(permission_classes([IsMember])(fn)))
    return wrap


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle("login")
def login(request):
    try:
        data = signing.loads(str(request.data.get("t", "")), salt=SALT, max_age=LINK_DAYS * 86400)
    except signing.BadSignature:
        return Response({"detail": "This link is invalid or expired. Ask the gym for a new one."}, status=400)
    m = Member.objects.filter(pk=data["m"], app_token_version=data["v"]).first()
    if not m:
        return Response({"detail": "This link was cancelled. Ask the gym for a new one."}, status=400)
    request._request.session.cycle_key()
    request._request.session.update({"member_id": m.pk, "member_v": m.app_token_version})
    return Response({"ok": True})


@member_api(["POST"])
def logout(request):
    for k in ("member_id", "member_v"):
        request._request.session.pop(k, None)
    return Response({"ok": True})


def _attendance_summary(member, today):
    visits = list(member.attendance.select_related("branch").order_by("-date", "-id"))
    allowed_dates = sorted({a.date for a in visits if a.allowed})
    date_set = set(allowed_dates)

    # Daily streak (keeps yesterday's active streak alive until end of today)
    cur = today if today in date_set else (today - timedelta(days=1) if (today - timedelta(days=1)) in date_set else None)
    current_streak = 0
    while cur and cur in date_set:
        current_streak += 1
        cur -= timedelta(days=1)

    best_streak = 0
    run = 0
    prev = None
    for d in allowed_dates:
        run = run + 1 if prev and (d - prev).days == 1 else 1
        best_streak = max(best_streak, run)
        prev = d

    # Consecutive active ISO weeks (Monday-Sunday) with >= 1 allowed check-in
    week_starts = {d - timedelta(days=d.weekday()) for d in allowed_dates}
    this_week = today - timedelta(days=today.weekday())
    w_cur = this_week if this_week in week_starts else (
        this_week - timedelta(days=7) if (this_week - timedelta(days=7)) in week_starts else None
    )
    weekly_streak = 0
    while w_cur and w_cur in week_starts:
        weekly_streak += 1
        w_cur -= timedelta(days=7)

    cal_start = this_week - timedelta(days=28)  # 5 full Mon-Sun rows
    calendar = [
        {
            "date": (d := cal_start + timedelta(days=i)).isoformat(),
            "visited": d in date_set,
            "today": d == today,
            "future": d > today,
        }
        for i in range(35)
    ]

    month_start = today.replace(day=1)
    return {
        "current_streak": current_streak,
        "best_streak": best_streak,
        "weekly_streak": weekly_streak,
        "checked_in_today": today in date_set,
        "visits_this_week": sum(1 for d in allowed_dates if d >= this_week),
        "visits_this_month": sum(1 for d in allowed_dates if d >= month_start),
        "total_visits": len(allowed_dates),
        "calendar": calendar,
        "recent": [
            {
                "id": a.id,
                "date": a.date,
                "time": a.checked_in_at,
                "branch": a.branch.name if a.branch_id else None,
                "allowed": a.allowed,
            }
            for a in visits[:30]
        ],
    }


@member_api(["GET"])
def me(request):
    m = request.auth
    ms = m.current_membership()
    invoices = with_balance(Invoice.objects.filter(member=m)).order_by("-date", "-id")
    today = date.today()
    attendance = _attendance_summary(m, today)
    plans = []
    if m.gym.razorpay_ready:
        for p in Plan.objects.filter(gym=m.gym, kind=Plan.MEMBERSHIP, is_active=True):
            try:
                price = billing.membership_price(m, p, today)
            except DjangoValidationError:
                price = 0
            if price > 0:
                plans.append({
                    "id": p.id, "name": p.name, "months": p.months, "days": p.days,
                    "price": price, "all_branches": p.all_branches,
                })
    inv_rows = []
    for i in invoices[:24]:
        bl = bill_link(i)
        inv_rows.append({
            "id": i.id, "number": i.number, "date": i.date, "total": i.total, "balance": i.balance_due,
            "bill_token": bl.rsplit("/", 1)[-1],
            "upi_link": m.gym.upi_link(i.balance_due, i.number) if m.gym.upi_id and i.balance_due > 0 else None,
        })
    return Response({
        "gym": {"name": m.gym.name, "phone": m.gym.phone, "address": m.gym.address},
        "member": {"name": m.name, "code": m.code, "phone": m.phone, "photo": m.photo.url if m.photo else None,
                   "branch": m.branch.name if m.branch_id else None},
        "membership": ms and {"plan": ms.plan.name, "start_date": ms.start_date, "end_date": ms.end_date,
                              "status": ms.status(), "all_branches": ms.plan.all_branches},
        "balance": sum(i.balance_due for i in invoices if i.balance_due > 0),
        "invoices": inv_rows,
        "plans": plans,
        "renew_starts_on": billing.next_start(m, today),
        "workout_plan": m.workout_plan,
        "diet_plan": m.diet_plan,
        "visits_this_month": attendance["visits_this_month"],
        "attendance": attendance,
        "progress": [{"id": p.id, "date": p.date, "weight_kg": p.weight_kg, "note": p.note, "photo": p.photo.url if p.photo else None}
                     for p in m.progress.all()[:30]],
        "online_pay": m.gym.razorpay_ready,
        "upi_id": m.gym.upi_id,
    })


@member_api(["GET"])
def invoice(request, pk):
    inv = with_balance(Invoice.objects.filter(member=request.auth)).filter(pk=pk).first()
    if not inv:
        return Response({"detail": "Not found."}, status=404)
    return Response(InvoiceDetailSerializer(inv).data)


@member_api(["GET"])
def invoice_pdf_view(request, pk):
    inv = Invoice.objects.select_related("gym", "member", "branch").filter(member=request.auth, pk=pk).first()
    if not inv:
        return Response({"detail": "Not found."}, status=404)
    pdf_bytes = invoice_pdf(inv)
    resp = HttpResponse(pdf_bytes, content_type="application/pdf")
    safe = inv.number.replace("/", "-")
    resp["Content-Disposition"] = f'attachment; filename="{safe}.pdf"'
    return resp


class ProgressSerializer(serializers.ModelSerializer):
    class Meta:
        model = ProgressLog
        fields = ["date", "weight_kg", "note", "photo"]

    def validate(self, d):
        if not (d.get("weight_kg") or d.get("photo") or d.get("note")):
            raise serializers.ValidationError("Add your weight, a photo or a note.")
        return d


@member_api(["POST"])
def progress(request):
    s = ProgressSerializer(data=request.data)
    s.is_valid(raise_exception=True)
    s.save(member=request.auth)
    return Response({"ok": True}, status=201)


def _create_razorpay_link(gym, m, amount_paise, description, notes):
    body = json.dumps({
        "amount": amount_paise,
        "currency": "INR",
        "description": description[:200],
        "customer": {"name": m.name, "contact": f"+{m.phone}", **({"email": m.email} if m.email else {})},
        "notes": notes,
        "callback_url": f"{settings.APP_URL}/m",
        "callback_method": "get",
    }).encode()
    auth = base64.b64encode(f"{gym.razorpay_key_id}:{unseal(gym.razorpay_key_secret)}".encode()).decode()
    req = urllib.request.Request("https://api.razorpay.com/v1/payment_links", data=body, method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Basic {auth}"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)["short_url"]


@member_api(["POST"])
def pay(request):
    """Creates a Razorpay payment link for the invoice's balance; the webhook records the payment."""
    gym = request.auth.gym
    if not gym.razorpay_ready:
        return Response({"detail": "Online payment isn't set up yet. Please pay at the counter."}, status=400)
    inv = with_balance(Invoice.objects.filter(member=request.auth)).filter(pk=request.data.get("invoice")).first()
    if not inv or inv.balance_due <= 0:
        return Response({"detail": "Nothing to pay on this invoice."}, status=400)
    m = request.auth
    try:
        link = _create_razorpay_link(gym, m, inv.balance_due, f"{m.gym.name} invoice {inv.number}",
                                     {"invoice_id": str(inv.id)})
    except Exception:  # network or Razorpay error: don't leak details to the member
        return Response({"detail": "Couldn't start the payment. Please try again or pay at the counter."}, status=502)
    return Response({"url": link})


@member_api(["POST"])
def renew(request):
    """Self-serve renewal via Razorpay: creates an unpaid renewal invoice and opens Razorpay checkout."""
    m = request.auth
    gym = m.gym
    if not gym.razorpay_ready:
        return Response({"detail": "Online renewal isn't set up yet. Please renew at the counter."}, status=400)
    plan = Plan.objects.filter(gym=gym, pk=request.data.get("plan")).first()
    if not plan:
        return Response({"detail": "Unknown plan."}, status=400)
    try:
        inv = billing.start_self_renewal(m, plan)
    except DjangoValidationError as e:
        return Response({"detail": " ".join(e.messages)}, status=400)
    try:
        link = _create_razorpay_link(
            gym, m, inv.total, f"{gym.name} renewal - {plan.name} ({inv.number})",
            {"invoice_id": str(inv.id), "renewal_plan_id": str(plan.id)},
        )
    except Exception:
        return Response({"detail": "Couldn't start the payment. Please try again or pay at the counter."}, status=502)
    return Response({"url": link, "invoice": inv.id})


@member_api(["POST", "DELETE"])
def push_subscribe(request):
    from core import push
    from core.models import PushSubscription
    if request.method == "DELETE":
        PushSubscription.objects.filter(member=request.auth, endpoint=str(request.data.get("endpoint", ""))).delete()
        return Response(status=204)
    err = push.save_subscription(request.data, member=request.auth)
    return Response({"detail": err}, status=400) if err else Response({"ok": True})
