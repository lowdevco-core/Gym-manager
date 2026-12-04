from rest_framework.decorators import throttle_classes
from rest_framework.throttling import SimpleRateThrottle


class IPThrottle(SimpleRateThrottle):
    """Per client IP, logged in or not. Rates live in settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"].
    shortcut: counts live in the default per-process cache, so N gunicorn workers allow N x the rate;
    set CACHES to Redis when you run more than one worker/server."""

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


def throttle(scope):
    return throttle_classes([type(f"{scope}Throttle", (IPThrottle,), {"scope": scope})])
