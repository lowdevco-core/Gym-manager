from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings


def _f():
    return Fernet(settings.FIELD_ENCRYPTION_KEY.encode())


def seal(text):
    return _f().encrypt(text.encode()).decode() if text else ""


def unseal(token):
    if not token:
        return ""
    try:
        return _f().decrypt(token.encode()).decode()
    except InvalidToken:  # key changed: treat as not configured rather than crash every payment page
        return ""
