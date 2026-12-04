from datetime import date, timedelta
from io import StringIO
from unittest import mock

from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from billing import services
from billing.models import DueFollowUp, Invoice
from billing.tests import Base
from core import push
from core.models import Gym, MessageLog, PushSubscription, User
from crm.models import Lead
from members.models import Attendance, BiometricDevice, Member

SIGNUP = {"gym_name": "Iron Paradise Gym", "owner_name": "Ravi Kumar", "phone": "98400 12345",
          "email": "ravi@ironparadise.test", "password": "Str0ng-Pass-2026"}


class SignupAndLogin(Base):
    def test_signup_creates_business_and_signs_in(self):
        c = APIClient()
        r = c.post("/api/auth/signup/", SIGNUP, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        gym = Gym.objects.get(name="Iron Paradise Gym")
        self.assertEqual(gym.code, "IRONPARA")
        self.assertFalse(gym.setup_done)
        self.assertEqual(gym.branches.count(), 1)
        self.assertEqual((r.data["user"]["username"], r.data["user"]["role"]), ("owner", "owner"))
        self.assertEqual(c.get("/api/auth/me/").data["user"]["gym"]["code"], "IRONPARA")  # session is live
        APIClient().post("/api/auth/signup/", SIGNUP, format="json")  # same name again
        self.assertEqual(Gym.objects.latest("id").code, "IRONPAR2")

    def test_signup_validates(self):
        r = APIClient().post("/api/auth/signup/", {**SIGNUP, "phone": "12", "password": "password"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("phone", r.data)
        self.assertIn("password", r.data)
        self.assertFalse(Gym.objects.filter(name="Iron Paradise Gym").exists())

    def test_two_gyms_can_both_have_reception(self):
        owner_b = APIClient()
        owner_b.post("/api/auth/signup/", SIGNUP, format="json")
        self.assertEqual(owner_b.post("/api/staff/", {"username": "Reception", "password": "Desk-Pass-2026"}, format="json").status_code, 400)
        r = owner_b.post("/api/staff/", {"username": "Reception", "email": "rec@ironparadise.test", "password": "Desk-Pass-2026", "role": "reception"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["username"], "reception")
        self.assertEqual(r.data["email"], "rec@ironparadise.test")
        self.gym.refresh_from_db()
        mine = APIClient()
        mine.force_authenticate(self.owner)
        self.assertEqual(mine.post("/api/staff/", {"username": "reception", "email": "rec@mygym.test", "password": "Desk-Pass-2026"}, format="json").status_code, 201)
        # Login by username + gym_code (URL uid), by email + gym_code, and by email without gym_code
        login = APIClient().post("/api/auth/login/", {"gym_code": "ironpara", "username": "reception", "password": "Desk-Pass-2026"}, format="json")
        self.assertEqual(login.data["user"]["gym"]["name"], "Iron Paradise Gym")
        login_email = APIClient().post("/api/auth/login/", {"identifier": "rec@ironparadise.test", "password": "Desk-Pass-2026"}, format="json")
        self.assertEqual(login_email.status_code, 200)
        self.assertEqual(login_email.data["user"]["gym"]["uid"], "ironpara")
        login_uid_email = APIClient().post("/api/auth/login/", {"gym_code": "ironpara", "identifier": "rec@ironparadise.test", "password": "Desk-Pass-2026"}, format="json")
        self.assertEqual(login_uid_email.status_code, 200)
        wrong_gym = APIClient().post("/api/auth/login/", {"gym_code": "NOPE", "username": "reception", "password": "Desk-Pass-2026"}, format="json")
        self.assertEqual(wrong_gym.status_code, 400)
        self.assertEqual(APIClient().get("/api/auth/gym/ironpara/").data["name"], "Iron Paradise Gym")
        self.assertEqual(APIClient().get("/api/auth/gym/nope/").status_code, 404)

    def test_owner_cannot_lock_themselves_out(self):
        c = APIClient()
        c.force_authenticate(self.owner)
        self.assertEqual(c.patch(f"/api/staff/{self.owner.id}/", {"is_active": False}, format="json").status_code, 400)
        self.assertEqual(c.patch(f"/api/staff/{self.owner.id}/", {"role": "reception"}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/staff/", {"username": "x y", "email": "xy@gym.test", "password": "Desk-Pass-2026"}, format="json").status_code, 400)


class Biometric(Base):
    def setUp(self):
        super().setUp()
        self.dev = BiometricDevice.objects.create(gym=self.gym, serial="CQZ7232560012")
        self.member.refresh_from_db()

    def test_member_gets_biometric_id_from_code(self):
        self.assertEqual(self.member.biometric_id, "1")

    def test_handshake_and_unknown_device(self):
        c = APIClient()
        r = c.get("/iclock/cdata?SN=CQZ7232560012&options=all")
        self.assertEqual(r.status_code, 200)
        self.assertIn(b"GET OPTION FROM: CQZ7232560012", r.content)
        self.dev.refresh_from_db()
        self.assertIsNotNone(self.dev.last_seen)
        self.assertEqual(c.get("/iclock/cdata?SN=STRANGER&options=all").status_code, 403)
        self.assertEqual(c.get("/iclock/getrequest?SN=CQZ7232560012").content, b"OK")

    def test_punches_become_check_ins(self):
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        today = date.today()
        body = (f"1\t{today} 06:01:10\t0\t1\t0\t0\n1\t{today} 06:05:00\t0\t1\t0\t0\n"
                f"999\t{today} 07:00:00\t0\t1\t0\t0\ngarbage line\n")
        r = APIClient().post("/iclock/cdata?SN=CQZ7232560012&table=ATTLOG&Stamp=1", body, content_type="text/plain")
        self.assertEqual(r.content, b"OK: 3")
        self.assertEqual(Attendance.objects.filter(member=self.member, date=today).count(), 1)  # same day once
        punched = timezone.localtime(Attendance.objects.get(member=self.member).checked_in_at)
        self.assertEqual((punched.hour, punched.minute), (6, 1))  # the punch time, not upload time
        self.assertEqual(Attendance.objects.count(), 1)  # unknown PIN 999 ignored
        self.dev.refresh_from_db()
        self.assertEqual(self.dev.punches, 3)

    def test_device_api_owner_only_and_biometric_id_unique(self):
        c = APIClient()
        c.force_authenticate(self.owner)
        self.assertEqual(c.post("/api/devices/", {"serial": "cqz7232560012"}, format="json").status_code, 400)  # duplicate
        self.assertEqual(c.get("/api/devices/setup/").data["server"], "testserver")
        other = Member.objects.create(gym=self.gym, branch=self.branch, code="GYM-0002", name="B", phone="919000000002")
        self.assertEqual(c.patch(f"/api/members/{other.id}/", {"biometric_id": "1"}, format="json").status_code, 400)
        c.force_authenticate(self.rec)
        self.assertEqual(c.get("/api/devices/").status_code, 403)


class Logic(Base):
    def test_converting_a_returning_member_reuses_them(self):
        lead = Lead.objects.create(gym=self.gym, name="Arun again", phone=self.member.phone)
        c = APIClient()
        c.force_authenticate(self.rec)
        self.assertEqual(c.post(f"/api/leads/{lead.id}/convert/").data["member"], self.member.id)
        self.assertEqual(Member.objects.filter(phone=self.member.phone).count(), 1)

    def test_dues_reminders_day_3_and_promise_respected(self):
        self.member.email = "arun@member.test"
        self.member.save()
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        Invoice.objects.filter(pk=inv.pk).update(date=date.today() - timedelta(days=3))
        call_command("run_daily", stdout=StringIO())
        call_command("run_daily", stdout=StringIO())
        self.assertEqual(MessageLog.objects.filter(template="dues").count(), 1)
        MessageLog.objects.filter(template="dues").delete()
        DueFollowUp.objects.create(invoice=inv, promise_date=date.today() + timedelta(days=2), created_by=self.rec)
        call_command("run_daily", stdout=StringIO())
        self.assertFalse(MessageLog.objects.filter(template="dues").exists())


class Roles(Base):
    def setUp(self):
        super().setUp()
        self.trainer = User.objects.create_user("g.trainer", password="x", gym=self.gym, branch=self.branch, role="trainer")
        self.t = APIClient()
        self.t.force_authenticate(self.trainer)

    def test_trainer_kept_out_of_money_and_admin(self):
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        for url in ["/api/dashboard/", "/api/dues/", f"/api/invoices/{inv.id}/", "/api/leads/", "/api/messages/",
                    "/api/cash-closing/", "/api/plans/", "/api/coupons/", "/api/reports/", "/api/staff/", "/api/gym/"]:
            self.assertEqual(self.t.get(url).status_code, 403, url)
        self.assertEqual(self.t.post(f"/api/members/{self.member.id}/checkout/", {"plan": self.plan.id}, format="json").status_code, 403)
        self.assertEqual(self.t.post("/api/members/", {"name": "X", "phone": "9000000009"}, format="json").status_code, 403)

    def test_trainer_can_do_floor_work(self):
        self.assertEqual(self.t.get("/api/members/").status_code, 200)
        self.assertEqual(self.t.get(f"/api/members/{self.member.id}/").status_code, 200)
        self.assertEqual(self.t.patch(f"/api/members/{self.member.id}/", {"workout_plan": "Legs Mon"}, format="json").status_code, 200)
        self.assertEqual(self.t.patch(f"/api/members/{self.member.id}/", {"phone": "9111111111"}, format="json").status_code, 403)
        self.assertEqual(self.t.post("/api/checkin/", {"code": "GYM-0001"}, format="json").status_code, 201)
        self.assertEqual(self.t.get("/api/attendance/today/").status_code, 200)
        self.assertEqual(self.t.get("/api/nav-counts/").data, {})

    def test_reception_gets_no_gym_secrets_or_settings(self):
        c = APIClient()
        c.force_authenticate(self.rec)
        self.assertEqual(c.get("/api/gym/").status_code, 403)
        from core.views import me_payload
        gym = me_payload(self.rec)["gym"]
        for secret in ("lead_token", "razorpay_key_id", "smtp_user", "smtp_host", "review_link"):
            self.assertNotIn(secret, gym)
        self.assertIn("lead_token", me_payload(self.owner)["gym"])

    def test_names_not_usernames_and_freezes_listed(self):
        self.rec.first_name, self.rec.last_name = "Priya", "K"
        self.rec.save()
        inv, ms = services.checkout(self.rec, self.member, self.plan, waive_admission=True, payments=[{"amount": 100, "mode": "cash"}])
        c = APIClient()
        c.force_authenticate(self.owner)
        self.assertEqual(c.get(f"/api/invoices/{inv.id}/").data["payments"][0]["received_by"], "Priya K")
        self.assertEqual(c.get("/api/reports/").data["collection_by_staff"][0]["staff"], "Priya K")
        services.freeze_membership(self.owner, ms, date.today(), date.today() + timedelta(days=6), "Travel")
        f = c.get(f"/api/members/{self.member.id}/").data["memberships"][0]["freezes"][0]
        self.assertEqual((f["days"], f["reason"]), (7, "Travel"))


class PasswordReset(Base):
    def test_reset_loop(self):
        from django.core import mail
        self.owner.email = "owner@gym.test"
        self.owner.username = User.login_key(self.gym.code, "owner")  # fixtures predate Gym IDs
        self.owner.save()
        c = APIClient()
        with self.captureOnCommitCallbacks(execute=True):
            r = c.post("/api/auth/forgot/", {"gym_code": self.gym.code, "username": "owner"}, format="json")
        unknown = c.post("/api/auth/forgot/", {"gym_code": self.gym.code, "username": "nobody"}, format="json")
        self.assertEqual(r.data, unknown.data)  # same reply: can't probe which usernames exist
        self.assertEqual(len(mail.outbox), 1)
        link = mail.outbox[0].body.split("here (valid for 3 days): ")[1].split()[0]
        self.assertNotIn("/reset?", MessageLog.objects.get(template="password_reset").body)  # staff can't read the link
        q = dict(p.split("=", 1) for p in link.split("?", 1)[1].split("&"))
        self.assertEqual(c.post("/api/auth/reset/", {**q, "password": "123"}, format="json").status_code, 400)  # weak
        ok = c.post("/api/auth/reset/", {**q, "password": "Brand-New-Pass-9"}, format="json")
        self.assertEqual(ok.data, {"gym_code": self.gym.code, "uid": self.gym.code.lower(), "username": "owner", "email": "owner@gym.test"})
        self.assertEqual(c.post("/api/auth/reset/", {**q, "password": "Another-Pass-99"}, format="json").status_code, 400)  # one use
        self.owner.refresh_from_db()
        self.assertTrue(self.owner.check_password("Brand-New-Pass-9"))


@override_settings(VAPID_PRIVATE_KEY=push.new_vapid_key())
class BiometricDoorAlert(Base):
    def test_expired_member_punch_alerts_desk_once(self):
        BiometricDevice.objects.create(gym=self.gym, serial="SN1", name="Front door")
        self.member.refresh_from_db()
        PushSubscription.objects.create(user=self.rec, endpoint="https://fcm.googleapis.com/x",
                                        p256dh="BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
                                        auth="BTBZMqHH6r4Tts7J_aSIgg")
        today, old = date.today(), date.today() - timedelta(days=5)
        body = f"1\t{old} 06:00:00\t0\t1\n1\t{today} 06:01:10\t0\t1\n1\t{today} 06:05:00\t0\t1\n"  # no plan = refused
        with mock.patch("core.push.send") as send, self.captureOnCommitCallbacks(execute=True):
            APIClient().post("/iclock/cdata?SN=SN1&table=ATTLOG", body, content_type="text/plain")
        self.assertEqual(send.call_count, 1)  # today's first punch only; not the backlog, not the repeat
        self.assertIn("Arun", send.call_args[0][1])
        self.assertIn("No plan", send.call_args[0][2])
