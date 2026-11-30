import logging

from django.conf import settings

from .models import AuditLog, MessageLog

log = logging.getLogger(__name__)

TEMPLATES = {
    "welcome": "Hi {name}, welcome to {gym}! Your {plan} runs till {end}.{balance_line}",
    "receipt": "Hi {name}, we received Rs {amount} ({mode}) for invoice {invoice}. Balance: Rs {balance}.",
    "expiry_before": "Hi {name}, your {plan} at {gym} ends on {end}. Renew at the counter to keep training.",
    "expiry_today": "Hi {name}, your {plan} at {gym} ends today. Renew to continue.",
    "expiry_after": "Hi {name}, your {plan} at {gym} ended on {end}. We'd love to see you back!",
    "dues": "Hi {name}, a balance of Rs {balance} is pending on invoice {invoice} at {gym}.",
    "owner_report": "{body}",
}


def audit(user, action, obj, **details):
    AuditLog.objects.create(
        gym_id=user.gym_id, user=user, action=action,
        object_type=type(obj).__name__, object_id=str(obj.pk), details=details,
    )


def send_whatsapp(gym, phone, template, member=None, **params):
    body = TEMPLATES[template].format(gym=gym.name, **params)
    msg = MessageLog.objects.create(gym=gym, member=member, phone=phone, template=template, body=body)
    if not settings.WHATSAPP_ENABLED:
        log.info("WhatsApp (stub) to %s: %s", phone, body)
        return msg
    # shortcut: real sending not wired yet; plug the Meta Cloud API / BSP call here when an account exists
    msg.status, msg.error = "failed", "WhatsApp sending not implemented"
    msg.save(update_fields=["status", "error"])
    return msg


def rupees(paise):
    return f"{paise / 100:,.2f}"
