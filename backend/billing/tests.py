from django.core.cache import cache
import hashlib
import hmac
import json
from datetime import date, timedelta
from io import StringIO

from django.core.exceptions import PermissionDenied, ValidationError
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from core.models import Branch, Gym, MessageLog, User
from members.models import Member, Plan, PlanPrice, add_months

from . import services
from .models import Counter, Invoice, Payment, financial_year


class Base(TestCase):
    def setUp(self):
        cache.clear()  # rate-limit counts must not carry over between tests
        self.gym = Gym.objects.create(name="G", gst_registered=True, gstin="32ABCDE1234F1Z5", admission_fee=50000,
                                      owner_email="owner@gym.test")
        self.branch = Branch.objects.create(gym=self.gym, name="Main", code="XG")
        self.owner = User.objects.create_user("owner", password="x", gym=self.gym, branch=self.branch, role="owner")
        self.rec = User.objects.create_user("rec", password="x", gym=self.gym, branch=self.branch, role="reception")
        self.plan = Plan.objects.create(gym=self.gym, name="3 Months", months=3)
        PlanPrice.objects.create(plan=self.plan, price=450000, effective_from=date(2020, 1, 1))
        self.locker = Plan.objects.create(gym=self.gym, name="Locker", kind="addon")
        PlanPrice.objects.create(plan=self.locker, price=30000, effective_from=date(2020, 1, 1))
        self.member = Member.objects.create(gym=self.gym, branch=self.branch, code="GYM-0001", name="Arun", phone="919876543210")


class PureLogic(TestCase):
    def test_gst_split_inclusive(self):
        self.assertEqual(services.split_gst(118000, 18, False), (100000, 9000, 9000, 0))
        self.assertEqual(services.split_gst(118000, 18, True), (100000, 0, 0, 18000))
        t, c, s, _ = services.split_gst(450001, 18, False)
        self.assertEqual(t + c + s, 450001)  # rounding never loses a paisa
        self.assertEqual(services.split_gst(5000, 0, False), (5000, 0, 0, 0))

    def test_financial_year_and_months(self):
        self.assertEqual(financial_year(date(2026, 3, 31)), "25-26")
        self.assertEqual(financial_year(date(2026, 4, 1)), "26-27")
        self.assertEqual(add_months(date(2026, 1, 31), 1), date(2026, 2, 28))
        p = Plan(months=3, days=0)
        self.assertEqual(p.end_date(date(2026, 11, 22)), date(2027, 2, 21))  # the PDF's example
        self.assertEqual(Plan(months=0, days=1).end_date(date(2026, 11, 22)), date(2026, 11, 22))


class Checkout(Base):
    def test_new_member_full_flow(self):
        inv, ms = services.checkout(self.rec, self.member, self.plan, [self.locker],
                                    payments=[{"amount": 200000, "mode": "cash"}, {"amount": 100000, "mode": "upi", "reference": "U1"}])
        self.assertEqual(inv.total, 450000 + 30000 + 50000)
        self.assertEqual(inv.kind, Invoice.TAX_INVOICE)
        self.assertEqual(inv.taxable + inv.cgst + inv.sgst, inv.total)
        self.assertEqual(inv.balance, inv.total - 300000)
        self.assertEqual(inv.number, f"XG/{financial_year(date.today())}/0001")
        self.assertEqual(ms.start_date, date.today())
        templates = list(MessageLog.objects.values_list("template", flat=True).order_by("id"))
        self.assertEqual(templates, ["welcome", "receipt"])  # split payment = one receipt

    def test_renewal_starts_after_old_end_and_keeps_old_rate(self):
        _, first = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        PlanPrice.objects.create(plan=self.plan, price=500000, effective_from=date.today())
        inv, second = services.checkout(self.owner, self.member, self.plan)
        self.assertEqual(second.start_date, first.end_date + timedelta(days=1))
        self.assertEqual(second.price, 450000)
        self.assertEqual(inv.total, 450000)  # no admission fee on renewal
        self.assertTrue(inv.number.endswith("/0002"))

    def test_reception_discount_limit(self):
        with self.assertRaises(PermissionDenied):
            services.checkout(self.rec, self.member, self.plan, discount=200000)
        self.assertFalse(Invoice.objects.exists())  # whole checkout rolled back
        inv, _ = services.checkout(self.owner, self.member, self.plan, discount=200000)
        self.assertEqual(inv.discount, 200000)

    def test_overpayment_rejected(self):
        with self.assertRaises(ValidationError):
            services.checkout(self.rec, self.member, self.plan, payments=[{"amount": 99999999, "mode": "cash"}])
        self.assertFalse(Invoice.objects.exists())

    def test_igst_for_out_of_state_corporate(self):
        self.member.gstin = "29ABCDE1234F1Z5"
        self.member.save()
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        self.assertTrue(inv.is_igst)
        self.assertEqual(inv.cgst + inv.sgst, 0)

    def test_unregistered_gym_issues_bill_of_supply(self):
        self.gym.gst_registered = False
        self.gym.save()
        self.rec.refresh_from_db()
        inv, _ = services.checkout(self.rec, self.member, self.plan, waive_admission=True)
        self.assertEqual(inv.kind, Invoice.BILL_OF_SUPPLY)
        self.assertEqual(inv.taxable, inv.total)


class LockedRecords(Base):
    def test_invoice_and_payment_cannot_change(self):
        inv, _ = services.checkout(self.owner, self.member, self.plan, payments=[{"amount": 1000, "mode": "cash"}])
        inv.total = 1
        with self.assertRaises(ValidationError):
            inv.save()
        with self.assertRaises(ValidationError):
            Payment.objects.first().delete()

    def test_credit_note_owner_only_and_reduces_balance(self):
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        with self.assertRaises(PermissionDenied):
            services.issue_credit_note(self.rec, inv, 1000, "x")
        cn = services.issue_credit_note(self.owner, inv, 50000, "Wrong plan")
        self.assertIn("/CN/", cn.number)
        self.assertEqual(Invoice.objects.get(pk=inv.pk).balance, 400000)
        with self.assertRaises(ValidationError):
            services.issue_credit_note(self.owner, inv, 400001, "too much")

    def test_freeze_extends_end(self):
        _, ms = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        old_end = ms.end_date
        services.freeze_membership(self.owner, ms, date.today(), date.today() + timedelta(days=9))
        ms.refresh_from_db()
        self.assertEqual(ms.end_date, old_end + timedelta(days=10))
        self.assertEqual(ms.status(), "frozen")
        with self.assertRaises(ValidationError):
            services.freeze_membership(self.owner, ms, date.today(), date.today())


class Api(Base):
    def setUp(self):
        super().setUp()
        self.c = APIClient()
        self.c.force_authenticate(self.rec)

    def test_member_create_checkout_and_dues(self):
        r = self.c.post("/api/members/", {"name": "Bina", "phone": "98765 43210"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["code"], "GYM-0002")
        mid = r.data["id"]
        r = self.c.post(f"/api/members/{mid}/checkout/", {"plan": self.plan.id, "payments": [{"amount": 100000, "mode": "cash"}]}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        dues = self.c.get("/api/dues/").data
        self.assertEqual(dues[0]["balance"], 500000 - 100000)
        r = self.c.post(f"/api/invoices/{dues[0]['invoice']}/pay/", {"payments": [{"amount": 400000, "mode": "upi"}]}, format="json")
        self.assertEqual(r.data["balance"], 0)
        self.assertEqual(self.c.get("/api/dues/").data, [])
        self.assertEqual(self.c.get("/api/members/?status=active").data["count"], 1)
        self.assertEqual(self.c.get("/api/dashboard/").data["collection_today"], {"cash": 100000, "upi": 400000})
        r = self.c.post("/api/cash-closing/", {"counted_cash": 90000}, format="json")
        self.assertEqual(r.data["history"][0]["difference"], -10000)

    def test_other_gym_is_invisible(self):
        other = Gym.objects.create(name="Other")
        b = Branch.objects.create(gym=other, name="B", code="OT")
        Member.objects.create(gym=other, branch=b, code="GYM-0001", name="Spy", phone="919000000000")
        self.assertEqual(self.c.get("/api/members/").data["count"], 1)

    def test_reception_cannot_manage_plans_or_staff(self):
        self.assertEqual(self.c.post("/api/plans/", {"name": "X", "months": 1, "price": 1}, format="json").status_code, 403)
        self.assertEqual(self.c.get("/api/staff/").status_code, 403)

    def _hook(self, body):
        raw = json.dumps(body).encode()
        sig = hmac.new(b"whsec", raw, hashlib.sha256).hexdigest()
        return APIClient().post(f"/api/webhooks/razorpay/{self.gym.id}/", raw, content_type="application/json", HTTP_X_RAZORPAY_SIGNATURE=sig)

    def test_razorpay_webhook_idempotent(self):
        from core.crypto import seal

        self.gym.razorpay_webhook_secret = seal("whsec")
        self.gym.save()
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        body = {"event": "payment_link.paid", "payload": {"payment": {"entity": {"id": "pay_1", "amount": 1000}},
                                                          "payment_link": {"entity": {"notes": {"invoice_id": str(inv.id)}}}}}
        self.assertEqual(self._hook(body).content, b"ok")
        self.assertEqual(self._hook(body).content, b"duplicate")
        self.assertEqual(Payment.objects.filter(reference="pay_1").count(), 1)
        bad = APIClient().post(f"/api/webhooks/razorpay/{self.gym.id}/", b"{}", content_type="application/json", HTTP_X_RAZORPAY_SIGNATURE="x")
        self.assertEqual(bad.status_code, 400)


class Daily(Base):
    def test_reminders_once_per_day(self):
        _, ms = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        ms.end_date = date.today() + timedelta(days=2)
        ms.save()
        call_command("run_daily", stdout=StringIO())
        call_command("run_daily", stdout=StringIO())
        self.assertEqual(MessageLog.objects.filter(template="expiry_before").count(), 1)
        self.assertEqual(MessageLog.objects.filter(template="owner_report").count(), 1)
