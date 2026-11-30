from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction

from core.models import Gym
from core.services import audit, rupees, send_whatsapp
from members.models import Freeze, Member, Membership, Plan

from .models import Counter, CreditNote, Invoice, InvoiceLine, Payment


def split_gst(total, rate, igst):
    """GST-inclusive total -> (taxable, cgst, sgst, igst), all paise."""
    if not rate:
        return total, 0, 0, 0
    taxable = int((Decimal(total) * 100 / (100 + Decimal(rate))).quantize(Decimal(1), ROUND_HALF_UP))
    tax = total - taxable
    if igst:
        return taxable, 0, 0, tax
    cgst = tax // 2
    return taxable, cgst, tax - cgst, 0


def check_discount(user, gross, discount):
    if discount < 0 or discount > gross:
        raise ValidationError("Discount must be between 0 and the bill amount.")
    limit = gross * user.gym.max_reception_discount_pct / 100
    if discount > limit and not user.is_owner:
        raise PermissionDenied(f"Discounts above {user.gym.max_reception_discount_pct}% need the owner.")


def _add_payments(user, invoice, payments, balance):
    total = sum(p["amount"] for p in payments)
    if any(p["amount"] <= 0 for p in payments):
        raise ValidationError("Payment amounts must be positive.")
    if total > balance:
        raise ValidationError(f"Payment Rs {rupees(total)} is more than the balance Rs {rupees(balance)}.")
    return [
        Payment.objects.create(
            gym_id=invoice.gym_id, invoice=invoice, amount=p["amount"], mode=p["mode"],
            reference=p.get("reference", ""), received_by=user,
        )
        for p in payments
    ]


def create_invoice(user, member, branch, lines, discount=0, on=None):
    """lines: [{"description", "amount", "plan"?}]. Must run inside transaction.atomic()."""
    gym = Gym.objects.get(pk=user.gym_id)
    on = on or date.today()
    gross = sum(l["amount"] for l in lines)
    check_discount(user, gross, discount)
    total = gross - discount
    registered = gym.gst_registered
    # gym services are supplied where the gym is; IGST only for a corporate member registered in another state
    igst = bool(registered and member.gstin and gym.state_code and member.gstin[:2] != gym.state_code)
    rate = gym.gst_rate if registered else 0
    taxable, cgst, sgst, igst_amt = split_gst(total, rate, igst)
    invoice = Invoice.objects.create(
        gym=gym, branch=branch, member=member, number=Counter.next_number(branch, on, "INV"), date=on,
        kind=Invoice.TAX_INVOICE if registered else Invoice.BILL_OF_SUPPLY, member_gstin=member.gstin,
        gst_rate=rate, is_igst=igst, gross=gross, discount=discount, total=total,
        taxable=taxable, cgst=cgst, sgst=sgst, igst=igst_amt, created_by=user,
    )
    for l in lines:
        InvoiceLine.objects.create(invoice=invoice, plan=l.get("plan"), description=l["description"], amount=l["amount"])
    audit(user, "invoice.create", invoice, number=invoice.number, total=total, discount=discount)
    return invoice


def next_start(member, today):
    last = member.current_membership()
    if last and last.end_date >= today:
        return last.end_date + timedelta(days=1)  # renewal starts from the old end date, not today
    return today


def membership_price(member, plan, on):
    """Renewing the same plan keeps the member's old rate; everyone else pays the current price."""
    prev = member.memberships.filter(plan=plan).order_by("-end_date").first()
    if prev:
        return prev.price
    price = plan.price_on(on)
    if price is None:
        raise ValidationError(f"Plan '{plan.name}' has no price set.")
    return price


@transaction.atomic
def checkout(user, member, plan, addons=(), start_date=None, discount=0, waive_admission=False, payments=()):
    """The counter flow: plan + add-ons -> invoice -> membership -> payments -> WhatsApp."""
    today = date.today()
    if plan.gym_id != user.gym_id or plan.kind != Plan.MEMBERSHIP or not plan.is_active:
        raise ValidationError("Choose an active membership plan.")
    is_new = not member.memberships.exists()
    start = start_date or next_start(member, today)
    price = membership_price(member, plan, today)
    end = plan.end_date(start)

    lines = [{"plan": plan, "description": f"{plan.name} ({start:%d %b %Y} - {end:%d %b %Y})", "amount": price}]
    for a in addons:
        if a.gym_id != user.gym_id or a.kind != Plan.ADDON:
            raise ValidationError("Invalid add-on.")
        ap = a.price_on(today)
        if ap is None:
            raise ValidationError(f"Add-on '{a.name}' has no price set.")
        lines.append({"plan": a, "description": a.name, "amount": ap})
    if is_new and user.gym.admission_fee and not waive_admission:
        lines.append({"description": "Admission fee", "amount": user.gym.admission_fee})
    elif is_new and waive_admission and user.gym.admission_fee:
        audit(user, "admission.waive", member)

    invoice = create_invoice(user, member, member.branch, lines, discount, today)
    membership = Membership.objects.create(member=member, plan=plan, start_date=start, end_date=end, price=price, invoice=invoice)
    paid = _add_payments(user, invoice, list(payments), invoice.total)
    balance = invoice.total - sum(p.amount for p in paid)

    if is_new:
        send_whatsapp(user.gym, member.phone, "welcome", member, name=member.name, plan=plan.name, end=f"{end:%d %b %Y}",
                      balance_line=f" Balance due: Rs {rupees(balance)}." if balance else "")
    for p in paid:
        _receipt(user, member, invoice, p)
    return invoice, membership


def _receipt(user, member, invoice, payment):
    send_whatsapp(user.gym, member.phone, "receipt", member, name=member.name, amount=rupees(payment.amount),
                  mode=payment.get_mode_display(), invoice=invoice.number, balance=rupees(invoice.balance))


@transaction.atomic
def collect_payment(user, invoice, payments):
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    paid = _add_payments(user, invoice, payments, invoice.balance)
    for p in paid:
        audit(user, "payment.create", p, invoice=invoice.number, amount=p.amount, mode=p.mode)
        _receipt(user, invoice.member, invoice, p)
    return paid


@transaction.atomic
def issue_credit_note(user, invoice, amount, reason):
    if not user.is_owner:
        raise PermissionDenied("Only the owner can issue credit notes.")
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    # can't credit more than what's still unpaid plus what was paid (i.e. the uncredited total)
    if amount <= 0 or amount > invoice.total - invoice.credited:
        raise ValidationError("Credit amount must be positive and not more than the invoice's uncredited total.")
    if not reason:
        raise ValidationError("A reason is required.")
    cn = CreditNote.objects.create(
        gym_id=invoice.gym_id, invoice=invoice, number=Counter.next_number(invoice.branch, date.today(), "CN"),
        amount=amount, reason=reason, created_by=user,
    )
    audit(user, "creditnote.create", cn, invoice=invoice.number, amount=amount, reason=reason)
    return cn


@transaction.atomic
def freeze_membership(user, membership, start, end, reason="", fee=0):
    if end < start:
        raise ValidationError("Freeze end must be on or after the start.")
    if start < membership.start_date or start > membership.end_date:
        raise ValidationError("Freeze must start within the membership period.")
    if membership.freezes.filter(start_date__lte=end, end_date__gte=start).exists():
        raise ValidationError("This overlaps an existing freeze.")
    f = Freeze.objects.create(membership=membership, start_date=start, end_date=end, reason=reason)
    membership.end_date += timedelta(days=f.days)
    membership.save(update_fields=["end_date"])
    invoice = None
    if fee:
        invoice = create_invoice(user, membership.member, membership.member.branch, [{"description": f"Freeze fee ({f.days} days)", "amount": fee}])
    audit(user, "membership.freeze", membership, days=f.days, new_end=str(membership.end_date), fee=fee)
    return f, invoice


@transaction.atomic
def next_member_code(gym):
    Gym.objects.select_for_update().get(pk=gym.pk)
    last = Member.objects.filter(gym=gym, code__startswith="GYM-").order_by("-code").values_list("code", flat=True).first()
    n = int(last.split("-")[1]) + 1 if last else 1
    return f"GYM-{n:04d}"
