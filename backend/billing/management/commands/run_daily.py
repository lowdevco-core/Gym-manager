"""Daily jobs, safe to re-run (nothing is sent twice):
- expiry reminders (2 days before, on the day, 3 days after) and the owner's daily report
- dues reminders 3 and 7 days after an unpaid bill (skipped while a promise-to-pay date is ahead)
- lead follow-ups (day 1/3/7), trial reminder (day before) and "ready to join?" (day after)
- absence nudge (7 days unseen), win-back (30 days after expiry), birthday, Google review request (day 30)
- monthly owner report on the 1st

Run once a day, e.g. cron / n8n "Execute Command" at 7:00:  python manage.py run_daily
"""
from datetime import date, timedelta

from django.core.management.base import BaseCommand
from django.db.models import Max

from billing.reports import build_report
from billing.views import build_dashboard
from core.models import Gym, MessageLog
from billing.models import Invoice, with_balance
from core.services import bill_link, rupees, send_email
from crm.models import Lead
from members.models import Member

REMINDERS = [(2, "expiry_before"), (0, "expiry_today"), (-3, "expiry_after")]


def notify_once(gym, to, template, since, member=None, lead=None, **params):
    """Send unless this template already went to this member/lead on or after `since`."""
    if MessageLog.objects.filter(gym=gym, template=template, member=member, lead=lead, created_at__date__gte=since).exists():
        return 0
    send_email(gym, to, template, member, lead, **params)
    return 1


def send_reminders(gym, today):
    sent = 0
    members = Member.objects.filter(gym=gym).annotate(last_end=Max("memberships__end_date"))
    for offset, template in REMINDERS:
        for m in members.filter(last_end=today + timedelta(days=offset)):
            ms = m.current_membership()
            sent += notify_once(gym, m.email, template, today, m, name=m.name, plan=ms.plan.name, end=f"{ms.end_date:%d %b %Y}")
    return sent


def lead_jobs(gym, today):
    sent = 0
    open_early = Lead.objects.filter(gym=gym, status__in=[Lead.NEW, Lead.CONTACTED])
    for days in (1, 3, 7):
        for lead in open_early.filter(created_on=today - timedelta(days=days)):
            sent += notify_once(gym, lead.email, f"lead_day{days}", date.min, lead=lead, name=lead.name)
    for lead in Lead.objects.filter(gym=gym, status=Lead.TRIAL, trial_date=today + timedelta(days=1)):
        sent += notify_once(gym, lead.email, "trial_reminder", today, lead=lead, name=lead.name, date=f"{lead.trial_date:%d %b}")
    for lead in Lead.objects.filter(gym=gym, status=Lead.TRIAL, trial_date__lt=today):
        lead.status = Lead.TRIAL_DONE
        lead.save(update_fields=["status"])
        sent += notify_once(gym, lead.email, "trial_after", lead.trial_date, lead=lead, name=lead.name)
    return sent


DUES_DAYS = (3, 7)  # reminders this many days after the bill, if still unpaid


def dues_jobs(gym, today):
    """Unpaid bills get a reminder with the bill link on day 3 and day 7, unless the member promised a later date."""
    sent = 0
    unpaid = with_balance(Invoice.objects.filter(gym=gym, date__in=[today - timedelta(days=d) for d in DUES_DAYS]))
    for inv in unpaid.filter(balance_due__gt=0).select_related("member"):
        promise = inv.followups.exclude(promise_date=None).order_by("-created_at").values_list("promise_date", flat=True).first()
        if promise and promise >= today:
            continue
        m = inv.member
        sent += notify_once(gym, m.email, "dues", today, m, name=m.name, invoice=inv.number, balance=rupees(inv.balance_due),
                            bill=bill_link(inv))
    return sent


def retention_jobs(gym, today):
    sent = 0
    members = Member.objects.filter(gym=gym).annotate(last_end=Max("memberships__end_date"), last_seen=Max("attendance__date"))
    week_ago = today - timedelta(days=7)
    # only members who have checked in before, so gyms not using attendance don't spam everyone
    for m in members.filter(last_end__gte=today, last_seen=week_ago):
        sent += notify_once(gym, m.email, "absence", week_ago, m, name=m.name)
    for m in members.filter(last_end=today - timedelta(days=30)):
        sent += notify_once(gym, m.email, "winback", today, m, name=m.name)
    for m in members.filter(dob__month=today.month, dob__day=today.day, last_end__gte=today - timedelta(days=90)):
        sent += notify_once(gym, m.email, "birthday", today.replace(month=1, day=1), m, name=m.name)
    if gym.review_link:
        for m in members.filter(joined_on=today - timedelta(days=30), last_end__gte=today):
            sent += notify_once(gym, m.email, "review", date.min, m, name=m.name, link=gym.review_link)
    return sent


def owner_report(gym, today):
    d = build_dashboard(gym.id, today)
    y = d["collection_yesterday"]
    cash = y.get("cash", 0)
    online = sum(y.values()) - cash
    lines = [
        f"{gym.name} - report for {today:%d %b %Y}",
        f"Active: {d['members']['active']} | Expiring 7d: {d['members']['expiring']} | Expired: {d['members']['expired']}",
        f"Yesterday's collection: Rs {rupees(cash + online)} (cash {rupees(cash)}, online {rupees(online)})",
        f"New joins yesterday: {d['joins_yesterday']}",
        f"Pending dues: Rs {rupees(d['dues_total'])}",
    ]
    if d["expiring_list"]:
        lines.append("Expiring: " + ", ".join(f"{m['name']} ({m['last_end']:%d %b})" for m in d["expiring_list"][:10]))
    if d["top_defaulters"]:
        lines.append("Top dues: " + ", ".join(f"{t['name']} Rs {rupees(t['balance'])}" for t in d["top_defaulters"]))
    if d["at_risk"]:
        lines.append(f"At risk (not seen 7+ days): {d['at_risk']}")
    return "\n".join(lines)


def monthly_report(gym, today):
    end = today.replace(day=1) - timedelta(days=1)
    r = build_report(gym.id, end.replace(day=1), end)
    return "\n".join([
        f"{gym.name} - {end:%B %Y} summary",
        f"Joins: {r['joins']} | Renewals: {r['renewals']} | Not renewed: {r['churned']}",
        f"Collection: Rs {rupees(r['collection_total'])}",
        f"Expenses: Rs {rupees(r['expenses_total'])}",
        f"Profit: Rs {rupees(r['profit'])}",
        f"Pending dues now: Rs {rupees(r['dues_now'])}",
    ])


class Command(BaseCommand):
    help = "Send reminders, follow-ups, retention messages and owner reports."

    def handle(self, *args, **opts):
        today = date.today()
        for gym in Gym.objects.all():
            n = send_reminders(gym, today) + lead_jobs(gym, today) + retention_jobs(gym, today) + dues_jobs(gym, today)
            if gym.owner_email:
                notify_once(gym, gym.owner_email, "owner_report", today, body=owner_report(gym, today))
                if today.day == 1:
                    notify_once(gym, gym.owner_email, "monthly_report", today, body=monthly_report(gym, today))
            self.stdout.write(f"{gym.name}: {n} member/lead messages")
