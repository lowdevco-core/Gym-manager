from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.template.loader import render_to_string

from core.models import AuditLog, Gym
from core.services import audit, bill_link, rupees, send_email
from members.models import Freeze, Member, Membership, Plan

from .models import Counter, Coupon, CreditNote, DiscountRequest, Invoice, InvoiceLine, Payment, ReferralReward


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


def check_discount(user, gross, discount, member=None, approval_id=None):
    """Manual discount: reception is capped unless the owner approved a request for this member."""
    if discount < 0 or discount > gross:
        raise ValidationError("Discount must be between 0 and the bill amount.")
    limit = gross * user.gym.max_reception_discount_pct / 100
    if discount <= limit or user.is_owner:
        return
    approval = approval_id and DiscountRequest.objects.select_for_update().filter(
        pk=approval_id, gym=user.gym_id, member=member, status=DiscountRequest.APPROVED, amount__gte=discount).first()
    if not approval:
        raise PermissionDenied(f"Discounts above {user.gym.max_reception_discount_pct}% need the owner's approval.")
    approval.status = DiscountRequest.USED
    approval.save(update_fields=["status"])


def apply_coupon(gym_id, code, gross, on):
    """Returns (coupon, discount) and counts the use. Must run inside transaction.atomic()."""
    c = Coupon.objects.select_for_update().filter(gym=gym_id, code__iexact=code.strip(), is_active=True).first()
    if not c or c.valid_from > on or (c.valid_to and c.valid_to < on):
        raise ValidationError(f"Coupon '{code}' is not valid today.")
    if c.max_uses is not None and c.used >= c.max_uses:
        raise ValidationError(f"Coupon '{code}' has been fully used.")
    c.used += 1
    c.save(update_fields=["used"])
    return c, c.discount_on(gross)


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


def create_invoice(user, member, branch, lines, discount=0, on=None, auto_discount=0, discount_note="", approval_id=None):
    """lines: [{"description", "amount", "plan"?}]. `discount` is the staff's manual discount (role-checked);
    `auto_discount` is pre-approved (coupon, referral). `user=None` is used by self-serve online renewals."""
    gym = member.gym if user is None else Gym.objects.get(pk=user.gym_id)
    on = on or date.today()
    gross = sum(l["amount"] for l in lines)
    if user is not None:
        check_discount(user, gross, discount, member, approval_id)
    else:
        discount = 0
    discount = min(gross, discount + auto_discount)
    total = gross - discount
    registered = gym.gst_registered
    # gym services are supplied where the gym is; IGST only for a corporate member registered in another state
    igst = bool(registered and member.gstin and gym.state_code and member.gstin[:2] != gym.state_code)
    rate = gym.gst_rate if registered else 0
    taxable, cgst, sgst, igst_amt = split_gst(total, rate, igst)
    invoice = Invoice.objects.create(
        gym=gym, branch=branch, member=member, number=Counter.next_number(branch, on, "INV"), date=on,
        kind=Invoice.TAX_INVOICE if registered else Invoice.BILL_OF_SUPPLY, member_gstin=member.gstin,
        gst_rate=rate, is_igst=igst, gross=gross, discount=discount, discount_note=discount_note[:200], total=total,
        taxable=taxable, cgst=cgst, sgst=sgst, igst=igst_amt, created_by=user,
    )
    for l in lines:
        InvoiceLine.objects.create(invoice=invoice, plan=l.get("plan"), description=l["description"], amount=l["amount"])
    if user is not None:
        audit(user, "invoice.create", invoice, number=invoice.number, total=total, discount=discount)
    else:
        AuditLog.objects.create(gym_id=gym.id, user=None, action="invoice.create", object_type="Invoice",
                                object_id=str(invoice.pk), details={"number": invoice.number, "total": total, "self_serve": True})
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
def checkout(user, member, plan, addons=(), start_date=None, discount=0, waive_admission=False, payments=(),
             coupon_code="", approval_id=None):
    """The counter flow: plan + add-ons -> offers -> invoice -> membership -> payments -> WhatsApp."""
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

    gross = sum(l["amount"] for l in lines)
    auto, notes = 0, []
    if coupon_code:
        coupon, off = apply_coupon(user.gym_id, coupon_code, gross, today)
        auto += off
        notes.append(f"Coupon {coupon.code}")
    referrer = member.referred_by if is_new and user.gym.referral_discount else None
    if referrer:
        auto += user.gym.referral_discount
        notes.append(f"Referred by {referrer.code}")
    rewards = list(ReferralReward.objects.select_for_update().filter(referrer=member, used_on=None))
    if rewards:
        auto += sum(r.amount for r in rewards)
        notes.append(f"Referral reward x{len(rewards)}")

    invoice = create_invoice(user, member, member.branch, lines, discount, today, auto, ", ".join(notes), approval_id)
    if referrer:
        ReferralReward.objects.create(referrer=referrer, referred=member, amount=user.gym.referral_discount)
    ReferralReward.objects.filter(pk__in=[r.pk for r in rewards]).update(used_on=invoice)
    membership = Membership.objects.create(member=member, plan=plan, start_date=start, end_date=end, price=price, invoice=invoice)
    paid = _add_payments(user, invoice, list(payments), invoice.total)
    balance = invoice.total - sum(p.amount for p in paid)

    if is_new:
        welcome_html = None if paid else render_to_string(
            "billing/invoice_email.html", {"inv": invoice, "gym": user.gym, "bill_url": bill_link(invoice)}
        )
        send_email(user.gym, member.email, "welcome", member, html=welcome_html, name=member.name, plan=plan.name,
                   end=f"{end:%d %b %Y}", balance_line=f" Balance due: Rs {rupees(balance)}." if balance else "")
    if paid or not is_new:
        send_receipt(invoice, paid)
    return invoice, membership


def send_receipt(invoice, payments):
    """Sends the HTML invoice/receipt email (a split payment is one receipt). Also sends invoice when billed as due."""
    gym, member = invoice.gym, invoice.member
    bill = bill_link(invoice)
    html = render_to_string("billing/invoice_email.html", {"inv": invoice, "gym": gym, "bill_url": bill})
    if payments:
        send_email(gym, member.email, "receipt", member, html=html, name=member.name,
                   amount=rupees(sum(p.amount for p in payments)), mode=" + ".join(p.get_mode_display() for p in payments),
                   invoice=invoice.number, balance=rupees(invoice.balance), bill=bill)
    else:
        send_email(gym, member.email, "invoice", member, html=html, name=member.name,
                   invoice=invoice.number, total=rupees(invoice.total), balance=rupees(invoice.balance), bill=bill)


@transaction.atomic
def collect_payment(user, invoice, payments):
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    paid = _add_payments(user, invoice, payments, invoice.balance)
    for p in paid:
        audit(user, "payment.create", p, invoice=invoice.number, amount=p.amount, mode=p.mode)
    activate_self_renewal(invoice)
    send_receipt(invoice, paid)
    return paid


@transaction.atomic
def start_self_renewal(member, plan):
    """Creates (or reuses today's) unpaid self-serve renewal invoice without activating the membership until paid."""
    today = date.today()
    if plan.gym_id != member.gym_id or plan.kind != Plan.MEMBERSHIP or not plan.is_active:
        raise ValidationError("Choose an active membership plan.")
    if not member.gym.razorpay_ready:
        raise ValidationError("Online renewal requires Razorpay to be configured.")
    price = membership_price(member, plan, today)
    if price <= 0:
        raise ValidationError("Zero-amount plans must be activated at the desk.")
    existing = (
        Invoice.objects.filter(member=member, created_by__isnull=True, date=today, total=price, lines__plan=plan)
        .order_by("-id")
        .first()
    )
    if existing and not existing.memberships.exists() and existing.balance == existing.total:
        return existing
    start = next_start(member, today)
    end = plan.end_date(start)
    lines = [{"plan": plan, "description": f"Renewal: {plan.name} ({start:%d %b %Y} - {end:%d %b %Y})", "amount": price}]
    return create_invoice(None, member, member.branch, lines, on=today, discount_note="Member self-renewal")


def activate_self_renewal(invoice):
    """When a self-serve renewal invoice is settled in full, activates the membership if not yet created."""
    if invoice.created_by_id is not None or invoice.memberships.exists() or invoice.balance > 0:
        return None
    line = invoice.lines.select_related("plan").filter(plan__kind=Plan.MEMBERSHIP).first()
    if not line or not line.plan:
        return None
    today = date.today()
    start = next_start(invoice.member, today)
    end = line.plan.end_date(start)
    return Membership.objects.create(
        member=invoice.member, plan=line.plan, start_date=start, end_date=end, price=line.amount, invoice=invoice
    )


def create_opening_balance_invoice(user, member, amount_paise, label="Opening balance (imported)"):
    """Creates a non-GST carried-forward receivable invoice for migrated member dues without polluting GSTR-1."""
    today = date.today()
    invoice = Invoice.objects.create(
        gym=member.gym, branch=member.branch, member=member,
        number=Counter.next_number(member.branch, today, "INV"), date=today,
        kind=Invoice.BILL_OF_SUPPLY, member_gstin=member.gstin, gst_rate=0, is_igst=False,
        gross=amount_paise, discount=0, discount_note="Imported opening balance",
        total=amount_paise, taxable=amount_paise, cgst=0, sgst=0, igst=0, created_by=user,
    )
    InvoiceLine.objects.create(invoice=invoice, description=label[:200], amount=amount_paise)
    audit(user, "invoice.create", invoice, number=invoice.number, total=amount_paise, imported=True)
    return invoice


@transaction.atomic
def issue_credit_note(user, invoice, amount, reason):
    if not user.is_owner:
        raise PermissionDenied("Only the owner can issue credit notes.")
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if amount <= 0 or amount > invoice.balance:
        raise ValidationError("Credit amount must be positive and cannot exceed the unpaid balance.")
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
    if membership.end_date < date.today():
        raise ValidationError("Can't freeze an expired membership.")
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
    nums = []
    for code in Member.objects.filter(gym=gym, code__startswith="GYM-").values_list("code", flat=True):
        try:
            nums.append(int(code.split("-", 1)[1]))
        except (IndexError, ValueError):
            pass
    n = max(nums, default=0) + 1
    return f"GYM-{n:04d}"
