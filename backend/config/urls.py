from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from billing import views as billing
from core import views as core
from crm import views as crm
from members import biometric
from members import views as members
from portal import views as portal

router = DefaultRouter()
router.register("branches", core.BranchViewSet)
router.register("staff", core.StaffViewSet)
router.register("audit", core.AuditLogViewSet)
router.register("messages", core.MessageLogViewSet)
router.register("plans", members.PlanViewSet)
router.register("members", members.MemberViewSet)
router.register("invoices", billing.InvoiceViewSet)
router.register("coupons", billing.CouponViewSet)
router.register("discount-requests", billing.DiscountRequestViewSet)
router.register("expenses", billing.ExpenseViewSet)
router.register("leads", crm.LeadViewSet)
router.register("devices", members.BiometricDeviceViewSet)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("iclock/cdata", biometric.cdata),  # biometric machines call these exact paths
    path("iclock/getrequest", biometric.getrequest),
    path("api/auth/me/", core.me),
    path("api/auth/gym/<str:uid>/", core.gym_public_info),
    path("api/auth/login/", core.login_view),
    path("api/auth/logout/", core.logout_view),
    path("api/auth/signup/", core.signup),
    path("api/auth/forgot/", core.forgot_password),
    path("api/auth/reset/", core.reset_password),
    path("api/push/key/", core.push_key),
    path("api/push/subscribe/", core.push_subscribe),
    path("api/gym/", core.gym_settings),
    path("api/gym/test-email/", core.test_email),
    path("api/dues/", billing.dues),
    path("api/payments/", billing.payments_list),
    path("api/cash-closing/", billing.cash_closing),
    path("api/dashboard/", billing.dashboard),
    path("api/nav-counts/", billing.nav_counts),
    path("api/reports/", billing.report),
    path("api/reports/gst/", billing.gst_export),
    path("api/exports/dues/", billing.dues_export),
    path("api/exports/invoices/", billing.invoices_export),
    path("api/exports/expenses/", billing.expenses_export),
    path("api/checkin/", members.checkin),
    path("api/attendance/today/", members.attendance_today),
    path("api/public/leads/<str:token>/", crm.public_lead),
    path("api/public/bills/<str:token>/", billing.public_bill),
    path("api/public/bills/<str:token>/pdf/", billing.public_bill_pdf),
    path("api/webhooks/razorpay/<int:gym_id>/", billing.razorpay_webhook),
    path("api/m/login/", portal.login),
    path("api/m/logout/", portal.logout),
    path("api/m/me/", portal.me),
    path("api/m/invoices/<int:pk>/", portal.invoice),
    path("api/m/invoices/<int:pk>/pdf/", portal.invoice_pdf_view),
    path("api/m/progress/", portal.progress),
    path("api/m/pay/", portal.pay),
    path("api/m/renew/", portal.renew),
    path("api/m/push/", portal.push_subscribe),
    path("api/", include(router.urls)),
] + static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)  # dev only; nginx serves /media in production
