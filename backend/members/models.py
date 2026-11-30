import calendar
from datetime import date, timedelta

from django.db import models

from core.models import Branch, Gym

EXPIRING_DAYS = 7


def add_months(d, months):
    m = d.month - 1 + months
    y, m = d.year + m // 12, m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


class Plan(models.Model):
    MEMBERSHIP, ADDON = "membership", "addon"

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE, related_name="plans")
    name = models.CharField(max_length=100)
    kind = models.CharField(max_length=20, choices=[(MEMBERSHIP, "Membership"), (ADDON, "Add-on")], default=MEMBERSHIP)
    months = models.PositiveSmallIntegerField(default=0)
    days = models.PositiveSmallIntegerField(default=0, help_text="Extra days, e.g. 1 for a day pass")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["kind", "months", "name"]

    def __str__(self):
        return self.name

    def price_on(self, on):
        p = self.prices.filter(effective_from__lte=on).order_by("-effective_from").first()
        return p.price if p else None

    def end_date(self, start):
        return add_months(start, self.months) + timedelta(days=self.days - 1)


class PlanPrice(models.Model):
    """Price history: a new row with a later effective_from changes the rate for new joins only."""

    plan = models.ForeignKey(Plan, on_delete=models.CASCADE, related_name="prices")
    price = models.PositiveIntegerField(help_text="paise, GST inclusive")
    effective_from = models.DateField()

    class Meta:
        unique_together = [("plan", "effective_from")]
        ordering = ["-effective_from"]


class Member(models.Model):
    gym = models.ForeignKey(Gym, on_delete=models.CASCADE, related_name="members")
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT)
    code = models.CharField(max_length=20)
    name = models.CharField(max_length=200)
    phone = models.CharField(max_length=15, help_text="With country code, no +, e.g. 919876543210")
    email = models.EmailField(blank=True)
    dob = models.DateField(null=True, blank=True)
    gender = models.CharField(max_length=10, blank=True)
    address = models.TextField(blank=True)
    gstin = models.CharField(max_length=15, blank=True, help_text="For corporate members")
    photo = models.ImageField(upload_to="members/", blank=True)
    joined_on = models.DateField(default=date.today)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("gym", "code")]
        ordering = ["name"]

    def __str__(self):
        return f"{self.code} {self.name}"

    def current_membership(self):
        return self.memberships.order_by("-end_date").first()

    def status(self, today=None):
        m = self.current_membership()
        return m.status(today) if m else "none"


class Membership(models.Model):
    member = models.ForeignKey(Member, on_delete=models.CASCADE, related_name="memberships")
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT)
    start_date = models.DateField()
    end_date = models.DateField()
    price = models.PositiveIntegerField(help_text="paise charged for this period")
    invoice = models.ForeignKey("billing.Invoice", on_delete=models.PROTECT, null=True, blank=True, related_name="memberships")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-end_date"]

    def is_frozen(self, today):
        return self.freezes.filter(start_date__lte=today, end_date__gte=today).exists()

    def status(self, today=None):
        today = today or date.today()
        if self.end_date < today:
            return "expired"
        if self.start_date > today:
            return "upcoming"
        if self.is_frozen(today):
            return "frozen"
        if self.end_date <= today + timedelta(days=EXPIRING_DAYS):
            return "expiring"
        return "active"


class Freeze(models.Model):
    membership = models.ForeignKey(Membership, on_delete=models.CASCADE, related_name="freezes")
    start_date = models.DateField()
    end_date = models.DateField()
    reason = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    @property
    def days(self):
        return (self.end_date - self.start_date).days + 1
