from unittest import mock

from django.core import mail
from django.core.exceptions import PermissionDenied
from rest_framework.test import APIClient

from billing import services
from billing.tests import Base
from core.crypto import seal, unseal
from core.models import MessageLog
from core.services import mail_route


class Email(Base):
    def setUp(self):
        super().setUp()
        self.member.email = "arun@member.test"
        self.member.save()
        self.gym.email = "desk@gym.test"
        self.gym.save()

    def checkout(self, **kw):
        with self.captureOnCommitCallbacks(execute=True):
            return services.checkout(self.owner, self.member, self.plan, waive_admission=True, **kw)

    def test_receipt_with_invoice_from_platform_on_gyms_behalf(self):
        inv, _ = self.checkout(payments=[{"amount": 100000, "mode": "cash"}, {"amount": 50000, "mode": "upi"}])
        self.assertEqual([m.subject for m in mail.outbox], ["Welcome to G!", f"Payment received - {inv.number}"])
        receipt = mail.outbox[1]
        self.assertEqual(receipt.from_email, "G <noreply@localhost>")
        self.assertEqual(receipt.reply_to, ["desk@gym.test"])
        self.assertIn("Rs 1,500.00 (Cash + UPI)", receipt.body)
        html = receipt.alternatives[0][0]
        self.assertIn(inv.number, html)
        self.assertIn("3,000.00", html)  # balance
        self.assertEqual(set(MessageLog.objects.values_list("status", flat=True)), {"sent"})

    def test_no_address_is_logged_not_sent(self):
        self.member.email = ""
        self.member.save()
        self.checkout()
        self.assertEqual(mail.outbox, [])
        self.assertEqual(MessageLog.objects.get().status, "skipped")

    def test_failed_bill_sends_nothing(self):
        with self.captureOnCommitCallbacks(execute=True):
            with self.assertRaises(PermissionDenied):
                services.checkout(self.rec, self.member, self.plan, discount=400000)
        self.assertEqual(mail.outbox, [])

    def test_smtp_failure_is_recorded_and_bill_still_saved(self):
        with mock.patch("django.core.mail.EmailMultiAlternatives.send", side_effect=OSError("Connection refused")):
            inv, _ = self.checkout()
        self.assertTrue(inv.pk)
        m = MessageLog.objects.get()
        self.assertEqual((m.status, m.error), ("failed", "Connection refused"))

    def test_gym_own_mailbox_route(self):
        self.gym.smtp_host, self.gym.smtp_port, self.gym.smtp_security = "smtp.zoho.in", 465, "ssl"
        self.gym.smtp_user, self.gym.smtp_password = "hello@gym.test", seal("app-pass")
        conn, sender, reply_to = mail_route(self.gym)
        self.assertEqual(sender, "G <hello@gym.test>")
        self.assertEqual(reply_to, [])
        self.assertEqual((conn.host, conn.port, conn.use_ssl, conn.use_tls, conn.password), ("smtp.zoho.in", 465, True, False, "app-pass"))

    def test_settings_api(self):
        c = APIClient()
        c.force_authenticate(self.owner)
        r = c.patch("/api/gym/", {"smtp_host": "smtp.gmail.com", "smtp_port": 587, "smtp_user": "g@gmail.com",
                                  "smtp_password": "abcd efgh"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertNotIn("smtp_password", r.data)
        self.assertTrue(r.data["smtp_password_set"])
        self.gym.refresh_from_db()
        self.assertEqual(unseal(self.gym.smtp_password), "abcd efgh")
        self.assertEqual(c.patch("/api/gym/", {"smtp_port": 6379}, format="json").status_code, 400)  # not a mail port
        self.assertEqual(c.patch("/api/gym/", {"smtp_host": "http://x"}, format="json").status_code, 400)

    def test_test_email_endpoint(self):
        c = APIClient()
        c.force_authenticate(self.owner)
        r = c.post("/api/gym/test-email/", {"to": "me@owner.test"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["me@owner.test"])
        c.force_authenticate(self.rec)
        self.assertEqual(c.post("/api/gym/test-email/", {"to": "x@y.test"}, format="json").status_code, 403)

    def test_app_link_not_stored_in_log(self):
        c = APIClient()
        c.force_authenticate(self.rec)
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(c.post(f"/api/members/{self.member.id}/send-app-link/").status_code, 200)
        self.assertIn("/m/login?t=", mail.outbox[0].body)  # member gets the real link
        logged = MessageLog.objects.get(template="app_link").body
        self.assertNotIn("/m/login?t=", logged)
        self.assertIn("[private link]", logged)


class WhatsAppClickToSend(Base):
    def setUp(self):
        super().setUp()
        self.gym.whatsapp_click_to_send = True
        self.gym.save()
        self.rec.refresh_from_db()

    def test_receipt_queued_with_public_bill_link(self):
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True,
                                   payments=[{"amount": 100000, "mode": "cash"}])
        wa = MessageLog.objects.filter(channel="whatsapp").order_by("id")
        self.assertEqual([m.template for m in wa], ["welcome", "receipt"])
        receipt = wa.last()
        self.assertEqual((receipt.to, receipt.status), ("919876543210", "to_send"))
        link = receipt.body.split("View or download your bill: ")[1].split()[0]
        r = APIClient().get("/api/public/bills/" + link.rsplit("/", 1)[1] + "/")  # no login needed
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.data["number"], r.data["balance"]), (inv.number, 350000))
        self.assertNotIn("whatsapp", r.data)
        self.assertEqual(APIClient().get("/api/public/bills/forged/").status_code, 404)

    def test_queue_list_and_done(self):
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        c = APIClient()
        c.force_authenticate(self.rec)
        rows = c.get("/api/messages/?channel=whatsapp&status=to_send").data["results"]
        self.assertTrue(rows[0]["whatsapp"].startswith("https://wa.me/919876543210?text="))
        self.assertEqual(c.post(f"/api/messages/{rows[0]['id']}/done/").data["status"], "sent")
        self.assertEqual(c.post(f"/api/messages/{rows[0]['id']}/done/").status_code, 400)

    def test_app_link_never_queued_and_off_by_default(self):
        c = APIClient()
        c.force_authenticate(self.rec)
        self.member.email = "a@member.test"
        self.member.save()
        c.post(f"/api/members/{self.member.id}/send-app-link/")
        self.assertFalse(MessageLog.objects.filter(channel="whatsapp").exists())
        self.gym.whatsapp_click_to_send = False
        self.gym.save()
        services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        self.assertFalse(MessageLog.objects.filter(channel="whatsapp").exists())

    def test_invoice_and_dues_carry_whatsapp_links(self):
        inv, _ = services.checkout(self.owner, self.member, self.plan, waive_admission=True)
        c = APIClient()
        c.force_authenticate(self.rec)
        self.assertTrue(c.get(f"/api/invoices/{inv.id}/").data["whatsapp"].startswith("https://wa.me/919876543210?text=Hi+Arun"))
        self.assertIn("pending+on+invoice", c.get("/api/dues/").data[0]["whatsapp"])
