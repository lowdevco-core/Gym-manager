"""Creates a demo gym for local development. Login: owner / reception, password from DEMO_PASSWORD in .env."""
from datetime import date

from decouple import config
from django.core.management.base import BaseCommand

from core.models import Branch, Gym, User
from members.models import Plan, PlanPrice

PLANS = [  # name, kind, months, days, price in rupees
    ("Monthly", "membership", 1, 0, 1500),
    ("3 Months", "membership", 3, 0, 4500),
    ("6 Months", "membership", 6, 0, 8000),
    ("Yearly", "membership", 12, 0, 14000),
    ("Day Pass", "membership", 0, 1, 200),
    ("Locker", "addon", 0, 0, 300),
    ("Diet Plan", "addon", 0, 0, 1000),
]


class Command(BaseCommand):
    def handle(self, *args, **opts):
        if Gym.objects.filter(name="Demo Fitness").exists():
            self.stdout.write("Demo gym already exists.")
            return
        password = config("DEMO_PASSWORD", default="gymdemo123")
        gym = Gym.objects.create(name="Demo Fitness", address="MG Road, Kochi", phone="919800000000",
                                 owner_phone="919800000001", gst_registered=True, gstin="32ABCDE1234F1Z5",
                                 admission_fee=50000)
        branch = Branch.objects.create(gym=gym, name="Main", code="DF")
        for username, role in [("owner", User.OWNER), ("reception", User.RECEPTION)]:
            u = User(username=username, first_name=role.title(), gym=gym, branch=branch, role=role)
            u.set_password(password)
            u.save()
        for name, kind, months, days, price in PLANS:
            p = Plan.objects.create(gym=gym, name=name, kind=kind, months=months, days=days)
            PlanPrice.objects.create(plan=p, price=price * 100, effective_from=date(2020, 1, 1))
        self.stdout.write(self.style.SUCCESS("Demo gym created (users: owner, reception)."))
