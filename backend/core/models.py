import re
import secrets
from urllib.parse import urlencode

from django.contrib.auth.models import AbstractUser
from django.db import models


def new_token():
    return secrets.token_urlsafe(16)


RESERVED_GYM_CODES = {
    "LOGIN", "SIGNUP", "SETUP", "FORGOT", "RESET", "ADMIN", "API", "BILL", "STATIC", "MEDIA", "ICLOCK",
    "CHECKIN", "MEMBERS", "LEADS", "WHATSAPP", "DUES", "CASH", "EXPENSES", "REPORTS", "PLANS", "OFFERS",
    "STAFF", "BIOMETRIC", "ACTIVITY", "SETTINGS", "INVOICES", "DATA", "M",
}


def make_gym_code(name):
    """'Iron Paradise Gym' -> 'IRONPARA' (or IRONPAR2... if taken). Same rule as migration 0008."""
    base = (re.sub(r"[^A-Z0-9]", "", name.upper()) or "GYM")[:8].ljust(3, "X")
    code, n = base, 1
    while code in RESERVED_GYM_CODES or Gym.objects.filter(code=code).exists():
        n += 1
        code = f"{base[:8 - len(str(n))]}{n}"
    return code


class Gym(models.Model):
    name = models.CharField(max_length=200)
    code = models.CharField(max_length=12, unique=True, help_text="Gym ID staff type at login, e.g. FITZONE")
    setup_done = models.BooleanField(default=False, help_text="Owner finished the setup wizard")
    address = models.TextField(blank=True)
    phone = models.CharField(max_length=15, blank=True)
    email = models.EmailField(blank=True, help_text="Gym contact address; members' replies go here")
    owner_email = models.EmailField(blank=True, help_text="Gets the daily and monthly reports")
    whatsapp_click_to_send = models.BooleanField(default=False, help_text="Queue member messages for staff to send from WhatsApp")
    # Own mailbox (Gmail/Zoho/Outlook…). Empty host = send from the platform address on the gym's behalf.
    smtp_host = models.CharField(max_length=200, blank=True)
    smtp_port = models.PositiveIntegerField(default=587)
    smtp_security = models.CharField(max_length=4, default="tls", choices=[("tls", "STARTTLS"), ("ssl", "SSL")])
    smtp_user = models.CharField(max_length=200, blank=True)
    smtp_password = models.TextField(blank=True, help_text="encrypted")
    smtp_from = models.EmailField(blank=True, help_text="Defaults to the SMTP username")
    gst_registered = models.BooleanField(default=False)
    gstin = models.CharField(max_length=15, blank=True)
    gst_rate = models.DecimalField(max_digits=5, decimal_places=2, default=18)
    admission_fee = models.PositiveIntegerField(default=0, help_text="paise")
    max_reception_discount_pct = models.PositiveSmallIntegerField(default=10)
    referral_discount = models.PositiveIntegerField(default=0, help_text="paise off for the new member AND the referrer")
    review_link = models.URLField(blank=True, help_text="Google review link, sent 30 days after joining")
    upi_id = models.CharField(max_length=100, blank=True, help_text="e.g. gymname@okicici, for Direct UPI payments")
    razorpay_key_id = models.CharField(max_length=50, blank=True)
    razorpay_key_secret = models.TextField(blank=True, help_text="encrypted")
    razorpay_webhook_secret = models.TextField(blank=True, help_text="encrypted")
    lead_token = models.CharField(max_length=40, default=new_token, db_index=True, help_text="Secret in the public lead form URL")
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if not self.code:
            self.code = make_gym_code(self.name)
        super().save(*args, **kwargs)

    @property
    def state_code(self):
        return self.gstin[:2] if self.gstin else ""

    @property
    def razorpay_ready(self):
        return bool(self.razorpay_key_id and self.razorpay_key_secret)

    def upi_link(self, amount, note):
        """upi:// deep link that opens GPay/PhonePe/Paytm with payee and amount filled in."""
        return "upi://pay?" + urlencode({"pa": self.upi_id, "pn": self.name[:50], "am": f"{amount / 100:.2f}", "cu": "INR", "tn": note[:50]})


class Branch(models.Model):
    gym = models.ForeignKey(Gym, on_delete=models.CASCADE, related_name="branches")
    name = models.CharField(max_length=100)
    code = models.CharField(max_length=10, help_text="Invoice prefix, e.g. XG")
    address = models.TextField(blank=True)

    class Meta:
        unique_together = [("gym", "code")]

    def __str__(self):
        return f"{self.gym} - {self.name}"


class User(AbstractUser):
    OWNER, RECEPTION, TRAINER = "owner", "reception", "trainer"
    ROLES = [(OWNER, "Owner"), (RECEPTION, "Reception"), (TRAINER, "Trainer")]

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE, null=True, blank=True, related_name="staff")
    branch = models.ForeignKey(Branch, on_delete=models.SET_NULL, null=True, blank=True)
    restrict_to_branch = models.BooleanField(default=False, help_text="Lock non-owner staff to their assigned branch.")
    role = models.CharField(max_length=20, choices=ROLES, default=RECEPTION)
    phone = models.CharField(max_length=15, blank=True)

    @property
    def is_owner(self):
        return self.role == self.OWNER

    @property
    def display_name(self):
        return self.get_full_name() or self.handle

    @property
    def handle(self):
        """The username staff type; stored as '<gymid>.<handle>' so each gym can have its own 'reception'."""
        return self.username.split(".", 1)[1] if self.gym_id and "." in self.username else self.username

    @staticmethod
    def login_key(gym_code, handle):
        return f"{gym_code.strip().lower()}.{handle.strip().lower()}"


class AuditLog(models.Model):
    gym = models.ForeignKey(Gym, on_delete=models.CASCADE)
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    action = models.CharField(max_length=50)
    object_type = models.CharField(max_length=50)
    object_id = models.CharField(max_length=50)
    details = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class MessageLog(models.Model):
    """Every message: emails sent automatically, and WhatsApp messages queued for staff to send by hand."""

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE)
    member = models.ForeignKey("members.Member", on_delete=models.SET_NULL, null=True, blank=True)
    lead = models.ForeignKey("crm.Lead", on_delete=models.SET_NULL, null=True, blank=True)
    channel = models.CharField(max_length=10, default="email", choices=[("email", "Email"), ("whatsapp", "WhatsApp")])
    to = models.CharField(max_length=254, blank=True)
    template = models.CharField(max_length=50)
    subject = models.CharField(max_length=200, blank=True)
    body = models.TextField()
    status = models.CharField(max_length=20, default="queued")  # email: queued|sent|failed|skipped; whatsapp: to_send|sent|skipped
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class PushSubscription(models.Model):
    """A browser/phone that accepted notifications: for a staff user or a member (exactly one is set)."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, null=True, blank=True, related_name="push_subs")
    member = models.ForeignKey("members.Member", on_delete=models.CASCADE, null=True, blank=True, related_name="push_subs")
    endpoint = models.URLField(max_length=1000, unique=True)
    p256dh = models.CharField(max_length=200)
    auth = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True)
