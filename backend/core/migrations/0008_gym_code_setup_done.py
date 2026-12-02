import re

from django.db import migrations, models


def code_for(name, taken):
    base = (re.sub(r"[^A-Z0-9]", "", name.upper()) or "GYM")[:8].ljust(3, "X")
    code, n = base, 1
    while code in taken:
        n += 1
        code = f"{base[:8 - len(str(n))]}{n}"
    return code


def forwards(apps, schema_editor):
    Gym = apps.get_model("core", "Gym")
    User = apps.get_model("core", "User")
    taken = set()
    for g in Gym.objects.order_by("id"):
        g.code = code_for(g.name, taken)
        taken.add(g.code)
        g.setup_done = True  # gyms that exist already were set up by hand
        g.save(update_fields=["code", "setup_done"])
        for u in User.objects.filter(gym=g):
            if not u.username.startswith(g.code.lower() + "."):
                u.username = f"{g.code.lower()}.{u.username.lower()}"
                u.save(update_fields=["username"])


def backwards(apps, schema_editor):
    User = apps.get_model("core", "User")
    for u in User.objects.exclude(gym=None):
        if "." in u.username:
            u.username = u.username.split(".", 1)[1]
            u.save(update_fields=["username"])


class Migration(migrations.Migration):
    dependencies = [("core", "0007_gym_whatsapp_click_to_send_messagelog_channel")]

    operations = [
        migrations.AddField("gym", "code", models.CharField(max_length=12, null=True)),
        migrations.AddField("gym", "setup_done", models.BooleanField(default=False, help_text="Owner finished the setup wizard")),
        migrations.RunPython(forwards, backwards),
        migrations.AlterField("gym", "code", models.CharField(max_length=12, unique=True, help_text="Gym ID staff type at login, e.g. FITZONE")),
    ]
