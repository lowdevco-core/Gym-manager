from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import AuditLog, Branch, Gym, MessageLog, User


@admin.register(User)
class StaffAdmin(UserAdmin):
    fieldsets = UserAdmin.fieldsets + (("Gym", {"fields": ("gym", "branch", "role", "phone")}),)
    list_display = ["username", "gym", "role", "is_active"]


admin.site.register([Gym, Branch])
admin.site.register([AuditLog, MessageLog], list_display=["created_at", "gym", "__str__"])
