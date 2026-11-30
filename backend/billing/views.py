import hashlib
import hmac
import json
from datetime import date, timedelta

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Max, OuterRef, Subquery, Sum
from django.http import HttpResponse
from django.views.decorators.csrf import csrf_exempt
from rest_framework import serializers, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.response import Response

from core.services import audit, rupees, send_whatsapp
from core.views import GymScoped
from members.models import EXPIRING_DAYS, Member, Membership
from members.views import parse_payments, to_drf

from . import services
from .models import CashClosing, CreditNote, DueFollowUp, Invoice, Payment, with_balance


class PaymentSerializer(serializers.ModelSerializer):
    received_by = serializers.CharField(source="received_by.username", default=None)
    mode_label = serializers.CharField(source="get_mode_display")

    class Meta:
        model = Payment
        fields = ["id", "invoice", "amount", "mode", "mode_label", "reference", "date", "received_at", "received_by"]


class CreditNoteSerializer(serializers.ModelSerializer):
    class Meta:
        model = CreditNote
        fields = ["id", "number", "date", "amount", "reason"]


class InvoiceSerializer(serializers.ModelSerializer):
    member_name = serializers.CharField(source="member.name")
    member_code = serializers.CharField(source="member.code")
    paid = serializers.IntegerField(source="paid_sum", read_only=True)
    credited = serializers.IntegerField(source="credited_sum", read_only=True)
    balance = serializers.IntegerField(source="balance_due", read_only=True)

    class Meta:
        model = Invoice
        fields = ["id", "number", "date", "kind", "member", "member_name", "member_code", "total", "discount",
                  "paid", "credited", "balance"]


class InvoiceDetailSerializer(InvoiceSerializer):
    lines = serializers.SerializerMethodField()
    payments = PaymentSerializer(many=True, read_only=True)
    credit_notes = CreditNoteSerializer(many=True, read_only=True)
    member_phone = serializers.CharField(source="member.phone")
    member_address = serializers.CharField(source="member.address")
    branch_name = serializers.CharField(source="branch.name")
    created_by = serializers.CharField(source="created_by.username")

    class Meta(InvoiceSerializer.Meta):
        fields = InvoiceSerializer.Meta.fields + [
            "lines", "payments", "credit_notes", "member_phone", "member_address", "member_gstin", "branch_name",
            "gross", "taxable", "cgst", "sgst", "igst", "gst_rate", "is_igst", "created_by",
        ]

    def get_lines(self, inv):
        return [{"description": l.description, "amount": l.amount} for l in inv.lines.all()]


class InvoiceViewSet(GymScoped, viewsets.ReadOnlyModelViewSet):
    queryset = Invoice.objects.select_related("member", "branch", "created_by")

    def get_serializer_class(self):
        return InvoiceDetailSerializer if self.action == "retrieve" else InvoiceSerializer

    def get_queryset(self):
        qs = with_balance(super().get_queryset())
        p = self.request.query_params
        if m := p.get("member"):
            qs = qs.filter(member_id=m)
        if p.get("due") == "1":
            qs = qs.filter(balance_due__gt=0)
        return qs

    @action(detail=True, methods=["post"])
    def pay(self, request, pk=None):
        try:
            services.collect_payment(request.user, self.get_object(), parse_payments(request.data.get("payments", [])))
        except DjangoValidationError as e:
            return to_drf(e)
        return Response(InvoiceDetailSerializer(self.get_queryset().get(pk=pk)).data)

    @action(detail=True, methods=["post"], url_path="credit-note")
    def credit_note(self, request, pk=None):
        try:
            amount = int(request.data.get("amount", 0))
            services.issue_credit_note(request.user, self.get_object(), amount, request.data.get("reason", "").strip())
        except ValueError:
            return Response({"detail": "Amount must be whole paise."}, status=400)
        except DjangoValidationError as e:
            return to_drf(e)
        return Response(InvoiceDetailSerializer(self.get_queryset().get(pk=pk)).data)

    @action(detail=True, methods=["post"])
    def followup(self, request, pk=None):
        inv = self.get_object()
        pd = request.data.get("promise_date") or None
        try:
            pd = pd and date.fromisoformat(pd)
        except ValueError:
            return Response({"detail": "promise_date must be YYYY-MM-DD."}, status=400)
        DueFollowUp.objects.create(invoice=inv, promise_date=pd, note=request.data.get("note", "")[:200], created_by=request.user)
        return Response({"ok": True}, status=201)


@api_view(["GET"])
def dues(request):
    """Unpaid invoices, oldest first, with days overdue and the latest promise-to-pay."""
    today = date.today()
    last = DueFollowUp.objects.filter(invoice=OuterRef("pk")).order_by("-created_at")
    qs = (with_balance(Invoice.objects.filter(gym=request.user.gym_id)).filter(balance_due__gt=0)
          .select_related("member")
          .annotate(promise_date=Subquery(last.values("promise_date")[:1]), last_note=Subquery(last.values("note")[:1]))
          .order_by("date"))
    rows = [{
        "invoice": i.id, "number": i.number, "date": i.date, "member": i.member_id, "member_name": i.member.name,
        "phone": i.member.phone, "balance": i.balance_due, "days": (today - i.date).days,
        "promise_date": i.promise_date, "note": i.last_note,
    } for i in qs]
    sort = request.query_params.get("sort")
    if sort == "amount":
        rows.sort(key=lambda r: -r["balance"])
    return Response(rows)


@api_view(["GET", "POST"])
def cash_closing(request):
    today = date.today()
    system = Payment.objects.filter(gym=request.user.gym_id, received_by=request.user, date=today,
                                    mode=Payment.CASH).aggregate(s=Sum("amount"))["s"] or 0
    if request.method == "POST":
        try:
            counted = int(request.data["counted_cash"])
        except (KeyError, ValueError):
            return Response({"detail": "counted_cash (paise) is required."}, status=400)
        try:
            c = CashClosing.objects.create(gym_id=request.user.gym_id, staff=request.user, date=today,
                                           system_cash=system, counted_cash=counted, note=request.data.get("note", "")[:200])
        except IntegrityError:
            return Response({"detail": "You've already closed cash for today."}, status=400)
        audit(request.user, "cash.close", c, system=system, counted=counted, difference=c.difference)
    qs = CashClosing.objects.filter(gym=request.user.gym_id).select_related("staff")
    if not request.user.is_owner:
        qs = qs.filter(staff=request.user)
    history = [{"id": c.id, "date": c.date, "staff": c.staff.username, "system_cash": c.system_cash,
                "counted_cash": c.counted_cash, "difference": c.difference, "note": c.note} for c in qs[:60]]
    closed = qs.filter(staff=request.user, date=today).exists()
    return Response({"system_cash_today": system, "closed_today": closed, "history": history})


def build_dashboard(gym_id, today=None):
    today = today or date.today()
    soon = today + timedelta(days=EXPIRING_DAYS)
    members = Member.objects.filter(gym=gym_id).annotate(last_end=Max("memberships__end_date"))
    pays = Payment.objects.filter(gym=gym_id)
    invoices = with_balance(Invoice.objects.filter(gym=gym_id)).filter(balance_due__gt=0)

    def collection(on):
        rows = pays.filter(date=on).values("mode").annotate(total=Sum("amount"))
        return {r["mode"]: r["total"] for r in rows}

    ageing = {"0-7": 0, "8-30": 0, "30+": 0}
    top = []
    for i in invoices.select_related("member"):
        d = (today - i.date).days
        ageing["0-7" if d <= 7 else "8-30" if d <= 30 else "30+"] += i.balance_due
        top.append((i.balance_due, i.member.name))
    top.sort(reverse=True)

    # latest membership per member ending in the next 30 days: expected renewal money
    upcoming = Membership.objects.filter(member__gym=gym_id, end_date__gte=today, end_date__lte=today + timedelta(days=30))
    upcoming = upcoming.filter(end_date=Subquery(
        Membership.objects.filter(member=OuterRef("member")).order_by("-end_date").values("end_date")[:1]))

    return {
        "date": today,
        "members": {
            "active": members.filter(last_end__gt=soon).count(),
            "expiring": members.filter(last_end__gte=today, last_end__lte=soon).count(),
            "expired": members.filter(last_end__lt=today).count(),
            "total": members.count(),
        },
        "expiring_list": list(members.filter(last_end__gte=today, last_end__lte=soon).order_by("last_end")
                              .values("id", "name", "phone", "last_end")),
        "collection_today": collection(today),
        "collection_yesterday": collection(today - timedelta(days=1)),
        "collection_month": pays.filter(date__gte=today.replace(day=1)).aggregate(s=Sum("amount"))["s"] or 0,
        "dues_total": sum(ageing.values()),
        "dues_ageing": ageing,
        "top_defaulters": [{"name": n, "balance": b} for b, n in top[:5]],
        "joins_today": members.filter(joined_on=today).count(),
        "joins_yesterday": members.filter(joined_on=today - timedelta(days=1)).count(),
        "joins_month": members.filter(joined_on__gte=today.replace(day=1)).count(),
        "renewals_30d": upcoming.aggregate(n=Count("id"), amount=Sum("price")),
    }


@api_view(["GET"])
def dashboard(request):
    return Response(build_dashboard(request.user.gym_id))


@api_view(["GET"])
def payments_list(request):
    on = request.query_params.get("date")
    qs = Payment.objects.filter(gym=request.user.gym_id).select_related("received_by")
    if on:
        qs = qs.filter(date=on)
    return Response(PaymentSerializer(qs[:200], many=True).data)


@csrf_exempt
def razorpay_webhook(request):
    """payment_link.paid -> record the payment. Put invoice_id in the payment link's notes."""
    secret = settings.RAZORPAY_WEBHOOK_SECRET
    sig = request.headers.get("X-Razorpay-Signature", "")
    if request.method != "POST" or not secret:
        return HttpResponse(status=404)
    expected = hmac.new(secret.encode(), request.body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        return HttpResponse("bad signature", status=400)
    event = json.loads(request.body)
    if event.get("event") != "payment_link.paid":
        return HttpResponse("ignored")
    payment = event["payload"]["payment"]["entity"]
    notes = event["payload"]["payment_link"]["entity"].get("notes") or {}
    try:
        invoice = Invoice.objects.get(pk=int(notes.get("invoice_id", 0)))
    except (Invoice.DoesNotExist, ValueError):
        return HttpResponse("unknown invoice", status=200)  # 200 so Razorpay stops retrying a bad link
    if Payment.objects.filter(mode=Payment.RAZORPAY, reference=payment["id"]).exists():
        return HttpResponse("duplicate")
    try:
        with transaction.atomic():
            Payment.objects.create(gym_id=invoice.gym_id, invoice=invoice, amount=payment["amount"],
                                   mode=Payment.RAZORPAY, reference=payment["id"])
    except IntegrityError:
        return HttpResponse("duplicate")
    send_whatsapp(invoice.gym, invoice.member.phone, "receipt", invoice.member, name=invoice.member.name,
                  amount=rupees(payment["amount"]), mode="Razorpay", invoice=invoice.number, balance=rupees(invoice.balance))
    return HttpResponse("ok")
