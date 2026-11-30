from rest_framework.permissions import SAFE_METHODS, BasePermission


class IsGymStaff(BasePermission):
    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and u.gym_id)


class IsOwner(IsGymStaff):
    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.user.is_owner


class OwnerWritesOnly(IsGymStaff):
    """Any staff can read; only the owner can create/edit/delete."""

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return request.method in SAFE_METHODS or request.user.is_owner
