from datetime import date, timedelta
from io import StringIO

from django.core.exceptions import PermissionDenied, ValidationError
from django.core.management import call_command
from django.test import override_settings
from rest_framework.test import APIClient

from core.models import MessageLog
from crm.models import Lead
from members.models import Attendance, Member
from members.services import at_risk, check_in

from . import services
from .models import Coupon, DiscountRequest, Expense, Invoice, ReferralReward, financial_year
from .tests import Base


class Offers(Base):
    def test_coupon_percent_limits_and_count(self):
        Coupon.objects.create(gym=self.gym, code="DIWALI", kind="pct", value=10, max_uses=1)
        inv, _ = services.checkout(self.rec, self.member, self.plan, waive_admission=True, coupon_code="diwali")
        self.assertEqual(inv.discount, 45000)
        self.assertIn("DIWALI", inv.discount_note)
        with self.assertRaises(ValidationError):  # max_uses reached
            services.checkout(self.rec, self.member, self.plan, coupon_code="DIWALI")
        Coupon.objects.create(gym=self.gym, code="OLD", kind="flat", value=100, valid_to=date.today() - timedelta(days=1))
        with self.assertRaises(ValidationError):
            services.checkout(self.rec, self.member, self.plan, coupon_code="OLD")
        self.assertEqual(Coupon.objects.get(code="DIWALI").used, 1)  # failed checkouts rolled back

    def test_referral_both_sides(self):
        self.gym.referral_discount = 20000
        self.gym.save()
        self.rec.refresh_from_db()
        services.checkout(self.rec, self.member, self.plan, waive_admission=True)  # referrer is an existing member
        friend = Member.objects.create(gym=self.gym, branch=self.branch, code="GYM-0002", name="Friend", phone="919000000001",
                                       referred_by=self.member)
        inv, _ = services.checkout(self.rec, friend, self.plan, waive_admission=True)
        self.assertEqual(inv.discount, 20000)
        renew, _ = services.checkout(self.rec, self.member, self.plan)
        self.assertEqual(renew.discount, 20000)
        self.assertEqual(ReferralReward.objects.get().used_on, renew)
        again, _ = services.checkout(self.rec, self.member, self.plan)
        self.assertEqual(again.discount, 0)  # reward used once

    def test_owner_approval_for_big_discount(self):
        with self.assertRaises(PermissionDenied):
            services.checkout(self.rec, self.member, self.plan, discount=200000)
        r = DiscountRequest.objects.create(gym=self.gym, member=self.member, amount=200000, reason="Corporate",
                                           requested_by=self.rec)
        with self.assertRaises(PermissionDenied):  # still pending
            services.checkout(self.rec, self.member, self.plan, discount=200000, approval_id=r.id)
        c = APIClient()
        c.force_authenticate(self.rec)
        self.assertEqual(c.post(f"/api/discount-requests/{r.id}/decide/", {"approve": True}, format="json").status_code, 403)
        c.force_authenticate(self.owner)
        self.assertEqual(c.post(f"/api/discount-requests/{r.id}/decide/", {"approve": True}, format="json").data["status"], "approved")
        inv, _ = services.checkout(self.rec, self.member, self.plan, discount=200000, approval_id=r.id)
        self.assertEqual(inv.discount, 200000)
        with self.assertRaises(PermissionDenied):  # one approval, one bill
            services.checkout(self.rec, self.member, self.plan, discount=200000, approval_id=r.id)


class AttendanceAndRetention(Base):
    def test_checkin_flags(self):
        a, created = check_in(self.member)
        self.assertFalse(a.allowed)
        self.assertEqual(a.flags, ["no_plan"])
        self.assertFalse(check_in(self.member)[1])  # one per day
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        a, _ = check_in(self.member, today=date.today() + timedelta(days=1))
        self.assertTrue(a.allowed)
        self.assertEqual(a.flags, ["dues"])

    def test_checkin_api_by_code_or_phone(self):
        c = APIClient()
        c.force_authenticate(self.rec)
        self.assertEqual(c.post("/api/checkin/", {"code": "gym-0001"}, format="json").data["name"], "Arun")
        self.assertTrue(c.post("/api/checkin/", {"code": "98765 43210"}, format="json").data["already"])
        self.assertTrue(c.post("/api/checkin/", {"code": "Arun"}, format="json").data["already"])
        self.assertTrue(c.post("/api/checkin/", {"member_id": self.member.id}, format="json").data["already"])
        self.assertEqual(c.get("/api/members/next-code/").data["code"], "GYM-0002")
        self.assertEqual(c.post("/api/checkin/", {"code": "nope"}, format="json").status_code, 404)

    def test_absence_birthday_and_at_risk(self):
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        today = date.today()
        Attendance.objects.create(gym=self.gym, member=self.member, date=today - timedelta(days=7))
        self.member.dob = today.replace(year=1990)
        self.member.save()
        self.assertEqual(at_risk(self.gym.id)[0]["reasons"], ["not seen 7 days"])
        call_command("run_daily", stdout=StringIO())
        call_command("run_daily", stdout=StringIO())
        sent = list(MessageLog.objects.filter(member=self.member).values_list("template", flat=True))
        self.assertEqual(sent.count("absence"), 1)
        self.assertEqual(sent.count("birthday"), 1)


class Leads(Base):
    def test_public_form_dedupes_and_convert(self):
        c = APIClient()
        url = f"/api/public/leads/{self.gym.lead_token}/"
        self.assertEqual(c.post(url, {"name": "Lia", "phone": "9123456780", "source": "instagram"}, format="json").status_code, 201)
        self.assertEqual(c.post(url, {"name": "Lia", "phone": "+91 91234 56780"}, format="json").status_code, 200)
        self.assertEqual(Lead.objects.count(), 1)
        self.assertEqual(MessageLog.objects.filter(template="lead_welcome").count(), 1)
        self.assertEqual(c.post("/api/public/leads/wrong/", {"name": "x", "phone": "9123456780"}, format="json").status_code, 404)
        staff = APIClient()
        staff.force_authenticate(self.rec)
        lead = Lead.objects.get()
        noted = staff.post(f"/api/leads/{lead.id}/note/", {"note": "Called, visiting tomorrow"}, format="json")
        self.assertEqual(len(noted.data["notes"]), 2)
        self.assertTrue(any(n["note"] == "Called, visiting tomorrow" for n in noted.data["notes"]))
        mid = staff.post(f"/api/leads/{lead.id}/convert/").data["member"]
        self.assertEqual(Member.objects.get(pk=mid).phone, "919123456780")
        lead.refresh_from_db()
        self.assertEqual(lead.status, Lead.JOINED)

    def test_followups_and_trial(self):
        today = date.today()
        lead = Lead.objects.create(gym=self.gym, name="Raj", phone="919111111111", created_on=today - timedelta(days=3))
        trial = Lead.objects.create(gym=self.gym, name="Tia", phone="919222222222", status=Lead.TRIAL,
                                    trial_date=today - timedelta(days=1))
        call_command("run_daily", stdout=StringIO())
        call_command("run_daily", stdout=StringIO())
        self.assertEqual(MessageLog.objects.filter(lead=lead, template="lead_day3").count(), 1)
        trial.refresh_from_db()
        self.assertEqual(trial.status, Lead.TRIAL_DONE)
        self.assertEqual(MessageLog.objects.filter(lead=trial, template="trial_after").count(), 1)


class Reports(Base):
    def test_profit_and_gst_register(self):
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True,
                                   payments=[{"amount": 332000, "mode": "cash"}])
        services.issue_credit_note(self.owner, inv, 118000, "Goodwill")
        Expense.objects.create(gym=self.gym, category="rent", amount=100000, created_by=self.owner)
        c = APIClient()
        c.force_authenticate(self.owner)
        r = c.get("/api/reports/").data
        self.assertEqual(r["profit"], 232000)
        self.assertEqual(r["gst"]["credit_notes"], 118000)
        self.assertEqual(r["gst"]["cn_cgst"] + r["gst"]["cn_sgst"], 18000)
        rows = c.get("/api/reports/gst/?fmt=json").data
        self.assertEqual([x["type"] for x in rows], ["invoice", "credit_note"])
        self.assertEqual(rows[1]["total"], -118000)
        csv_text = c.get("/api/reports/gst/").content.decode()
        self.assertIn("4500.00", csv_text)
        c.force_authenticate(self.rec)
        self.assertEqual(c.get("/api/reports/").status_code, 403)


class MemberApp(Base):
    def test_link_login_scoping_and_revoke(self):
        from portal.views import app_link

        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        other = Member.objects.create(gym=self.gym, branch=self.branch, code="GYM-0009", name="Other", phone="919333333333")
        other_inv, _ = services.checkout(self.owner, other, self.plan, waive_admission=True)

        token = app_link(self.member).split("t=")[1]
        c = APIClient()
        self.assertEqual(c.get("/api/m/me/").status_code, 403)
        self.assertEqual(c.post("/api/m/login/", {"t": "bad"}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/m/login/", {"t": token}, format="json").status_code, 200)
        me = c.get("/api/m/me/").data
        self.assertEqual(me["member"]["code"], "GYM-0001")
        self.assertEqual(me["balance"], 450000)
        self.assertEqual(c.get(f"/api/m/invoices/{other_inv.id}/").status_code, 404)  # can't see others' bills
        self.assertEqual(c.post("/api/m/progress/", {"weight_kg": "72.5"}, format="json").status_code, 201)
        self.member.app_token_version += 1  # gym revokes the app link
        self.member.save()
        self.assertEqual(c.get("/api/m/me/").status_code, 403)
        self.assertEqual(c.post("/api/m/login/", {"t": token}, format="json").status_code, 400)

    def test_member_posts_need_csrf(self):
        from portal.views import app_link

        c = APIClient(enforce_csrf_checks=True)
        c.post("/api/m/login/", {"t": app_link(self.member).split("t=")[1]}, format="json")
        self.assertEqual(c.post("/api/m/progress/", {"weight_kg": "70"}, format="json").status_code, 403)
        c.get("/api/auth/me/")  # sets the csrftoken cookie
        ok = c.post("/api/m/progress/", {"weight_kg": "70"}, format="json", HTTP_X_CSRFTOKEN=c.cookies["csrftoken"].value)
        self.assertEqual(ok.status_code, 201)  # so the 403 above was the CSRF check, not a failed login


class PaymentSettings(Base):
    def test_secrets_encrypted_hidden_and_kept_when_blank(self):
        c = APIClient()
        c.force_authenticate(self.owner)
        r = c.patch("/api/gym/", {"upi_id": "demo@okicici", "razorpay_key_id": "rzp_test_abc", "razorpay_key_secret": "s3cret"},
                    format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertNotIn("razorpay_key_secret", r.data)
        self.assertTrue(r.data["razorpay_ready"])
        self.gym.refresh_from_db()
        self.assertNotIn("s3cret", self.gym.razorpay_key_secret)  # stored encrypted
        from core.crypto import unseal
        self.assertEqual(unseal(self.gym.razorpay_key_secret), "s3cret")
        c.patch("/api/gym/", {"razorpay_key_secret": ""}, format="json")  # blank keeps the saved secret
        self.gym.refresh_from_db()
        self.assertEqual(unseal(self.gym.razorpay_key_secret), "s3cret")
        self.assertEqual(c.patch("/api/gym/", {"upi_id": "not a upi"}, format="json").status_code, 400)
        c.force_authenticate(self.rec)
        self.assertEqual(c.patch("/api/gym/", {"upi_id": "x@ybl"}, format="json").status_code, 403)

    def test_upi_link_in_member_app(self):
        from portal.views import app_link

        self.gym.upi_id = "demo@okicici"
        self.gym.save()
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        c = APIClient()
        c.post("/api/m/login/", {"t": app_link(self.member).split("t=")[1]}, format="json")
        me = c.get("/api/m/me/").data
        self.assertFalse(me["online_pay"])
        self.assertEqual(me["invoices"][0]["upi_link"],
                         f"upi://pay?pa=demo%40okicici&pn=G&am=4500.00&cu=INR&tn=XG%2F{financial_year(date.today())}%2F0001")

    def test_webhook_rejects_other_gyms_invoice(self):
        import hashlib, hmac, json
        from core.crypto import seal
        from core.models import Branch, Gym

        other = Gym.objects.create(name="Other", razorpay_webhook_secret=seal("other"))
        Branch.objects.create(gym=other, name="B", code="OT")
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        raw = json.dumps({"event": "payment_link.paid", "payload": {"payment": {"entity": {"id": "pay_x", "amount": 100}},
                          "payment_link": {"entity": {"notes": {"invoice_id": str(inv.id)}}}}}).encode()
        sig = hmac.new(b"other", raw, hashlib.sha256).hexdigest()
        r = APIClient().post(f"/api/webhooks/razorpay/{other.id}/", raw, content_type="application/json", HTTP_X_RAZORPAY_SIGNATURE=sig)
        self.assertEqual(r.content, b"unknown invoice")
        self.assertFalse(Invoice.objects.get(pk=inv.pk).payments.exists())


class DashboardTrend(Base):
    def test_trend_zero_filled(self):
        services.checkout(self.owner, self.member, self.plan, waive_admission=True, payments=[{"amount": 5000, "mode": "cash"}])
        c = APIClient()
        c.force_authenticate(self.owner)
        t = c.get("/api/dashboard/").data["collection_trend"]
        self.assertEqual(len(t), 14)
        self.assertEqual((t[-1]["date"], t[-1]["total"]), (date.today(), 5000))
        self.assertEqual(t[0]["total"], 0)


class ValidationAndEmailGuards(Base):
    def test_credit_note_and_payment_cannot_exceed_balance(self):
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True,
                                   payments=[{"amount": 300000, "mode": "cash"}])
        with self.assertRaises(ValidationError):
            services.issue_credit_note(self.owner, inv, 200000, "Too much")
        c = APIClient()
        c.force_authenticate(self.owner)
        self.assertEqual(c.post(f"/api/invoices/{inv.id}/credit-note/", {"amount": 200000, "reason": "Over"}, format="json").status_code, 400)
        self.assertEqual(c.post(f"/api/invoices/{inv.id}/pay/", {"payments": [{"amount": 200000, "mode": "cash"}]}, format="json").status_code, 400)
        r = c.post(f"/api/invoices/{inv.id}/credit-note/", {"amount": 150000, "reason": "Exact"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["balance"], 0)

    def test_unpaid_renewal_sends_invoice_html_and_test_email_html(self):
        from django.core import mail

        self.member.email = "arun@member.test"
        self.member.save(update_fields=["email"])
        with self.captureOnCommitCallbacks(execute=True):
            services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        self.assertEqual(MessageLog.objects.filter(member=self.member).count(), 1)
        self.assertTrue(mail.outbox[-1].alternatives)
        with self.captureOnCommitCallbacks(execute=True):
            services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        latest = MessageLog.objects.filter(member=self.member).order_by("-id").first()
        self.assertEqual(latest.template, "invoice")
        self.assertTrue(mail.outbox[-1].alternatives)
        self.assertIn("Tax Invoice", mail.outbox[-1].alternatives[0][0])
        self.assertIn("View &amp; Print Bill", mail.outbox[-1].alternatives[0][0])

        c = APIClient()
        c.force_authenticate(self.owner)
        self.owner.email = "owner@gym.test"
        self.owner.save(update_fields=["email"])
        r = c.post("/api/gym/test-email/", {}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(mail.outbox[-1].alternatives)
        self.assertEqual(mail.outbox[-1].alternatives[0][1], "text/html")

    def test_shared_phone_checkin_and_misc_guards(self):
        other = Member.objects.create(gym=self.gym, branch=self.branch, code="GYM-9999", name="Twin", phone=self.member.phone)
        c = APIClient()
        c.force_authenticate(self.rec)
        self.assertEqual(c.post("/api/checkin/", {"code": self.member.phone[-10:]}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/checkin/", {"member_id": other.id}, format="json").status_code, 201)

        c.force_authenticate(self.owner)
        self.assertEqual(c.post("/api/cash-closing/", {"counted_cash": -100}, format="json").status_code, 400)
        self.assertEqual(c.delete(f"/api/branches/{self.branch.id}/").status_code, 405)
        self.assertEqual(services.next_member_code(self.gym), "GYM-10000")

        _, ms = services.checkout(self.owner, self.member, self.plan, waive_admission=True,
                                  start_date=date.today() - timedelta(days=120))
        with self.assertRaises(ValidationError):
            services.freeze_membership(self.owner, ms, date.today(), date.today() + timedelta(days=5), "Expired")
