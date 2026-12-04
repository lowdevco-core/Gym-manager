import csv
import hashlib
import io
import hmac
import json
from datetime import date, timedelta

from django.conf import settings
from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Max, OuterRef, Q, Subquery, Sum
from django.http import HttpResponse
from django.views.decorators.csrf import csrf_exempt
from openpyxl import Workbook
from openpyxl.styles import Font
from rest_framework import serializers, viewsets
from rest_framework.decorators import action, api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from core.crypto import unseal
from core.models import Gym, MessageLog
from core.push import notify_staff
from core.services import TEMPLATES, audit, bill_link, rupees, wa_link
from core.permissions import AnyStaff, IsOwner, OwnerWritesOnly
from core.views import GymScoped, resolve_branch, resolve_branch_id
from crm.models import Lead
from members.models import EXPIRING_DAYS, Attendance, Member, Membership
from members.services import at_risk
from members.views import parse_payments, to_drf

from . import services
from .models import (CashClosing, Coupon, CreditNote, DiscountRequest, DueFollowUp, Expense, Invoice, Payment,
                     with_balance)
from .pdf import invoice_pdf
from .reports import build_report, gst_register


class PaymentSerializer(serializers.ModelSerializer):
    received_by = serializers.CharField(source="received_by.display_name", default=None)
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
    bill_link = serializers.SerializerMethodField()
    whatsapp = serializers.SerializerMethodField()
    payments = PaymentSerializer(many=True, read_only=True)
    credit_notes = CreditNoteSerializer(many=True, read_only=True)
    member_phone = serializers.CharField(source="member.phone")
    member_address = serializers.CharField(source="member.address")
    branch_name = serializers.CharField(source="branch.name")
    created_by = serializers.CharField(source="created_by.display_name", default="Online self-serve")

    class Meta(InvoiceSerializer.Meta):
        fields = InvoiceSerializer.Meta.fields + [
            "lines", "payments", "credit_notes", "member_phone", "member_address", "member_gstin", "branch_name",
            "gross", "taxable", "cgst", "sgst", "igst", "gst_rate", "is_igst", "created_by", "bill_link", "whatsapp",
            "discount_note",
        ]

    def get_bill_link(self, inv):
        return bill_link(inv)

    def get_whatsapp(self, inv):
        """Pre-filled WhatsApp message (receipt, or reminder if something is due); staff tap Send."""
        m = inv.member
        tpl = "dues" if inv.balance_due > 0 else "receipt"
        text = TEMPLATES[tpl][1].format(gym=inv.gym.name, name=m.name, invoice=inv.number, balance=rupees(inv.balance_due),
                                        amount=rupees(inv.paid_sum), mode="total paid", bill=bill_link(inv))
        return wa_link(m.phone, text)

    def get_lines(self, inv):
        return [{"description": l.description, "amount": l.amount} for l in inv.lines.all()]


class InvoiceViewSet(GymScoped, viewsets.ReadOnlyModelViewSet):
    queryset = Invoice.objects.select_related("member", "branch", "created_by")

    def get_serializer_class(self):
        return InvoiceDetailSerializer if self.action == "retrieve" else InvoiceSerializer

    def get_queryset(self):
        qs = with_balance(super().get_queryset())
        bid = resolve_branch_id(self.request)
        if bid is not None:
            qs = qs.filter(branch_id=bid)
        p = self.request.query_params
        if m := p.get("member"):
            qs = qs.filter(member_id=m)
        if p.get("due") == "1":
            qs = qs.filter(balance_due__gt=0)
        return qs

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        inv = self.get_object()
        resp = HttpResponse(invoice_pdf(inv), content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="{inv.number.replace("/", "-")}.pdf"'
        return resp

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
          .select_related("member", "gym", "branch")
          .annotate(promise_date=Subquery(last.values("promise_date")[:1]), last_note=Subquery(last.values("note")[:1]))
          .order_by("date"))
    bid = resolve_branch_id(request)
    if bid is not None:
        qs = qs.filter(branch_id=bid)
    rows = [{
        "invoice": i.id, "number": i.number, "date": i.date, "member": i.member_id, "member_name": i.member.name,
        "phone": i.member.phone, "branch_name": i.branch.name if i.branch_id else None,
        "balance": i.balance_due, "days": (today - i.date).days,
        "promise_date": i.promise_date, "note": i.last_note,
        "whatsapp": wa_link(i.member.phone, TEMPLATES["dues"][1].format(
            gym=i.gym.name, name=i.member.name, balance=rupees(i.balance_due), invoice=i.number, bill=bill_link(i))),
    } for i in qs]
    sort = request.query_params.get("sort")
    if sort == "amount":
        rows.sort(key=lambda r: -r["balance"])
    return Response(rows)


@api_view(["GET", "POST"])
def cash_closing(request):
    today = date.today()
    bid = resolve_branch_id(request)
    sys_qs = Payment.objects.filter(gym=request.user.gym_id, received_by=request.user, date=today, mode=Payment.CASH)
    if bid is not None:
        sys_qs = sys_qs.filter(invoice__branch_id=bid)
    system = sys_qs.aggregate(s=Sum("amount"))["s"] or 0
    if request.method == "POST":
        try:
            counted = int(request.data["counted_cash"])
        except (KeyError, ValueError, TypeError):
            return Response({"detail": "counted_cash (paise) is required."}, status=400)
        if counted < 0:
            return Response({"detail": "Counted cash cannot be negative."}, status=400)
        try:
            c = CashClosing.objects.create(gym_id=request.user.gym_id, staff=request.user, date=today,
                                           system_cash=system, counted_cash=counted, note=request.data.get("note", "")[:200])
        except IntegrityError:
            return Response({"detail": "You've already closed cash for today."}, status=400)
        audit(request.user, "cash.close", c, system=system, counted=counted, difference=c.difference)
    qs = CashClosing.objects.filter(gym=request.user.gym_id).select_related("staff")
    if bid is not None:
        qs = qs.filter(staff__branch_id=bid)
    if not request.user.is_owner:
        qs = qs.filter(staff=request.user)
    history = [{"id": c.id, "date": c.date, "staff": c.staff.display_name, "system_cash": c.system_cash,
                "counted_cash": c.counted_cash, "difference": c.difference, "note": c.note} for c in qs[:60]]
    closed = qs.filter(staff=request.user, date=today).exists()
    return Response({"system_cash_today": system, "closed_today": closed, "history": history})


def trend(pays, today, days):
    """Daily collection for the last `days` days, zero-filled, oldest first."""
    start = today - timedelta(days=days - 1)
    totals = dict(pays.filter(date__gte=start, date__lte=today).values_list("date").annotate(s=Sum("amount")))
    return [{"date": start + timedelta(days=i), "total": totals.get(start + timedelta(days=i), 0)} for i in range(days)]


def build_dashboard(gym_id, today=None, branch_id=None):
    today = today or date.today()
    soon = today + timedelta(days=EXPIRING_DAYS)
    members_qs = Member.objects.filter(gym=gym_id)
    pays = Payment.objects.filter(gym=gym_id)
    inv_qs = Invoice.objects.filter(gym=gym_id)
    upcoming = Membership.objects.filter(member__gym=gym_id, end_date__gte=today, end_date__lte=today + timedelta(days=30))
    att_qs = Attendance.objects.filter(gym=gym_id, date=today)
    leads_qs = Lead.objects.filter(gym=gym_id, status__in=Lead.OPEN)
    req_qs = DiscountRequest.objects.filter(gym=gym_id, status=DiscountRequest.PENDING)

    if branch_id is not None:
        members_qs = members_qs.filter(branch_id=branch_id)
        pays = pays.filter(invoice__branch_id=branch_id)
        inv_qs = inv_qs.filter(branch_id=branch_id)
        upcoming = upcoming.filter(member__branch_id=branch_id)
        att_qs = att_qs.filter(Q(branch_id=branch_id) | Q(branch__isnull=True, member__branch_id=branch_id))
        leads_qs = leads_qs.filter(branch_id=branch_id)
        req_qs = req_qs.filter(member__branch_id=branch_id)

    members = members_qs.annotate(last_end=Max("memberships__end_date"))
    invoices = with_balance(inv_qs).filter(balance_due__gt=0)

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
    upcoming = upcoming.filter(end_date=Subquery(
        Membership.objects.filter(member=OuterRef("member")).order_by("-end_date").values("end_date")[:1]))

    return {
        "date": today,
        "branch_id": branch_id,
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
        "at_risk": len(at_risk(gym_id, today, branch_id=branch_id)),
        "checkins_today": att_qs.count(),
        "open_leads": leads_qs.count(),
        "pending_approvals": req_qs.count(),
        "collection_trend": trend(pays, today, 14),
        "whatsapp_to_send": MessageLog.objects.filter(gym=gym_id, channel="whatsapp", status="to_send").count(),
    }


@api_view(["GET"])
def dashboard(request):
    return Response(build_dashboard(request.user.gym_id, branch_id=resolve_branch_id(request)))


@api_view(["GET"])
def payments_list(request):
    on = request.query_params.get("date")
    qs = Payment.objects.filter(gym=request.user.gym_id).select_related("received_by")
    bid = resolve_branch_id(request)
    if bid is not None:
        qs = qs.filter(invoice__branch_id=bid)
    if on:
        qs = qs.filter(date=on)
    return Response(PaymentSerializer(qs[:200], many=True).data)


@csrf_exempt
def razorpay_webhook(request, gym_id):
    """payment_link.paid -> record the payment. Each gym has its own URL and secret; invoice_id is in the link's notes."""
    gym = Gym.objects.filter(pk=gym_id).first()
    secret = unseal(gym.razorpay_webhook_secret) if gym else ""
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
        invoice = Invoice.objects.get(pk=int(notes.get("invoice_id", 0)), gym=gym)  # a gym can only pay its own bills
    except (Invoice.DoesNotExist, ValueError):
        return HttpResponse("unknown invoice", status=200)  # 200 so Razorpay stops retrying a bad link
    if Payment.objects.filter(mode=Payment.RAZORPAY, reference=payment["id"]).exists():
        return HttpResponse("duplicate")
    try:
        with transaction.atomic():
            p = Payment.objects.create(gym_id=invoice.gym_id, invoice=invoice, amount=payment["amount"],
                                       mode=Payment.RAZORPAY, reference=payment["id"])
            services.activate_self_renewal(invoice)
    except IntegrityError:
        return HttpResponse("duplicate")
    services.send_receipt(invoice, [p])
    notify_staff(gym, f"Online payment: Rs {rupees(p.amount)}", f"{invoice.member.name} paid invoice {invoice.number}")
    return HttpResponse("ok")


class CouponViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Coupon.objects.all()
    permission_classes = [OwnerWritesOnly]
    http_method_names = ["get", "post", "patch"]

    class serializer_class(serializers.ModelSerializer):
        class Meta:
            model = Coupon
            fields = ["id", "code", "description", "kind", "value", "valid_from", "valid_to", "max_uses", "used", "is_active"]
            read_only_fields = ["used"]

        def validate_code(self, v):
            return v.strip().upper()

        def validate(self, d):
            kind = d.get("kind", getattr(self.instance, "kind", None))
            value = d.get("value", getattr(self.instance, "value", 0))
            if kind == Coupon.PCT and not 1 <= value <= 100:
                raise serializers.ValidationError("A percent coupon must be 1-100%.")
            return d

    def perform_create(self, s):
        try:
            c = s.save(gym_id=self.request.user.gym_id)
        except IntegrityError:
            raise serializers.ValidationError("That coupon code already exists.")
        audit(self.request.user, "coupon.create", c, code=c.code)

    def perform_update(self, s):
        audit(self.request.user, "coupon.update", s.save(), data=self.request.data)


class DiscountRequestViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = DiscountRequest.objects.select_related("member", "requested_by", "decided_by")
    http_method_names = ["get", "post"]

    class serializer_class(serializers.ModelSerializer):
        member_name = serializers.CharField(source="member.name", read_only=True)
        requested_by = serializers.CharField(source="requested_by.display_name", read_only=True)
        decided_by = serializers.CharField(source="decided_by.display_name", read_only=True, default=None)

        class Meta:
            model = DiscountRequest
            fields = ["id", "member", "member_name", "amount", "reason", "status", "requested_by", "decided_by", "created_at"]
            read_only_fields = ["status"]

        def validate_member(self, m):
            if m.gym_id != self.context["request"].user.gym_id:
                raise serializers.ValidationError("Unknown member.")
            return m

    def get_queryset(self):
        qs = super().get_queryset()
        if st := self.request.query_params.get("status"):
            qs = qs.filter(status=st)
        return qs

    def perform_create(self, s):
        r = s.save(gym_id=self.request.user.gym_id, requested_by=self.request.user)
        audit(self.request.user, "discount.request", r, member=r.member.code, amount=r.amount)

    @action(detail=True, methods=["post"])
    def decide(self, request, pk=None):
        if not request.user.is_owner:
            return Response({"detail": "Only the owner can approve discounts."}, status=403)
        with transaction.atomic():
            r = DiscountRequest.objects.select_for_update().get(pk=self.get_object().pk)
            if r.status != DiscountRequest.PENDING:
                return Response({"detail": f"Already {r.status}."}, status=400)
            r.status = DiscountRequest.APPROVED if request.data.get("approve") else DiscountRequest.REJECTED
            r.decided_by = request.user
            r.save(update_fields=["status", "decided_by"])
        audit(request.user, f"discount.{r.status}", r, amount=r.amount)
        return Response(self.get_serializer(r).data)


class ExpenseViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Expense.objects.select_related("created_by")
    permission_classes = [IsOwner]
    http_method_names = ["get", "post", "patch", "delete"]

    class serializer_class(serializers.ModelSerializer):
        created_by = serializers.CharField(source="created_by.display_name", read_only=True)
        branch_name = serializers.CharField(source="branch.name", read_only=True, default=None)

        class Meta:
            model = Expense
            fields = ["id", "date", "category", "amount", "note", "bill_photo", "branch", "branch_name", "created_by"]

    def get_queryset(self):
        qs = super().get_queryset().select_related("branch")
        bid = resolve_branch_id(self.request)
        if bid is not None:
            qs = qs.filter(branch_id=bid)
        p = self.request.query_params
        if p.get("from"):
            qs = qs.filter(date__gte=p["from"])
        if p.get("to"):
            qs = qs.filter(date__lte=p["to"])
        return qs

    def perform_create(self, s):
        branch = s.validated_data.get("branch") or resolve_branch(self.request)
        e = s.save(gym_id=self.request.user.gym_id, branch=branch, created_by=self.request.user)
        audit(self.request.user, "expense.create", e, amount=e.amount, category=e.category)

    def perform_update(self, s):
        audit(self.request.user, "expense.update", s.save(), data={k: v for k, v in self.request.data.items() if k != "bill_photo"})

    def perform_destroy(self, e):
        audit(self.request.user, "expense.delete", e, amount=e.amount, category=e.category, date=str(e.date))
        e.delete()


def _period(request):
    today = date.today()
    try:
        start = date.fromisoformat(request.query_params.get("from") or today.replace(day=1).isoformat())
        end = date.fromisoformat(request.query_params.get("to") or today.isoformat())
    except ValueError:
        raise serializers.ValidationError("Dates must be YYYY-MM-DD.")
    if end < start:
        raise serializers.ValidationError("'to' must be on or after 'from'.")
    return start, end


@api_view(["GET"])
@permission_classes([IsOwner])
def report(request):
    return Response(build_report(request.user.gym_id, *_period(request), branch_id=resolve_branch_id(request)))


def _tabular_response(filename_stem, title, headers, records, fmt="csv"):
    if fmt == "xlsx":
        wb = Workbook()
        ws = wb.active
        ws.title = title[:31]
        ws.append(headers)
        for cell in ws[1]:
            cell.font = Font(bold=True)
        for row in records:
            ws.append(row)
        buf = io.BytesIO()
        wb.save(buf)
        resp = HttpResponse(
            buf.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp["Content-Disposition"] = f'attachment; filename="{filename_stem}.xlsx"'
        return resp
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(headers)
    w.writerows(records)
    resp = HttpResponse(out.getvalue(), content_type="text/csv")
    resp["Content-Disposition"] = f'attachment; filename="{filename_stem}.csv"'
    return resp


GST_COLUMNS = ["type", "number", "date", "doc_kind", "member", "gstin", "b2b", "rate", "taxable", "cgst", "sgst", "igst",
               "total", "against"]


@api_view(["GET"])
@permission_classes([IsOwner])
def gst_export(request):
    """CSV by default (opens in Excel; amounts in rupees); ?fmt=xlsx for Excel or ?fmt=json for JSON (paise)."""
    start, end = _period(request)
    rows = gst_register(request.user.gym_id, start, end, branch_id=resolve_branch_id(request))
    fmt = (request.query_params.get("fmt") or "csv").lower()
    if fmt == "json":
        return Response(rows)
    money = {"taxable", "cgst", "sgst", "igst", "total"}
    records = [[(f"{r.get(k, 0) / 100:.2f}" if k in money else r.get(k, "")) for k in GST_COLUMNS] for r in rows]
    return _tabular_response(f"gst-register-{start}-to-{end}", "GST Register", GST_COLUMNS, records, fmt="xlsx" if fmt == "xlsx" else "csv")


@api_view(["GET"])
@permission_classes([IsOwner])
def dues_export(request):
    today = date.today()
    last = DueFollowUp.objects.filter(invoice=OuterRef("pk")).order_by("-created_at")
    qs = (with_balance(Invoice.objects.filter(gym=request.user.gym_id)).filter(balance_due__gt=0)
          .select_related("member", "branch")
          .annotate(promise_date=Subquery(last.values("promise_date")[:1]), last_note=Subquery(last.values("note")[:1]))
          .order_by("date"))
    bid = resolve_branch_id(request)
    if bid is not None:
        qs = qs.filter(branch_id=bid)
    headers = ["invoice", "date", "member_code", "member_name", "phone", "branch", "total_rupees", "paid_rupees", "balance_due_rupees", "days_overdue", "promise_date", "note"]
    records = [[
        i.number, i.date.isoformat(), i.member.code, i.member.name, i.member.phone,
        i.branch.name if i.branch_id else "", f"{i.total / 100:.2f}", f"{i.paid_sum / 100:.2f}",
        f"{i.balance_due / 100:.2f}", (today - i.date).days,
        i.promise_date.isoformat() if i.promise_date else "", i.last_note or "",
    ] for i in qs]
    fmt = "xlsx" if (request.query_params.get("fmt") or "").lower() == "xlsx" else "csv"
    return _tabular_response(f"pending-dues-{today}", "Pending Dues", headers, records, fmt=fmt)


@api_view(["GET"])
@permission_classes([IsOwner])
def invoices_export(request):
    start, end = _period(request)
    qs = with_balance(Invoice.objects.filter(gym=request.user.gym_id, date__gte=start, date__lte=end)
                      .select_related("member", "branch")).order_by("date", "id")
    bid = resolve_branch_id(request)
    if bid is not None:
        qs = qs.filter(branch_id=bid)
    headers = ["number", "date", "kind", "branch", "member_code", "member_name", "gross_rupees", "discount_rupees",
               "total_rupees", "paid_rupees", "credited_rupees", "balance_rupees", "discount_note"]
    records = [[
        i.number, i.date.isoformat(), i.kind, i.branch.name if i.branch_id else "", i.member.code, i.member.name,
        f"{i.gross / 100:.2f}", f"{i.discount / 100:.2f}", f"{i.total / 100:.2f}", f"{i.paid_sum / 100:.2f}",
        f"{i.credited_sum / 100:.2f}", f"{i.balance_due / 100:.2f}", i.discount_note,
    ] for i in qs]
    fmt = "xlsx" if (request.query_params.get("fmt") or "").lower() == "xlsx" else "csv"
    return _tabular_response(f"invoices-{start}-to-{end}", "Invoices", headers, records, fmt=fmt)


@api_view(["GET"])
@permission_classes([IsOwner])
def expenses_export(request):
    start, end = _period(request)
    qs = Expense.objects.filter(gym=request.user.gym_id, date__gte=start, date__lte=end).select_related("branch", "created_by")
    bid = resolve_branch_id(request)
    if bid is not None:
        qs = qs.filter(branch_id=bid)
    headers = ["date", "category", "branch", "amount_rupees", "note", "recorded_by"]
    records = [[
        e.date.isoformat(), e.category, e.branch.name if e.branch_id else "",
        f"{e.amount / 100:.2f}", e.note, e.created_by.display_name,
    ] for e in qs]
    fmt = "xlsx" if (request.query_params.get("fmt") or "").lower() == "xlsx" else "csv"
    return _tabular_response(f"expenses-{start}-to-{end}", "Expenses", headers, records, fmt=fmt)


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def public_bill(request, token):
    """The bill link sent to members: view/print one invoice without logging in. The signed token is the access."""
    try:
        pk = signing.loads(token, salt="bill")
    except signing.BadSignature:
        return Response({"detail": "This bill link is invalid."}, status=404)
    inv = with_balance(Invoice.objects.select_related("member", "branch", "created_by", "gym")).filter(pk=pk).first()
    if not inv:
        return Response({"detail": "Bill not found."}, status=404)
    data = InvoiceDetailSerializer(inv).data
    data.pop("whatsapp", None)
    g = inv.gym
    data["gym"] = {"name": g.name, "address": g.address, "gstin": g.gstin, "phone": g.phone, "email": g.email, "upi_id": g.upi_id}
    data["upi_link"] = g.upi_link(inv.balance_due, inv.number) if g.upi_id and inv.balance_due > 0 else None
    return Response(data)


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def public_bill_pdf(request, token):
    """Download a genuine PDF invoice via the public signed bill link."""
    from .pdf import invoice_pdf

    try:
        pk = signing.loads(token, salt="bill")
    except signing.BadSignature:
        return Response({"detail": "This bill link is invalid."}, status=404)
    inv = Invoice.objects.select_related("gym", "member", "branch").filter(pk=pk).first()
    if not inv:
        return Response({"detail": "Bill not found."}, status=404)
    resp = HttpResponse(invoice_pdf(inv), content_type="application/pdf")
    resp["Content-Disposition"] = f'attachment; filename="{inv.number.replace("/", "-")}.pdf"'
    return resp


@api_view(["GET"])
@permission_classes([AnyStaff])
def nav_counts(request):
    """Small numbers for the sidebar badges; cheap enough to fetch on every page change."""
    g = request.user.gym_id
    if request.user.role == request.user.TRAINER:
        return Response({})  # trainers don't see leads, dues or messages
    bid = resolve_branch_id(request)
    leads_qs = Lead.objects.filter(gym=g, status__in=Lead.OPEN)
    dues_qs = Invoice.objects.filter(gym=g)
    req_qs = DiscountRequest.objects.filter(gym=g, status=DiscountRequest.PENDING)
    if bid is not None:
        leads_qs = leads_qs.filter(branch_id=bid)
        dues_qs = dues_qs.filter(branch_id=bid)
        req_qs = req_qs.filter(member__branch_id=bid)
    return Response({
        "whatsapp": MessageLog.objects.filter(gym=g, channel="whatsapp", status="to_send").count(),
        "leads": leads_qs.count(),
        "dues": with_balance(dues_qs).filter(balance_due__gt=0).count(),
        "approvals": req_qs.count(),
    })
