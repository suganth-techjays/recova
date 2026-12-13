from django.urls import path

from . import views

urlpatterns = [
    path("overview/", views.overview),
    path("borrowers/", views.borrowers),
    path("borrowers/upload_csv/", views.upload_csv),
    path("borrowers/<int:pk>/", views.borrower_detail),
    path("calls/", views.calls),
    path("calls/<int:pk>/", views.call_detail),
    path("calls/<int:pk>/cancel/", views.call_cancel),
    path("calls/<int:pk>/hangup/", views.call_hangup),
    path("calls/<int:pk>/rerun_qa/", views.call_rerun_qa),
    path("plans/", views.plans),
    path("plans/<int:pk>/", views.plan_detail),
    path("plans/<int:pk>/launch/", views.plan_launch),
    path("policy/", views.policy_view),
    path("disputes/", views.disputes),
    path("payment-plans/", views.payment_plans),
    path("promises/", views.promises),
    path("compliance/", views.compliance),
    path("connectors/", views.connectors),
    path("connectors/<int:pk>/sync/", views.connector_sync),
    path("handoffs/", views.handoffs),
    path("handoffs/<int:pk>/decide/", views.handoff_decide),
    path("knowledge/", views.knowledge),
    path("impact/", views.impact),
    path("insights/", views.insights),
    path("demo/reset/", views.demo_reset),
]
