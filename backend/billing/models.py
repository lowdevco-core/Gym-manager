from datetime import date

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q, Sum
from django.db.models.functions import Coalesce

from core.models import Branch, Gym, User
from members.models import Member, Plan


class Immutable(models.Model):
    """Saved financial records can't be edited or deleted; fix mistakes with a credit note."""

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if self.pk and not kwargs.pop("_allow_update", False):
            raise ValidationError(f"{type(self).__name__} is locked and can't be edited.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError(f"{type(self).__name__} can't be deleted.")


def financial_year(d):
    y = d.year if d.month >= 4 else d.year - 1
    return f"{y % 100:02d}-{(y + 1) % 100:02d}"


class Counter(models.Model):
    """Gap-free number series per branch, financial year and document type."""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE)
    fy = models.CharField(max_length=5)
    doc = models.CharField(max_length=5)  # INV | CN
    last = models.PositiveIntegerField(default=0)

    class Meta:
        unique_together = [("branch", "fy", "doc")]

    @classmethod
    def next_number(cls, branch, on, doc):
        """Call inside transaction.atomic(); the row lock keeps numbers gap-free under concurrency."""
        fy = financial_year(on)
        cls.objects.get_or_create(branch=branch, fy=fy, doc=doc)
        c = cls.objects.select_for_update().get(branch=branch, fy=fy, doc=doc)
        c.last += 1
        c.save(update_fields=["last"])
        prefix = branch.code if doc == "INV" else f"{branch.code}/CN"
        return f"{prefix}/{fy}/{c.last:04d}"


class Invoice(Immutable):
    TAX_INVOICE, BILL_OF_SUPPLY = "tax_invoice", "bill_of_supply"

    gym = models.ForeignKey(Gym, on_delete=models.PROTECT, related_name="invoices")
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT)
    member = models.ForeignKey(Member, on_delete=models.PROTECT, related_name="invoices")
    number = models.CharField(max_length=40)
    date = models.DateField(default=date.today)
    kind = models.CharField(max_length=20, choices=[(TAX_INVOICE, "Tax invoice"), (BILL_OF_SUPPLY, "Bill of supply")])
    member_gstin = models.CharField(max_length=15, blank=True)
    gst_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    is_igst = models.BooleanField(default=False)
    gross = models.PositiveIntegerField(help_text="paise, before discount")
    discount = models.PositiveIntegerField(default=0)
    discount_note = models.CharField(max_length=200, blank=True, help_text="e.g. Coupon DIWALI, referral")
    total =models.PositiveIntegerField(help_text="paise, GST inclusive, after discount")
    taxable = models.PositiveIntegerField()
    cgst = models.PositiveIntegerField(default=0)
    sgst = models.PositiveIntegerField(default=0)
    igst = models.PositiveIntegerField(default=0)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("gym", "number")]
        ordering = ["-date", "-id"]

    def __str__(self):
        return self.number

    @property
    def paid(self):
        return self.payments.aggregate(s=Sum("amount"))["s"] or 0

    @property
    def credited(self):
        return self.credit_notes.aggregate(s=Sum("amount"))["s"] or 0

    @property
    def balance(self):
        return self.total - self.paid - self.credited


def with_balance(qs):
    """Annotate invoices with paid/credited/balance_due in one query."""
    paid = models.Subquery(
        Payment.objects.filter(invoice=models.OuterRef("pk")).values("invoice").annotate(s=Sum("amount")).values("s")
    )
    credited = models.Subquery(
        CreditNote.objects.filter(invoice=models.OuterRef("pk")).values("invoice").annotate(s=Sum("amount")).values("s")
    )
    return qs.annotate(
        paid_sum=Coalesce(paid, 0),
        credited_sum=Coalesce(credited, 0),
    ).annotate(balance_due=models.F("total") - models.F("paid_sum") - models.F("credited_sum"))


class InvoiceLine(Immutable):
    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="lines")
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, null=True, blank=True)
    description = models.CharField(max_length=200)
    amount = models.PositiveIntegerField(help_text="paise, GST inclusive")


class Payment(Immutable):
    CASH, UPI, CARD, BANK, CHEQUE, RAZORPAY = "cash", "upi", "card", "bank", "cheque", "razorpay"
    MODES = [(CASH, "Cash"), (UPI, "UPI"), (CARD, "Card"), (BANK, "Bank transfer"), (CHEQUE, "Cheque"), (RAZORPAY, "Razorpay")]

    gym = models.ForeignKey(Gym, on_delete=models.PROTECT, related_name="payments")
    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="payments")
    amount = models.PositiveIntegerField(help_text="paise")
    mode = models.CharField(max_length=10, choices=MODES)
    reference = models.CharField(max_length=100, blank=True, help_text="UPI ref, cheque no, Razorpay payment id")
    received_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True)
    received_at = models.DateTimeField(auto_now_add=True)
    date = models.DateField(default=date.today)

    class Meta:
        ordering = ["-received_at"]
        constraints = [
            # stops a repeated Razorpay webhook from recording the same payment twice
            models.UniqueConstraint(fields=["mode", "reference"], condition=~Q(reference=""), name="unique_payment_reference"),
        ]


class CreditNote(Immutable):
    gym = models.ForeignKey(Gym, on_delete=models.PROTECT)
    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="credit_notes")
    number = models.CharField(max_length=40)
    date = models.DateField(default=date.today)
    amount = models.PositiveIntegerField(help_text="paise")
    reason = models.CharField(max_length=200)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("gym", "number")]
        ordering = ["-date", "-id"]


class DueFollowUp(models.Model):
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="followups")
    promise_date = models.DateField(null=True, blank=True)
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class CashClosing(models.Model):
    gym = models.ForeignKey(Gym, on_delete=models.CASCADE)
    staff = models.ForeignKey(User, on_delete=models.PROTECT)
    date = models.DateField(default=date.today)
    system_cash = models.IntegerField(help_text="paise")
    counted_cash = models.IntegerField(help_text="paise")
    note = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("staff", "date")]
        ordering = ["-date"]

    @property
    def difference(self):
        return self.counted_cash - self.system_cash


class Coupon(models.Model):
    PCT, FLAT = "pct", "flat"

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE, related_name="coupons")
    code = models.CharField(max_length=30)
    description = models.CharField(max_length=200, blank=True)
    kind = models.CharField(max_length=5, choices=[(PCT, "Percent"), (FLAT, "Flat")])
    value = models.PositiveIntegerField(help_text="percent (1-100) or paise")
    valid_from = models.DateField(default=date.today)
    valid_to = models.DateField(null=True, blank=True)
    max_uses = models.PositiveIntegerField(null=True, blank=True)
    used = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("gym", "code")]
        ordering = ["-valid_from"]

    def discount_on(self, gross):
        return min(gross, gross * self.value // 100 if self.kind == self.PCT else self.value)


class DiscountRequest(models.Model):
    """Reception asks the owner to allow a discount above their limit."""

    PENDING, APPROVED, REJECTED, USED = "pending", "approved", "rejected", "used"

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE)
    member = models.ForeignKey(Member, on_delete=models.CASCADE)
    amount = models.PositiveIntegerField(help_text="paise")
    reason = models.CharField(max_length=200)
    status = models.CharField(max_length=10, default=PENDING)
    requested_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="+")
    decided_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class ReferralReward(models.Model):
    """The referrer's discount, applied automatically on their next bill."""

    referrer = models.ForeignKey(Member, on_delete=models.CASCADE, related_name="referral_rewards")
    referred = models.ForeignKey(Member, on_delete=models.CASCADE, related_name="+")
    amount = models.PositiveIntegerField(help_text="paise")
    used_on = models.ForeignKey(Invoice, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)


class Expense(models.Model):
    CATEGORIES = [(c, c.title()) for c in ["rent", "salary", "electricity", "equipment", "maintenance", "marketing", "other"]]

    gym = models.ForeignKey(Gym, on_delete=models.CASCADE, related_name="expenses")
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, null=True, blank=True)
    date = models.DateField(default=date.today)
    category = models.CharField(max_length=20, choices=CATEGORIES)
    amount = models.PositiveIntegerField(help_text="paise")
    note = models.CharField(max_length=200, blank=True)
    bill_photo = models.ImageField(upload_to="bills/", blank=True)
    created_by = models.ForeignKey(User, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date", "-id"]
