from rest_framework.permissions import SAFE_METHODS, BasePermission


class AnyStaff(BasePermission):
    """Signed-in staff of a gym, trainers included. Only for views with no money or admin data (check-in)."""

    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and u.gym_id)


class IsGymStaff(AnyStaff):
    """The default. Trainers are kept out of billing, dues, leads, reports and admin; a view opts them in with
    `trainer_ok = True` or `trainer_ok = {"list", "retrieve", ...}` (viewset actions)."""

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if request.user.role != request.user.TRAINER:
            return True
        ok = getattr(view, "trainer_ok", False)
        return ok is True or (bool(ok) and getattr(view, "action", None) in ok)


class IsOwner(IsGymStaff):
    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.user.is_owner


class OwnerWritesOnly(IsGymStaff):
    """Any (non-trainer) staff can read; only the owner can create/edit/delete."""

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return request.method in SAFE_METHODS or request.user.is_owner
