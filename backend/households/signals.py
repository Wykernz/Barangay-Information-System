"""Keep the existing explicit barangay administrator role bundle current."""

from django.contrib.auth.management import create_permissions
from django.contrib.auth.models import Group, Permission
from django.db.models.signals import post_migrate
from django.dispatch import receiver


@receiver(post_migrate)
def grant_family_role_permissions(sender, using, **kwargs):
    if sender.label != "households":
        return
    create_permissions(sender, verbosity=0, using=using)
    group = Group.objects.using(using).filter(name="Barangay Administrators").first()
    if group:
        group.permissions.add(
            *Permission.objects.using(using).filter(
                content_type__app_label="households",
                content_type__model="family",
                codename__in=("view_family", "add_family", "change_family"),
            )
        )
