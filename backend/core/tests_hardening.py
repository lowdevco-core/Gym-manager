from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient


class RateLimits(TestCase):
    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()  # don't leak counts into other tests

    def test_login_is_limited_per_ip(self):
        c = APIClient()
        codes = [c.post("/api/auth/login/", {"username": "x", "password": "y"}, format="json").status_code for _ in range(11)]
        self.assertNotIn(429, codes[:10])
        self.assertEqual(codes[10], 429)
        other_ip = c.post("/api/auth/login/", {"username": "x", "password": "y"}, format="json", REMOTE_ADDR="10.0.0.9")
        self.assertNotEqual(other_ip.status_code, 429)

    def test_member_link_login_is_limited(self):
        c = APIClient()
        codes = [c.post("/api/m/login/", {"t": "bad"}, format="json").status_code for _ in range(11)]
        self.assertEqual(codes[-1], 429)


@override_settings(SECURE_SSL_REDIRECT=True)
class Https(TestCase):
    def test_redirects_to_https_except_biometric_machines(self):
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 301)
        self.assertEqual(self.client.get("/iclock/cdata?SN=nope").status_code, 403)  # reached the view over HTTP
        self.assertNotEqual(self.client.get("/api/auth/me/", secure=True).status_code, 301)
