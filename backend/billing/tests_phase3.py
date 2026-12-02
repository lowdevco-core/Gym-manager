import hashlib
import hmac
import io
import json
from datetime import date, timedelta
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook, load_workbook
from rest_framework.test import APIClient

from core.crypto import seal
from core.models import AuditLog, Branch, MessageLog, User
from members.models import Attendance, Member, Membership, Plan, PlanPrice

from . import services
from .models import Expense, Invoice, Payment
from .tests import Base


class MemberPortalAndPdfTests(Base):
    def setUp(self):
        super().setUp()
        self.member.email = "arun@member.test"
        self.member.save(update_fields=["email"])
        self.inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)

    def _member_client(self):
        from portal.views import app_link

        c = APIClient()
        token = app_link(self.member).split("t=")[1]
        r = c.post("/api/m/login/", {"t": token}, format="json")
        self.assertEqual(r.status_code, 200)
        return c

    def test_renewal_gated_on_razorpay_and_auto_activates_on_webhook(self):
        c = self._member_client()
        me = c.get("/api/m/me/").data
        self.assertFalse(me["online_pay"])
        self.assertEqual(me["plans"], [])
        self.assertEqual(c.post("/api/m/renew/", {"plan": self.plan.id}, format="json").status_code, 400)

        self.gym.razorpay_key_id = "rzp_test_123"
        self.gym.razorpay_key_secret = seal("secret_123")
        self.gym.razorpay_webhook_secret = seal("wh_123")
        self.gym.save()

        me = c.get("/api/m/me/").data
        self.assertTrue(me["online_pay"])
        self.assertEqual(len(me["plans"]), 1)
        self.assertIn("bill_token", me["invoices"][0])

        def fake_urlopen(*_a, **_kw):
            m = mock.MagicMock()
            m.__enter__.return_value = io.BytesIO(json.dumps({"short_url": "https://rzp.io/i/test123"}).encode())
            return m

        with mock.patch("portal.views.urllib.request.urlopen", side_effect=fake_urlopen):
            r1 = c.post("/api/m/renew/", {"plan": self.plan.id}, format="json")
            r2 = c.post("/api/m/renew/", {"plan": self.plan.id}, format="json")
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r1.data["url"], "https://rzp.io/i/test123")
        # Tapping renew twice on the same day reuses the unpaid invoice cleanly
        self.assertEqual(r1.data["invoice"], r2.data["invoice"])
        renew_inv = Invoice.objects.get(pk=r1.data["invoice"])
        self.assertEqual(Membership.objects.filter(member=self.member).count(), 1)

        body = {
            "event": "payment_link.paid",
            "payload": {
                "payment": {"entity": {"id": "pay_renew_1", "amount": renew_inv.total}},
                "payment_link": {"entity": {"notes": {"invoice_id": str(renew_inv.id)}}},
            },
        }
        raw = json.dumps(body).encode()
        sig = hmac.new(b"wh_123", raw, hashlib.sha256).hexdigest()
        wh = APIClient().post(
            f"/api/webhooks/razorpay/{self.gym.id}/", raw,
            content_type="application/json", HTTP_X_RAZORPAY_SIGNATURE=sig,
        )
        self.assertEqual(wh.content, b"ok")
        self.assertEqual(Membership.objects.filter(member=self.member).count(), 2)
        self.assertEqual(Membership.objects.filter(invoice=renew_inv).count(), 1)

    def test_pdf_download_across_member_public_and_staff(self):
        c = self._member_client()
        r = c.get(f"/api/m/invoices/{self.inv.id}/pdf/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r["Content-Type"], "application/pdf")
        self.assertTrue(r.content.startswith(b"%PDF-1.4"))

        token = c.get("/api/m/me/").data["invoices"][0]["bill_token"]
        pub = APIClient().get(f"/api/public/bills/{token}/pdf/")
        self.assertEqual(pub.status_code, 200)
        self.assertTrue(pub.content.startswith(b"%PDF-1.4"))

        sc = APIClient()
        sc.force_authenticate(self.rec)
        staff_pdf = sc.get(f"/api/invoices/{self.inv.id}/pdf/")
        self.assertEqual(staff_pdf.status_code, 200)
        self.assertTrue(staff_pdf.content.startswith(b"%PDF-1.4"))

    def test_attendance_streak_and_history_in_member_portal(self):
        today = date.today()
        # 3-day active streak ending yesterday (checks today grace), plus a 4-day earlier best streak
        for offset in (1, 2, 3, 10, 11, 12, 13):
            Attendance.objects.create(gym=self.gym, member=self.member, branch=self.branch,
                                      date=today - timedelta(days=offset), allowed=True)
        # Blocked entry should not extend streak
        Attendance.objects.create(gym=self.gym, member=self.member, branch=self.branch,
                                  date=today, allowed=False, flags=["expired"])

        c = self._member_client()
        att = c.get("/api/m/me/").data["attendance"]
        self.assertEqual(att["current_streak"], 3)
        self.assertEqual(att["best_streak"], 4)
        self.assertEqual(att["total_visits"], 7)
        self.assertFalse(att["checked_in_today"])
        self.assertEqual(len(att["calendar"]), 35)
        self.assertEqual(len(att["recent"]), 8)


class CheckInAndBranchRulesTests(Base):
    def setUp(self):
        super().setUp()
        self.west = Branch.objects.create(gym=self.gym, name="West", code="WS")

    def test_checkin_tones_green_amber_red_and_home_branch_lock(self):
        c = APIClient()
        c.force_authenticate(self.owner)

        # Unpaid dues -> amber
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        r = c.post("/api/checkin/", {"member_id": self.member.id}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["feedback_tone"], "amber")

        # Paid and >5 days left -> green
        Attendance.objects.filter(member=self.member).delete()
        inv = self.member.invoices.first()
        services.collect_payment(self.owner, inv, [{"amount": inv.balance, "mode": "cash"}])
        r = c.post("/api/checkin/", {"member_id": self.member.id}, format="json")
        self.assertEqual(r.data["feedback_tone"], "green")

        # Expiring within 5 days (even without dues) -> amber
        Attendance.objects.filter(member=self.member).delete()
        ms = self.member.current_membership()
        ms.end_date = date.today() + timedelta(days=3)
        ms.save(update_fields=["end_date"])
        r = c.post("/api/checkin/", {"member_id": self.member.id}, format="json")
        self.assertEqual(r.data["feedback_tone"], "amber")
        self.assertEqual(r.data["days_left"], 3)

        # Home branch only plan scanned at West branch -> red + blocked
        self.plan.all_branches = False
        self.plan.save(update_fields=["all_branches"])
        Attendance.objects.filter(member=self.member).delete()
        r = c.post(
            "/api/checkin/", {"member_id": self.member.id}, format="json",
            HTTP_X_BRANCH_ID=str(self.west.id),
        )
        self.assertFalse(r.data["allowed"])
        self.assertIn("wrong_branch", r.data["flags"])
        self.assertEqual(r.data["feedback_tone"], "red")

        # Roaming enabled on plan -> allowed at West branch
        self.plan.all_branches = True
        self.plan.save(update_fields=["all_branches"])
        Attendance.objects.filter(member=self.member).delete()
        r = c.post(
            "/api/checkin/", {"member_id": self.member.id}, format="json",
            HTTP_X_BRANCH_ID=str(self.west.id),
        )
        self.assertTrue(r.data["allowed"])
        self.assertEqual(r.data["feedback_tone"], "amber")  # still expiring in 3d

    def test_recheckin_same_day_succeeds_after_buying_or_renewing_plan(self):
        c = APIClient()
        c.force_authenticate(self.owner)

        # Rejected initially with no membership
        r1 = c.post("/api/checkin/", {"member_id": self.member.id}, format="json")
        self.assertEqual(r1.status_code, 201)
        self.assertFalse(r1.data["allowed"])
        self.assertIn("no_plan", r1.data["flags"])

        # Same-day still no plan -> remains rejected with already=True
        r2 = c.post("/api/checkin/", {"member_id": self.member.id}, format="json")
        self.assertEqual(r2.status_code, 200)
        self.assertFalse(r2.data["allowed"])
        self.assertTrue(r2.data["already"])

        # Member buys membership (billed as due first -> amber, allowed=True; then pays -> green)
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        r3 = c.post("/api/checkin/", {"member_id": self.member.id}, format="json")
        self.assertEqual(r3.status_code, 201)
        self.assertTrue(r3.data["allowed"])
        self.assertEqual(r3.data["feedback_tone"], "amber")
        self.assertEqual(r3.data["flags"], ["dues"])
        self.assertEqual(Attendance.objects.filter(member=self.member, date=date.today()).count(), 1)

        services.collect_payment(self.owner, inv, [{"amount": inv.balance, "mode": "cash"}])
        r4 = c.post("/api/checkin/", {"member_id": self.member.id}, format="json")
        self.assertTrue(r4.data["allowed"])
        self.assertEqual(r4.data["feedback_tone"], "green")
        self.assertEqual(r4.data["flags"], [])

    def test_ngrok_hosts_and_csrf_origins_configured(self):
        from django.conf import settings

        for host in ("vintage-unrigged-abridge.ngrok-free.dev", "demo.ngrok-free.app", "test.ngrok.io"):
            r = APIClient().get("/api/auth/me/", HTTP_HOST=host)
            self.assertEqual(r.status_code, 200)
        self.assertIn("https://*.ngrok-free.dev", settings.CSRF_TRUSTED_ORIGINS)


class DropOffRadarAndBranchFilteringTests(Base):
    def setUp(self):
        super().setUp()
        self.west = Branch.objects.create(gym=self.gym, name="West", code="WS")

    def test_dropoff_radar_tiers_and_nudge_action(self):
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        Attendance.objects.create(gym=self.gym, member=self.member, date=date.today() - timedelta(days=15))
        c = APIClient()
        c.force_authenticate(self.owner)
        radar = c.get("/api/members/at-risk/").data
        self.assertEqual(len(radar), 1)
        self.assertEqual(radar[0]["days_absent"], 15)
        self.assertEqual(radar[0]["tier"], "14+")
        self.assertIn("wa.me", radar[0]["whatsapp"])
        self.assertIsNone(radar[0]["last_nudged_at"])

        nudge = c.post(f"/api/members/{self.member.id}/nudge/", {}, format="json")
        self.assertEqual(nudge.status_code, 200)
        self.assertTrue(MessageLog.objects.filter(member=self.member, template="absence").exists())
        radar2 = c.get("/api/members/at-risk/").data
        self.assertIsNotNone(radar2[0]["last_nudged_at"])

    def test_owner_branch_switcher_pnl_and_staff_branch_lock(self):
        m_west = Member.objects.create(gym=self.gym, branch=self.west, code="GYM-0002", name="WestMember", phone="919111111111")
        services.checkout(self.owner, self.member, self.plan, waive_admission=True, payments=[{"amount": 200000, "mode": "cash"}])
        services.checkout(self.owner, m_west, self.plan, waive_admission=True, payments=[{"amount": 450000, "mode": "upi"}])
        Expense.objects.create(gym=self.gym, branch=self.west, category="rent", amount=50000, created_by=self.owner)

        c = APIClient()
        c.force_authenticate(self.owner)
        rep_all = c.get("/api/reports/").data
        self.assertEqual(rep_all["collection_total"], 650000)
        self.assertEqual(len(rep_all["branch_comparison"]), 2)
        west_row = next(r for r in rep_all["branch_comparison"] if r["id"] == self.west.id)
        self.assertEqual((west_row["collections"], west_row["expenses"], west_row["profit"]), (450000, 50000, 400000))

        rep_west = c.get("/api/reports/", HTTP_X_BRANCH_ID=str(self.west.id)).data
        self.assertEqual((rep_west["collection_total"], rep_west["expenses_total"], rep_west["profit"]), (450000, 50000, 400000))
        self.assertEqual(c.get("/api/members/", HTTP_X_BRANCH_ID=str(self.west.id)).data["count"], 1)

        # Restrict receptionist to Main branch: cannot bypass with X-Branch-Id
        self.rec.branch = self.branch
        self.rec.restrict_to_branch = True
        self.rec.save(update_fields=["branch", "restrict_to_branch"])

        rc = APIClient()
        rc.force_authenticate(self.rec)
        listed = rc.get("/api/members/", HTTP_X_BRANCH_ID=str(self.west.id)).data
        self.assertEqual(listed["count"], 1)
        self.assertEqual(listed["results"][0]["id"], self.member.id)
        self.assertEqual(rc.get(f"/api/members/{m_west.id}/").status_code, 404)
        # But can still check in West roaming member cleanly
        ci = rc.post("/api/checkin/", {"member_id": m_west.id}, format="json")
        self.assertEqual(ci.status_code, 201)


class DataImportExportTests(Base):
    def setUp(self):
        super().setUp()
        self.west = Branch.objects.create(gym=self.gym, name="West", code="WS")

    def test_xlsx_template_dry_run_import_opening_balance_and_exports(self):
        c = APIClient()
        c.force_authenticate(self.owner)

        tpl = c.get("/api/members/import-template/?fmt=xlsx")
        self.assertEqual(tpl.status_code, 200)
        wb = load_workbook(io.BytesIO(tpl.content))
        self.assertIn("Members", wb.sheetnames)
        self.assertIn("Valid Plans & Guide", wb.sheetnames)

        # Build Excel upload with 2 members (one with 1500 opening balance)
        up_wb = Workbook()
        ws = up_wb.active
        ws.append(["name", "phone", "plan", "start_date", "end_date", "opening_balance", "branch"])
        today = date.today()
        ws.append(["Rohan", "9811122233", "3 Months", today.isoformat(), (today + timedelta(days=30)).isoformat(), "1500", "WS"])
        ws.append(["Meera", "9811144455", "3 Months", "", (today + timedelta(days=60)).isoformat(), "0", ""])
        buf = io.BytesIO()
        up_wb.save(buf)
        xlsx_bytes = buf.getvalue()

        dry = c.post(
            "/api/members/import/?dry_run=1",
            {"file": SimpleUploadedFile("members.xlsx", xlsx_bytes, content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            format="multipart",
        )
        self.assertEqual(dry.status_code, 200, dry.data)
        self.assertEqual(dry.data["valid_count"], 2)
        self.assertEqual(dry.data["opening_balance_total"], 150000)
        self.assertEqual(Member.objects.filter(gym=self.gym).count(), 1)  # dry run rolled back

        real = c.post(
            "/api/members/import/",
            {"file": SimpleUploadedFile("members.xlsx", xlsx_bytes, content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            format="multipart",
        )
        self.assertEqual(real.status_code, 200, real.data)
        self.assertEqual(real.data["imported"], 2)
        rohan = Member.objects.get(gym=self.gym, name="Rohan")
        self.assertEqual(rohan.branch_id, self.west.id)
        self.assertEqual(c.get("/api/dues/").data[0]["balance"], 150000)
        # Opening balance invoice stays non-GST so GSTR-1 isn't double-taxed
        gst_rows = c.get("/api/reports/gst/?fmt=json").data
        self.assertEqual(gst_rows[0]["rate"], 0.0)
        self.assertTrue(AuditLog.objects.filter(gym=self.gym, action="member.import").exists())

        # All-or-nothing rejection check
        bad_csv = b"name,phone,plan,start_date,end_date\nValid,9811199900,3 Months,2026-01-01,2026-03-01\nBad,9811199901,NoSuchPlan,2026-01-01,2026-03-01\n"
        bad = c.post("/api/members/import/", {"file": SimpleUploadedFile("bad.csv", bad_csv, content_type="text/csv")}, format="multipart")
        self.assertEqual(bad.status_code, 400)
        self.assertFalse(Member.objects.filter(gym=self.gym, name="Valid").exists())

        # Verify DataHub export endpoints
        for url in (
            "/api/members/export/?fmt=xlsx",
            "/api/exports/dues/?fmt=xlsx",
            "/api/exports/invoices/?fmt=csv",
            "/api/exports/expenses/?fmt=xlsx",
            "/api/reports/gst/?fmt=xlsx",
        ):
            r = c.get(url)
            self.assertEqual(r.status_code, 200, url)
