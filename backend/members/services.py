from datetime import date, timedelta

from django.db import IntegrityError, transaction
from django.db.models import Max
from django.utils import timezone

from core.models import MessageLog
from core.services import TEMPLATES, wa_link

from .models import EXPIRING_DAYS, Attendance, Member

ABSENT_DAYS = 7
BLOCKING = {"expired", "no_plan", "not_started", "frozen", "wrong_branch"}


def _evaluate_entry(member, today, desk_branch=None):
    from billing.models import Invoice, with_balance  # billing imports members, so import here

    ms = member.current_membership()
    status = ms.status(today) if ms else "none"
    flags = {"none": ["no_plan"], "expired": ["expired"], "upcoming": ["not_started"], "frozen": ["frozen"]}.get(status, [])
    if status in ("active", "expiring") and ms and not ms.plan.all_branches and desk_branch and member.branch_id != desk_branch.id:
        flags.append("wrong_branch")
    if with_balance(Invoice.objects.filter(member=member)).filter(balance_due__gt=0).exists():
        flags.append("dues")
    return flags, not BLOCKING.intersection(flags)


def check_in(member, by=None, today=None, at=None, desk_branch=None):
    """Logs today's visit and says whether to let them in. Returns (attendance, created)."""
    today = today or date.today()
    existing = Attendance.objects.filter(member=member, date=today).first()
    if existing:
        if existing.allowed and not existing.flags:
            return existing, False
        # Previously blocked (e.g. no_plan/expired/frozen/wrong_branch) or flagged (dues):
        # re-check live status so taking/renewing a plan or paying dues grants entry the same day.
        flags, allowed = _evaluate_entry(member, today, desk_branch)
        was_allowed = existing.allowed
        if allowed != was_allowed or flags != existing.flags:
            existing.flags = flags
            existing.allowed = allowed
            existing.branch = desk_branch or existing.branch or member.branch
            if by:
                existing.by = by
            existing.checked_in_at = at or timezone.now()
            existing.save(update_fields=["flags", "allowed", "branch", "by", "checked_in_at"])
        return existing, bool(not was_allowed and allowed)

    flags, allowed = _evaluate_entry(member, today, desk_branch)
    try:
        with transaction.atomic():
            a = Attendance.objects.create(
                gym_id=member.gym_id, member=member, branch=desk_branch or member.branch,
                date=today, by=by, flags=flags,
                allowed=allowed, **({"checked_in_at": at} if at else {}),
            )
    except IntegrityError:  # the machine and the desk checked the same member in at the same moment
        return Attendance.objects.get(member=member, date=today), False
    return a, True


def nudge_whatsapp_url(member, gym_name, days_absent=None):
    if days_absent:
        msg = (
            f"Hi {member.name}, we missed you at {gym_name}! "
            f"It's been {days_absent} days since your last visit - hope everything is well. See you back on the floor!"
        )
    else:
        msg = f"Hi {member.name}, we missed you at {gym_name}! Hope to see you in for a workout soon."
    return wa_link(member.phone, msg)


def at_risk(gym_id, today=None, branch_id=None):
    """Active members who stopped coming (7+ / 14+ days) or expire within 7 days, most urgent first."""
    today = today or date.today()
    soon = today + timedelta(days=EXPIRING_DAYS)
    qs = (Member.objects.filter(gym=gym_id)
          .select_related("branch", "gym")
          .annotate(last_end=Max("memberships__end_date"), last_seen=Max("attendance__date"))
          .filter(last_end__gte=today))
    if branch_id is not None:
        qs = qs.filter(branch_id=branch_id)
    members = list(qs)
    nudged = dict(
        MessageLog.objects.filter(
            gym_id=gym_id, member_id__in=[m.id for m in members], template__in=["absence", "dropoff_nudge"]
        )
        .values("member_id")
        .annotate(last=Max("created_at"))
        .values_list("member_id", "last")
    )
    rows = []
    for m in members:
        reasons = []
        days_absent = None
        if m.last_seen and m.last_seen <= today - timedelta(days=ABSENT_DAYS):
            days_absent = (today - m.last_seen).days
            reasons.append(f"not seen {days_absent} days")
        elif m.last_seen is None and m.joined_on <= today - timedelta(days=ABSENT_DAYS):
            days_absent = (today - m.joined_on).days
            reasons.append(f"no visits ({days_absent}d since joining)")
        if m.last_end <= soon:
            reasons.append(f"expires in {(m.last_end - today).days} days")
        if reasons:
            tier = "14+" if (days_absent and days_absent >= 14) else ("7+" if days_absent else "expiring")
            rows.append({
                "id": m.id,
                "code": m.code,
                "name": m.name,
                "phone": m.phone,
                "branch": m.branch_id,
                "branch_name": m.branch.name if m.branch_id else None,
                "last_seen": m.last_seen,
                "end_date": m.last_end,
                "days_absent": days_absent,
                "tier": tier,
                "reasons": reasons,
                "whatsapp": nudge_whatsapp_url(m, m.gym.name, days_absent),
                "last_nudged_at": nudged.get(m.id),
            })
    return sorted(rows, key=lambda r: (-(r["days_absent"] or 0), r["end_date"]))
