from pathlib import Path

import dj_database_url
from decouple import Csv, config

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = config("SECRET_KEY")
DEBUG = config("DEBUG", default=False, cast=bool)
ALLOWED_HOSTS = config("ALLOWED_HOSTS", default="localhost,127.0.0.1", cast=Csv())
CSRF_TRUSTED_ORIGINS = config("CSRF_TRUSTED_ORIGINS", default="http://localhost:5173", cast=Csv())
NGROK_DOMAINS = [".ngrok-free.dev", ".ngrok-free.app", ".ngrok.io", ".ngrok.app", ".ngrok.dev"]
if config("ALLOW_NGROK", default=True, cast=bool):
    ALLOWED_HOSTS = list(dict.fromkeys([*ALLOWED_HOSTS, *NGROK_DOMAINS]))
    CSRF_TRUSTED_ORIGINS = list(
        dict.fromkeys([*CSRF_TRUSTED_ORIGINS, *(f"https://*{d}" for d in NGROK_DOMAINS), *(f"http://*{d}" for d in NGROK_DOMAINS)])
    )

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "core",
    "members",
    "billing",
    "crm",
    "portal",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

# SQLite locally; set DATABASE_URL=postgres://... in production
DATABASES = {
    "default": dj_database_url.parse(
        config("DATABASE_URL", default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}")
    )
}

AUTH_USER_MODEL = "core.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-in"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "media/"
MEDIA_ROOT = BASE_DIR / "media"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["core.permissions.IsGymStaff"],
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
    # per client IP, on the public endpoints only (core/throttles.py)
    "DEFAULT_THROTTLE_RATES": {"login": "10/min", "reset": "5/hour", "signup": "5/hour", "lead": "60/min"},
    # how many proxies sit in front of Django: 1 behind nginx (which must send X-Forwarded-For), else every
    # visitor looks like nginx's IP and shares one limit. 0 = trust REMOTE_ADDR (dev, no proxy).
    "NUM_PROXIES": config("NUM_PROXIES", default=0, cast=int),
}

SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG

# HTTPS (production). nginx terminates TLS and must send "X-Forwarded-Proto $scheme".
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = config("SECURE_SSL_REDIRECT", default=not DEBUG, cast=bool)
SECURE_REDIRECT_EXEMPT = [r"^iclock/"]  # biometric machines can only speak plain HTTP
# Browsers refuse plain HTTP for this long once they've seen it. Start small (3600) on a new domain, raise once HTTPS is solid.
SECURE_HSTS_SECONDS = config("SECURE_HSTS_SECONDS", default=0 if DEBUG else 31536000, cast=int)
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"

# Errors: unhandled 500s are emailed to ADMINS (Django built-in, only when DEBUG is off). "Name <a@b.com>, ..."
ADMINS = [tuple(a.strip().rsplit(" ", 1)) if " " in a.strip() else ("Admin", a.strip()) for a in config("ADMINS", default="", cast=Csv()) if a.strip()]
SERVER_EMAIL = config("SERVER_EMAIL", default=config("DEFAULT_FROM_EMAIL", default="noreply@localhost"))
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "{asctime} {levelname} {name}: {message}", "style": "{"}},
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "plain"},  # systemd/docker collect stdout
        "mail_admins": {"class": "django.utils.log.AdminEmailHandler", "level": "ERROR",
                        "filters": ["require_debug_false"]},
    },
    "filters": {"require_debug_false": {"()": "django.utils.log.RequireDebugFalse"}},
    "root": {"handlers": ["console"], "level": config("LOG_LEVEL", default="INFO")},
    "loggers": {
        "django": {"handlers": ["console"], "level": "INFO", "propagate": False},
        "django.request": {"handlers": ["console", "mail_admins"], "level": "ERROR", "propagate": False},
        "django.security": {"handlers": ["console", "mail_admins"], "level": "ERROR", "propagate": False},
    },
}

# Integrations: empty values = stub mode (messages only logged)
# Platform mailbox: used for gyms that haven't connected their own. Console backend prints mail in dev.
EMAIL_BACKEND = config("EMAIL_BACKEND", default="django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = config("EMAIL_HOST", default="")
EMAIL_PORT = config("EMAIL_PORT", default=587, cast=int)
EMAIL_HOST_USER = config("EMAIL_HOST_USER", default="")
EMAIL_HOST_PASSWORD = config("EMAIL_HOST_PASSWORD", default="")
EMAIL_USE_TLS = config("EMAIL_USE_TLS", default=True, cast=bool)
EMAIL_TIMEOUT = 15
DEFAULT_FROM_EMAIL = config("DEFAULT_FROM_EMAIL", default="noreply@localhost")
# Razorpay keys are per gym (Settings > Payments), encrypted with this key
FIELD_ENCRYPTION_KEY = config("FIELD_ENCRYPTION_KEY")

# Public URL of the frontend, used in WhatsApp links (member app login)
APP_URL = config("APP_URL", default="http://localhost:5173")

# Address biometric machines push to (they usually can't do HTTPS). Blank = the host the owner is browsing from.
DEVICE_SERVER_HOST = config("DEVICE_SERVER_HOST", default="")
DEVICE_SERVER_PORT = config("DEVICE_SERVER_PORT", default="")

# Web Push (PWA notifications). Blank = off. Generate: python manage.py shell -v 0 -c "from core.push import new_vapid_key; print(new_vapid_key())"
VAPID_PRIVATE_KEY = config("VAPID_PRIVATE_KEY", default="")
VAPID_SUBJECT = config("VAPID_SUBJECT", default="mailto:admin@example.com")  # push services contact this if you misbehave
