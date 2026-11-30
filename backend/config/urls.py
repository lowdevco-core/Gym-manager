from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from billing import views as billing
from core import views as core
from members import views as members

router = DefaultRouter()
router.register("branches", core.BranchViewSet)
router.register("staff", core.StaffViewSet)
router.register("audit", core.AuditLogViewSet)
router.register("messages", core.MessageLogViewSet)
router.register("plans", members.PlanViewSet)
router.register("members", members.MemberViewSet)
router.register("invoices", billing.InvoiceViewSet)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/auth/me/", core.me),
    path("api/auth/login/", core.login_view),
    path("api/auth/logout/", core.logout_view),
    path("api/gym/", core.gym_settings),
    path("api/dues/", billing.dues),
    path("api/payments/", billing.payments_list),
    path("api/cash-closing/", billing.cash_closing),
    path("api/dashboard/", billing.dashboard),
    path("api/webhooks/razorpay/", billing.razorpay_webhook),
    path("api/", include(router.urls)),
]
