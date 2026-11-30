from django.contrib import admin

from .models import Member, Membership, Plan, PlanPrice

admin.site.register([Plan, PlanPrice, Membership])
admin.site.register(Member, search_fields=["name", "phone", "code"], list_display=["code", "name", "phone", "gym"])
