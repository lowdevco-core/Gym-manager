from datetime import date

from django.db import models

from core.models import Branch, Gym, User


class Lead(models.Model):
    SOURCES = [(s, s.replace("_", " ").title()) for s in
               ["walk_in", "call", "instagram", "facebook", "website", "whatsapp", "referral", "other"]]
    NEW, CONTACTED, TRIAL, TRIAL_DONE, JOINED, LOST = "new", "contacted", "trial_booked", "trial_done", "joined", "lost"
    STATUSES = [(NEW, "New"), (CONTACTED, "Contacted"), (TRIAL, "Trial booked"), (TRIAL_DONE, "Trial done"),
                (JOINED, "Joined"), (LOST, "Lost")]
    OPEN = [NEW, CONTACTED, TRIAL, TRIAL_DONE]

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE, related_name="leads")
    branch = models.ForeignKey(Branch, on_delete=models.SET_NULL, null=True, blank=True)
    name = models.CharField(max_length=200)
    phone = models.CharField(max_length=15)
    email = models.EmailField(blank=True)
    source = models.CharField(max_length=20, choices=SOURCES, default="walk_in")
    interest = models.CharField(max_length=200, blank=True, help_text="e.g. weight loss, 3-month plan")
    status = models.CharField(max_length=20, choices=STATUSES, default=NEW)
    trial_date = models.DateField(null=True, blank=True)
    assigned_to = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    member = models.OneToOneField("members.Member", on_delete=models.SET_NULL, null=True, blank=True, related_name="lead")
    created_on = models.DateField(default=date.today)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.name


class LeadNote(models.Model):
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name="notes")
    note = models.CharField(max_length=300)
    by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
