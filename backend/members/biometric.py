"""ZKTeco / eSSL "ADMS" push protocol (Menu > Comm > Cloud Server Setting on the machine).

The machine calls us over plain HTTP:
  GET  /iclock/cdata?SN=<serial>&options=all      handshake, we reply with upload settings
  POST /iclock/cdata?SN=<serial>&table=ATTLOG     punches, one per line: PIN<TAB>YYYY-MM-DD HH:MM:SS<TAB>...
  GET  /iclock/getrequest?SN=<serial>             "any commands for me?", we have none
Only machines the owner registered (by serial number) are accepted.
The machine still opens the door for expired members (we only see the punch afterwards), so the desk gets a push
notification on the first refused punch of the day and can stop them.
shortcut: no hard blocking; pushing "disable user" commands needs testing per firmware, since a wrong USERINFO
          command can save garbled users or wipe fingerprints. Build it against a real machine when a gym asks.
"""
from datetime import datetime

from django.db.models import F
from django.http import HttpResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from core.push import notify_staff

from .models import BiometricDevice, Member
from .services import check_in


def _device(request):
    sn = (request.GET.get("SN") or "").strip()
    dev = BiometricDevice.objects.filter(serial=sn, is_active=True).select_related("gym").first() if sn else None
    if dev:
        dev.last_seen = timezone.now()
        dev.last_ip = request.META.get("REMOTE_ADDR")
        dev.save(update_fields=["last_seen", "last_ip"])
    return dev


def parse_attlog(body):
    """'121\\t2026-12-01 09:28:03\\t0\\t1...' lines -> [(pin, datetime)], skipping lines that don't parse."""
    out = []
    for line in body.splitlines():
        parts = line.strip().split("\t")
        if len(parts) < 2 or not parts[0].strip():
            continue
        try:
            out.append((parts[0].strip(), datetime.strptime(parts[1].strip(), "%Y-%m-%d %H:%M:%S")))
        except ValueError:
            continue
    return out


@csrf_exempt
def cdata(request):
    dev = _device(request)
    if not dev:
        return HttpResponse("Unknown device", status=403, content_type="text/plain")
    if request.method == "GET":
        sn = dev.serial
        return HttpResponse(
            f"GET OPTION FROM: {sn}\nATTLOGStamp=None\nOPERLOGStamp=9999\nATTPHOTOStamp=None\nErrorDelay=30\nDelay=10\n"
            "TransTimes=00:00;14:05\nTransInterval=1\nTransFlag=TransData AttLog\nRealtime=1\nEncrypt=None\n",
            content_type="text/plain")
    if request.GET.get("table") != "ATTLOG":
        return HttpResponse("OK", content_type="text/plain")  # user/operation logs: acknowledge and ignore
    punches = parse_attlog(request.body.decode("utf-8", "replace"))
    members = {m.biometric_id: m for m in Member.objects.filter(gym=dev.gym, biometric_id__in={p for p, _ in punches})}
    today = timezone.localdate()
    for pin, when in punches:
        if pin in members:
            a, created = check_in(members[pin], today=when.date(), at=timezone.make_aware(when), desk_branch=dev.branch)
            if created and not a.allowed and a.date == today:  # once per member per day; not for a late backlog upload
                reason = ", ".join(f.replace("_", " ") for f in a.flags) or "not allowed"
                notify_staff(dev.gym, f"Stop at the door: {members[pin].name}", f"{reason.capitalize()} - entered at {dev.name}")
    BiometricDevice.objects.filter(pk=dev.pk).update(punches=F("punches") + len(punches))
    return HttpResponse(f"OK: {len(punches)}", content_type="text/plain")


@csrf_exempt
def getrequest(request):
    if not _device(request):
        return HttpResponse("Unknown device", status=403, content_type="text/plain")
    return HttpResponse("OK", content_type="text/plain")
