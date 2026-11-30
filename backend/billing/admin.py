from django.contrib import admin

from .models import CashClosing, CreditNote, Invoice, Payment


class ReadOnly(admin.ModelAdmin):
    """Financial records are view-only in admin too."""

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def has_add_permission(self, request):
        return False


for m in (Invoice, Payment, CreditNote):
    admin.site.register(m, ReadOnly)
admin.site.register(CashClosing)
