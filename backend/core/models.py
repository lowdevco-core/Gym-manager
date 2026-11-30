from django.contrib.auth.models import AbstractUser
from django.db import models


class Gym(models.Model):
    name = models.CharField(max_length=200)
    address = models.TextField(blank=True)
    phone = models.CharField(max_length=15, blank=True)
    owner_phone = models.CharField(max_length=15, blank=True, help_text="Gets the daily report, e.g. 919876543210")
    gst_registered = models.BooleanField(default=False)
    gstin = models.CharField(max_length=15, blank=True)
    gst_rate = models.DecimalField(max_digits=5, decimal_places=2, default=18)
    admission_fee = models.PositiveIntegerField(default=0, help_text="paise")
    max_reception_discount_pct = models.PositiveSmallIntegerField(default=10)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name

    @property
    def state_code(self):
        return self.gstin[:2] if self.gstin else ""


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
    role = models.CharField(max_length=20, choices=ROLES, default=RECEPTION)
    phone = models.CharField(max_length=15, blank=True)

    @property
    def is_owner(self):
        return self.role == self.OWNER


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
    """Every WhatsApp message attempted, so the owner can see what went out."""

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE)
    member = models.ForeignKey("members.Member", on_delete=models.SET_NULL, null=True, blank=True)
    phone = models.CharField(max_length=15)
    template = models.CharField(max_length=50)
    body = models.TextField()
    status = models.CharField(max_length=20, default="logged")  # logged | sent | failed
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
