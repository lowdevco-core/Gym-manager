from django.contrib.auth import authenticate, login, logout
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import AuditLog, Branch, Gym, MessageLog, User
from .permissions import IsOwner, OwnerWritesOnly
from .services import audit


class GymScoped:
    """Every queryset is limited to the logged-in staff member's gym."""

    gym_field = "gym"

    def get_queryset(self):
        return super().get_queryset().filter(**{self.gym_field: self.request.user.gym_id})


class GymSerializer(serializers.ModelSerializer):
    class Meta:
        model = Gym
        exclude = ["created_at"]

    def validate_gstin(self, v):
        if v and len(v) != 15:
            raise serializers.ValidationError("GSTIN must be 15 characters.")
        return v.upper()


class BranchSerializer(serializers.ModelSerializer):
    class Meta:
        model = Branch
        fields = ["id", "name", "code", "address"]


class StaffSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, min_length=8)

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name", "phone", "role", "branch", "is_active", "password"]

    def validate_branch(self, b):
        if b and b.gym_id != self.context["request"].user.gym_id:
            raise serializers.ValidationError("Unknown branch.")
        return b

    def create(self, data):
        pw = data.pop("password", None)
        if not pw:
            raise serializers.ValidationError({"password": "Required for new staff."})
        user = User(gym_id=self.context["request"].user.gym_id, **data)
        user.set_password(pw)
        user.save()
        return user

    def update(self, user, data):
        pw = data.pop("password", None)
        user = super().update(user, data)
        if pw:
            user.set_password(pw)
            user.save()
        return user


def me_payload(user):
    return {
        "id": user.id, "username": user.username, "name": user.get_full_name() or user.username,
        "role": user.role, "branch": user.branch_id,
        "gym": GymSerializer(user.gym).data if user.gym_id else None,
    }


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def me(request):
    if not request.user.is_authenticated or not request.user.gym_id:
        return Response({"user": None})
    return Response({"user": me_payload(request.user)})


@api_view(["POST"])
@permission_classes([AllowAny])
def login_view(request):
    user = authenticate(request, username=request.data.get("username"), password=request.data.get("password"))
    if not user or not user.gym_id:
        return Response({"detail": "Wrong username or password."}, status=400)
    login(request, user)
    return Response({"user": me_payload(user)})


@api_view(["POST"])
@permission_classes([AllowAny])
def logout_view(request):
    logout(request)
    return Response({"ok": True})


@api_view(["GET", "PATCH"])
@permission_classes([OwnerWritesOnly])
def gym_settings(request):
    gym = request.user.gym
    if request.method == "PATCH":
        s = GymSerializer(gym, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        audit(request.user, "gym.update", gym, fields=list(request.data.keys()))
    return Response(GymSerializer(gym).data)


class BranchViewSet(GymScoped, viewsets.ModelViewSet):
    queryset = Branch.objects.all()
    serializer_class = BranchSerializer
    permission_classes = [OwnerWritesOnly]

    def perform_create(self, s):
        s.save(gym_id=self.request.user.gym_id)


class StaffViewSet(GymScoped, mixins.ListModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = User.objects.order_by("username")
    serializer_class = StaffSerializer
    permission_classes = [IsOwner]

    def perform_create(self, s):
        audit(self.request.user, "staff.create", s.save())

    def perform_update(self, s):
        audit(self.request.user, "staff.update", s.save(), fields=[k for k in self.request.data if k != "password"])


class AuditLogViewSet(GymScoped, viewsets.ReadOnlyModelViewSet):
    queryset = AuditLog.objects.select_related("user")
    permission_classes = [IsOwner]

    class serializer_class(serializers.ModelSerializer):
        user = serializers.CharField(source="user.username", default=None)

        class Meta:
            model = AuditLog
            fields = ["id", "user", "action", "object_type", "object_id", "details", "created_at"]


class MessageLogViewSet(GymScoped, viewsets.ReadOnlyModelViewSet):
    queryset = MessageLog.objects.all()

    class serializer_class(serializers.ModelSerializer):
        class Meta:
            model = MessageLog
            fields = ["id", "member", "phone", "template", "body", "status", "error", "created_at"]
