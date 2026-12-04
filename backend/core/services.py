import logging
from email.utils import formataddr
from urllib.parse import urlencode

from django.conf import settings
from django.core import signing
from django.core.mail import EmailMultiAlternatives, get_connection
from django.db import transaction
from django.template.loader import render_to_string

from .crypto import unseal
from .models import AuditLog, MessageLog
from .push import notify_member

log = logging.getLogger(__name__)

# template -> (subject, body). {gym} is always available.
TEMPLATES = {
    "welcome": ("Welcome to {gym}!", "Hi {name},\n\nWelcome to {gym}! Your {plan} runs till {end}.{balance_line}\n\nSee you at the gym!"),
    "invoice": ("Invoice {invoice} from {gym}", "Hi {name},\n\nYour invoice {invoice} for Rs {total} is ready.\nBalance due: Rs {balance}.\n\nView or download your bill: {bill}\n\nThank you!"),
    "receipt": ("Payment received - {invoice}", "Hi {name},\n\nWe received Rs {amount} ({mode}) for invoice {invoice}.\nBalance: Rs {balance}.\n\nView or download your bill: {bill}\n\nThank you!"),
    "dues": ("Payment reminder - {invoice}", "Hi {name},\n\nA balance of Rs {balance} is pending on invoice {invoice} at {gym}.\nView your bill: {bill}\n\nThank you!"),
    "expiry_before": ("Your {gym} membership ends on {end}", "Hi {name},\n\nYour {plan} at {gym} ends on {end}. Renew at the counter to keep training without a break."),
    "expiry_today": ("Your {gym} membership ends today", "Hi {name},\n\nYour {plan} at {gym} ends today. Renew to continue."),
    "expiry_after": ("We miss you at {gym}", "Hi {name},\n\nYour {plan} at {gym} ended on {end}. We'd love to see you back!"),
    "owner_report": ("{gym} daily report", "{body}"),
    "monthly_report": ("{gym} monthly summary", "{body}"),
    "lead_welcome": ("Your free trial at {gym}", "Hi {name},\n\nThanks for your interest in {gym}! Come in for a FREE trial session. Just reply with a day that suits you."),
    "lead_day1": ("Shall we book your free trial?", "Hi {name},\n\nThis is {gym}. Shall we book your free trial session this week? Reply with a day and time."),
    "lead_day3": ("Your free trial is waiting", "Hi {name},\n\nYour free trial at {gym} is still waiting for you. Reply with a time and we'll set it up."),
    "lead_day7": ("Last reminder: your free trial at {gym}", "Hi {name},\n\nLast reminder from {gym}: your free trial offer is still open. We'd love to help you start!"),
    "trial_reminder": ("See you tomorrow at {gym}", "Hi {name},\n\nSee you tomorrow ({date}) for your free trial at {gym}!"),
    "trial_after": ("Ready to join {gym}?", "Hi {name},\n\nHope you enjoyed your trial at {gym}! Ready to join? Reply and we'll get you started."),
    "absence": ("We miss you at {gym}", "Hi {name},\n\nIt's been a week since your last visit. Come back and keep the streak going!"),
    "winback": ("Come back to {gym}", "Hi {name},\n\nIt's been a month since your {gym} membership ended. Come back this week for a special comeback offer!"),
    "birthday": ("Happy birthday from {gym}!", "Happy birthday {name}!\n\nEveryone at {gym} wishes you a great year. Ask at the desk for your birthday treat."),
    "review": ("How are we doing?", "Hi {name},\n\nYou've been with {gym} for a month! Could you leave us a quick review?\n{link}"),
    "password_reset": ("Reset your Gymora password", "Hi {name},\n\nSomeone asked to reset the password for your {gym} login (username: {username}).\nSet a new one here (valid for 3 days): {link}\n\nIf this wasn't you, ignore this email; your password stays the same."),
    "app_link": ("Your {gym} member app", "Hi {name},\n\nHere is your {gym} member app: {link}\n\nKeep this link private; it signs you in."),
    "test": ("Test email from {gym}", "This is a test. If you can read it, {gym}'s email is set up correctly."),
}
SMTP_PORTS = {25, 465, 587, 2525}  # owner-entered host: only allow mail ports, not arbitrary internal services

EMAIL_BADGES = {
    "welcome": "Welcome",
    "invoice": "Invoice",
    "receipt": "Receipt",
    "dues": "Payment Reminder",
    "app_link": "Member App",
    "password_reset": "Password Reset",
    "test": "Test Email",
    "owner_report": "Daily Report",
    "monthly_report": "Monthly Summary",
}


def render_email_html(gym, subject, body, template="", params=None):
    params = params or {}
    cta_url = params.get("bill") or params.get("link") or ""
    cta_label = {
        "app_link": "Open Member App",
        "password_reset": "Reset Password",
        "dues": "View & Pay Bill",
        "review": "Leave a Review",
    }.get(template, "Open Link")
    # Drop raw URL line from HTML paragraphs if shown as a primary CTA button
    cleaned = body.replace(cta_url, "").strip() if cta_url else body
    paragraphs = [p.strip() for p in cleaned.split("\n\n") if p.strip()]
    return render_to_string("core/email.html", {
        "gym": gym,
        "subject": subject,
        "paragraphs": paragraphs,
        "cta_url": cta_url,
        "cta_label": cta_label,
        "badge": EMAIL_BADGES.get(template, ""),
    })


def audit(user, action, obj, **details):
    AuditLog.objects.create(
        gym_id=user.gym_id, user=user, action=action,
        object_type=type(obj).__name__, object_id=str(obj.pk), details=details,
    )


def mail_route(gym):
    """(connection, from, reply_to): the gym's own mailbox if connected, else the platform's on the gym's behalf."""
    if gym.smtp_host:
        smtp_user = gym.smtp_user.strip()
        smtp_from = (gym.smtp_from or smtp_user).strip()
        conn = get_connection(
            "django.core.mail.backends.smtp.EmailBackend", host=gym.smtp_host.strip(), port=gym.smtp_port,
            username=smtp_user, password=unseal(gym.smtp_password), use_tls=gym.smtp_security == "tls",
            use_ssl=gym.smtp_security == "ssl", timeout=15,
        )
        return conn, formataddr((gym.name, smtp_from)), []
    return get_connection(), formataddr((gym.name, settings.DEFAULT_FROM_EMAIL)), [gym.email] if gym.email else []


def deliver(msg, html=None, body=None):
    """`body` overrides the logged text, e.g. when the log is redacted."""
    conn, sender, reply_to = mail_route(msg.gym)
    email = EmailMultiAlternatives(msg.subject, body or msg.body, sender, [msg.to], reply_to=reply_to, connection=conn)
    if html:
        email.attach_alternative(html, "text/html")
    try:
        email.send()
        if not msg.gym.smtp_host and settings.EMAIL_BACKEND.endswith("console.EmailBackend"):
            msg.status = "skipped"
            msg.error = "SMTP not configured (printed to dev console only). Connect Gmail/SMTP in Settings → Email."
        else:
            msg.status, msg.error = "sent", ""
    except Exception as e:  # bad SMTP settings or mail server down: record it for the owner, never break billing
        log.warning("Email %s to %s failed: %s", msg.template, msg.to, e)
        msg.status, msg.error = "failed", str(e)[:500]
    msg.save(update_fields=["status", "error"])
    return msg


def send_email(gym, to, template, member=None, lead=None, html=None, **params):
    """Logs the message, then sends it once the current transaction commits (so a rolled-back bill sends nothing).
    shortcut: sends inside the web request; move to a background worker if mail servers get slow or volume grows."""
    subject, body = (t.format(gym=gym.name, **params) for t in TEMPLATES[template])
    if html is None:
        html = render_email_html(gym, subject, body, template=template, params=params)
    # sign-in links log in as the member, and staff can read the log: keep them out of it
    logged = body.replace(params["link"], "[private link]") if template in PRIVATE_LINKS else body
    msg = MessageLog.objects.create(gym=gym, member=member, lead=lead, to=to or "", template=template, subject=subject,
                                    body=logged, status="queued" if to else "skipped",
                                    error="" if to else "No email address on file")
    if to:
        transaction.on_commit(lambda: deliver(msg, html, body))
    queue_whatsapp(gym, template, member, lead, subject, body)
    if member and template not in NO_WHATSAPP:  # every member reminder/bill also goes to their phone, if they allowed it
        notify_member(member, subject, body)
    return msg


PRIVATE_LINKS = {"app_link", "password_reset"}  # links that sign someone in: staff can read the log, so never store them
NO_WHATSAPP = PRIVATE_LINKS | {"test"}


def queue_whatsapp(gym, template, member, lead, subject, body):
    """Click-to-send: staff open WhatsApp with this text ready and tap Send from the gym's own number. No Meta fees."""
    person = member or lead
    if not gym.whatsapp_click_to_send or template in NO_WHATSAPP or not person:
        return None
    return MessageLog.objects.create(gym=gym, member=member, lead=lead, channel="whatsapp", to=person.phone,
                                     template=template, subject=subject, body=body,
                                     status="to_send" if person.phone else "skipped")


def wa_link(phone, text):
    return f"https://wa.me/{phone}?{urlencode({'text': text})}"


def bill_link(invoice):
    """Public, unguessable link to one bill, for members to view or print without logging in."""
    return f"{settings.APP_URL}/bill/{signing.dumps(invoice.pk, salt='bill')}"


def normalize_phone(v):
    """'98765 43210' -> '919876543210'; None if it isn't a usable mobile number."""
    v = "".join(c for c in str(v or "") if c.isdigit())
    if len(v) == 10:
        v = "91" + v
    return v if 11 <= len(v) <= 15 else None


def rupees(paise):
    return f"{paise / 100:,.2f}"
