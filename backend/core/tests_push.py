from unittest import mock

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from billing.tests import Base
from core import push
from core.models import PushSubscription
from core.services import send_email
from portal.views import app_link

# RFC 8291 section 5 test vector
UA_PUBLIC = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
AUTH = "BTBZMqHH6r4Tts7J_aSIgg"
SUB = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": {"p256dh": UA_PUBLIC, "auth": AUTH}}
KEY = push.new_vapid_key()


class Crypto(TestCase):
    def test_rfc8291_vector(self):
        out = push.encrypt(UA_PUBLIC, AUTH, b"When I grow up, I want to be a watermelon",
                           as_key=push.private_from_b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
                           salt=push.b64d("DGv6ra1nlYgDCS1FRnbzlw"))
        self.assertEqual(push.b64e(out),
                         "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml"
                         "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT"
                         "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")

    @override_settings(VAPID_PRIVATE_KEY=KEY)
    def test_vapid_jwt_signature_verifies(self):
        h = push._vapid_header("https://fcm.googleapis.com/fcm/send/abc")
        jwt, k = h.removeprefix("vapid t=").split(", k=")
        head, claims, sig = jwt.split(".")
        self.assertEqual(k, push.public_key())
        raw = push.b64d(sig)
        pub = ec.EllipticCurvePublicKey.from_encoded_point(push.P256, push.b64d(k))
        pub.verify(encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")),
                   f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256()))  # raises if wrong
        self.assertIn(b'"aud":"https://fcm.googleapis.com"', push.b64d(claims))

    def test_only_real_push_services(self):
        for bad in ("http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/x",
                    "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x"):
            self.assertEqual(push.save_subscription({**SUB, "endpoint": bad}), "Unsupported push service.", bad)
        self.assertEqual(push.save_subscription({**SUB, "keys": {"p256dh": "x", "auth": AUTH}}), "Bad subscription keys.")
        for ok in ("https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/x", SUB["endpoint"]):
            self.assertIsNone(push.save_subscription({**SUB, "endpoint": ok}))


@override_settings(VAPID_PRIVATE_KEY=KEY)
class Flow(Base):
    def test_member_subscribes_and_gets_reminders(self):
        c = APIClient()
        c.post("/api/m/login/", {"t": app_link(self.member).split("t=")[1]}, format="json")
        self.assertEqual(c.post("/api/m/push/", SUB, format="json").status_code, 200)
        self.assertEqual(PushSubscription.objects.get().member, self.member)
        with mock.patch("urllib.request.urlopen") as urlopen, self.captureOnCommitCallbacks(execute=True):
            send_email(self.gym, "", "expiry_today", self.member, name="Arun", plan="3 Months")
            send_email(self.gym, "", "app_link", self.member, name="Arun", link="secret")  # sign-in links never pushed
        self.assertEqual(urlopen.call_count, 1)
        req = urlopen.call_args[0][0]
        self.assertEqual(req.full_url, SUB["endpoint"])
        self.assertTrue(req.headers["Authorization"].startswith("vapid t="))

    def test_staff_subscribe_unsubscribe_and_dead_subscription_removed(self):
        c = APIClient()
        c.force_authenticate(self.owner)
        self.assertEqual(c.post("/api/push/subscribe/", SUB, format="json").status_code, 200)
        sub = PushSubscription.objects.get(user=self.owner)
        import urllib.error
        with mock.patch("urllib.request.urlopen", side_effect=urllib.error.HTTPError("", 410, "Gone", {}, None)):
            self.assertFalse(push.send(sub, "t", "b"))
        self.assertFalse(PushSubscription.objects.exists())
        c.post("/api/push/subscribe/", SUB, format="json")
        self.assertEqual(c.delete("/api/push/subscribe/", {"endpoint": SUB["endpoint"]}, format="json").status_code, 204)
        self.assertFalse(PushSubscription.objects.exists())
        self.assertEqual(APIClient().get("/api/push/key/").json()["key"], push.public_key())
