"""Daily jobs: expiry reminders (2 days before, on the day, 3 days after) and the owner's report.

Run once a day, e.g. cron / n8n "Execute Command" at 7:00:  python manage.py run_daily
"""
from datetime import date, timedelta

from django.core.management.base import BaseCommand
from django.db.models import Max

from core.models import Gym, MessageLog
from core.services import rupees, send_whatsapp
from members.models import Member

from billing.views import build_dashboard

REMINDERS = [(2, "expiry_before"), (0, "expiry_today"), (-3, "expiry_after")]


def send_reminders(gym, today):
    sent = 0
    members = Member.objects.filter(gym=gym).annotate(last_end=Max("memberships__end_date"))
    for offset, template in REMINDERS:
        for m in members.filter(last_end=today + timedelta(days=offset)):
            # a re-run on the same day must not message twice
            if MessageLog.objects.filter(member=m, template=template, created_at__date=today).exists():
                continue
            ms = m.current_membership()
            send_whatsapp(gym, m.phone, template, m, name=m.name, plan=ms.plan.name, end=f"{ms.end_date:%d %b %Y}")
            sent += 1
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
    return "\n".join(lines)


class Command(BaseCommand):
    help = "Send expiry reminders and the owner's daily WhatsApp report."

    def handle(self, *args, **opts):
        today = date.today()
        for gym in Gym.objects.all():
            n = send_reminders(gym, today)
            if gym.owner_phone and not MessageLog.objects.filter(gym=gym, template="owner_report", created_at__date=today).exists():
                send_whatsapp(gym, gym.owner_phone, "owner_report", body=owner_report(gym, today))
            self.stdout.write(f"{gym.name}: {n} reminders")
