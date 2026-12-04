"""Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) with `cryptography` only: no pywebpush/aiohttp to install.
Blank VAPID_PRIVATE_KEY = stub mode (nothing sent), like the other integrations."""
import base64
import json
import logging
import os
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings
from django.db import transaction

from .models import PushSubscription

log = logging.getLogger(__name__)
P256 = ec.SECP256R1()


def b64d(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def b64e(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def raw_public(key):
    return key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def private_from_b64(s):
    return ec.derive_private_key(int.from_bytes(b64d(s), "big"), P256)


def new_vapid_key():
    return b64e(ec.generate_private_key(P256).private_numbers().private_value.to_bytes(32, "big"))


def public_key():
    return b64e(raw_public(private_from_b64(settings.VAPID_PRIVATE_KEY))) if settings.VAPID_PRIVATE_KEY else ""


def _hkdf(salt, info, length, ikm):
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(ikm)


def encrypt(p256dh, auth, plaintext, as_key=None, salt=None):
    """as_key/salt are only passed by the RFC test vector; real sends use fresh ones."""
    ua_public = b64d(p256dh)
    as_key = as_key or ec.generate_private_key(P256)
    salt = salt or os.urandom(16)
    as_public = raw_public(as_key)
    shared = as_key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(P256, ua_public))
    ikm = _hkdf(b64d(auth), b"WebPush: info\0" + ua_public + as_public, 32, shared)
    cek = _hkdf(salt, b"Content-Encoding: aes128gcm\0", 16, ikm)
    nonce = _hkdf(salt, b"Content-Encoding: nonce\0", 12, ikm)
    body = AESGCM(cek).encrypt(nonce, plaintext + b"\x02", None)  # \x02 = last (only) record
    return salt + (4096).to_bytes(4, "big") + bytes([len(as_public)]) + as_public + body


def _vapid_header(endpoint):
    key = private_from_b64(settings.VAPID_PRIVATE_KEY)
    u = urlsplit(endpoint)
    seg = lambda d: b64e(json.dumps(d, separators=(",", ":")).encode())  # noqa: E731
    signing_input = f'{seg({"typ": "JWT", "alg": "ES256"})}.{seg({"aud": f"{u.scheme}://{u.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": settings.VAPID_SUBJECT})}'
    r, s = decode_dss_signature(key.sign(signing_input.encode(), ec.ECDSA(hashes.SHA256())))
    jwt = f"{signing_input}.{b64e(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}"
    return f"vapid t={jwt}, k={b64e(raw_public(key))}"


def send(sub, title, body, url="/"):
    """Returns True if the push service accepted it. Expired subscriptions (404/410) are deleted."""
    payload = json.dumps({"title": title, "body": body[:300], "url": url}).encode()
    req = urllib.request.Request(sub.endpoint, data=encrypt(sub.p256dh, sub.auth, payload), method="POST", headers={
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": "86400",
        "Authorization": _vapid_header(sub.endpoint),
    })
    try:
        with urllib.request.urlopen(req, timeout=10):
            return True
    except urllib.error.HTTPError as e:
        if e.code in (404, 410):
            sub.delete()
        else:
            log.warning("Push to %s failed: %s", sub.endpoint[:60], e)
    except Exception as e:  # push service down: never break billing or the daily job
        log.warning("Push to %s failed: %s", sub.endpoint[:60], e)
    return False


def notify(subs, title, body, url="/"):
    """Sends after the current transaction commits (so a rolled-back bill pushes nothing).
    shortcut: sends inside the request/daily job; move to a worker if a gym has thousands of subscribed members."""
    if not settings.VAPID_PRIVATE_KEY:
        return
    subs = list(subs)
    if subs:
        transaction.on_commit(lambda: [send(s, title, body, url) for s in subs])


def notify_member(member, title, body):
    notify(PushSubscription.objects.filter(member=member), title, body, "/m")


def notify_staff(gym, title, body):
    notify(PushSubscription.objects.filter(user__gym=gym, user__is_active=True), title, body, "/")


# The server POSTs to whatever endpoint a browser hands us, so only real push services are allowed (no SSRF).
PUSH_HOSTS = ("fcm.googleapis.com", ".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com")


def save_subscription(data, **owner):
    """Upsert from the browser's PushSubscription.toJSON(). Returns an error string or None."""
    endpoint = str(data.get("endpoint") or "")
    keys = data.get("keys") or {}
    host = urlsplit(endpoint).hostname or ""
    if not endpoint.startswith("https://") or not any(host == h or (h[0] == "." and host.endswith(h)) for h in PUSH_HOSTS):
        return "Unsupported push service."
    try:
        if len(b64d(str(keys.get("p256dh", "")))) != 65 or len(b64d(str(keys.get("auth", "")))) != 16:
            return "Bad subscription keys."
    except ValueError:
        return "Bad subscription keys."
    PushSubscription.objects.update_or_create(
        endpoint=endpoint[:1000],
        defaults={"p256dh": keys["p256dh"], "auth": keys["auth"], "user": None, "member": None, **owner},
    )
    return None
