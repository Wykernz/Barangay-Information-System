from io import BytesIO
from unittest.mock import patch

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

from profiling.models import Resident, ResidentRevision
from profiling.photos import resident_photo_storage
from profiling.serializers import ResidentSerializer
from profiling.test_resident_lifecycle import (
    RESIDENTS_URL,
    audit_count,
    resident_url,
    revision_count,
)
from profiling.test_resident_lifecycle import (
    actor as actor,
)
from profiling.test_resident_lifecycle import (
    client as client,
)
from profiling.test_resident_lifecycle import (
    definition as definition,
)
from profiling.test_resident_lifecycle import (
    resident as resident,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def private_storage(settings, tmp_path):
    settings.PRIVATE_MEDIA_ROOT = tmp_path / "private-media"
    return settings.PRIVATE_MEDIA_ROOT


def make_photo(color="blue"):
    buffer = BytesIO()
    Image.new("RGB", (24, 20), color).save(
        buffer,
        format="PNG",
    )

    return SimpleUploadedFile(
        "synthetic-photo.png",
        buffer.getvalue(),
        content_type="image/png",
    )


def stored_files(root):
    return {path.relative_to(root).as_posix() for path in root.rglob("*") if path.is_file()}


def resident_state(resident):
    return Resident.objects.filter(pk=resident.pk).values().get()


def revision_state(resident):
    return list(ResidentRevision.objects.filter(resident=resident).order_by("pk").values())


def install_original_photo(client, resident, private_storage):
    response = client.patch(
        resident_url(resident),
        {"photo": make_photo("blue")},
        format="multipart",
    )

    assert response.status_code == 200, response.data

    resident.refresh_from_db()

    name = resident.photo.name
    assert name
    assert stored_files(private_storage) == {name}

    with resident_photo_storage().open(name, "rb") as image:
        content = image.read()

    return name, content


def test_revision_failure_removes_new_photo(
    client,
    resident,
    private_storage,
):
    original_name, original_content = install_original_photo(
        client,
        resident,
        private_storage,
    )

    before = resident_state(resident)
    revisions = revision_state(resident)
    audits = audit_count(resident)

    def fail_revision(*args, **kwargs):
        assert len(stored_files(private_storage)) == 2
        raise RuntimeError("Synthetic revision failure")

    with patch(
        "profiling.resident_records.ResidentRevision.objects.create",
        side_effect=fail_revision,
    ):
        with pytest.raises(
            RuntimeError,
            match="Synthetic revision failure",
        ):
            client.patch(
                resident_url(resident),
                {
                    "given_name": "Changed",
                    "photo": make_photo("red"),
                },
                format="multipart",
            )

    assert resident_state(resident) == before
    assert revision_state(resident) == revisions
    assert audit_count(resident) == audits

    assert stored_files(private_storage) == {original_name}

    with resident_photo_storage().open(original_name, "rb") as image:
        assert image.read() == original_content


def test_update_response_failure_compensates_new_photo(
    client,
    resident,
    private_storage,
):
    original_name, original_content = install_original_photo(
        client,
        resident,
        private_storage,
    )

    before = resident_state(resident)
    revisions = revision_state(resident)
    audits = audit_count(resident)

    def fail_representation(serializer, instance):
        assert instance.photo.name != original_name
        assert len(stored_files(private_storage)) == 2
        assert revision_count(resident) == len(revisions) + 1
        assert audit_count(resident) == audits + 1

        raise RuntimeError("Synthetic response failure")

    with patch.object(
        ResidentSerializer,
        "to_representation",
        autospec=True,
        side_effect=fail_representation,
    ):
        with pytest.raises(
            RuntimeError,
            match="Synthetic response failure",
        ):
            client.patch(
                resident_url(resident),
                {
                    "given_name": "Changed",
                    "photo": make_photo("red"),
                },
                format="multipart",
            )

    assert resident_state(resident) == before
    assert revision_state(resident) == revisions
    assert audit_count(resident) == audits

    assert stored_files(private_storage) == {original_name}

    with resident_photo_storage().open(original_name, "rb") as image:
        assert image.read() == original_content


def test_successful_replacement_preserves_historical_photo(
    client,
    resident,
    private_storage,
):
    original_name, original_content = install_original_photo(
        client,
        resident,
        private_storage,
    )

    revisions = revision_count(resident)
    audits = audit_count(resident)

    response = client.patch(
        resident_url(resident),
        {"photo": make_photo("red")},
        format="multipart",
    )

    assert response.status_code == 200, response.data

    resident.refresh_from_db()

    replacement_name = resident.photo.name

    assert replacement_name
    assert replacement_name != original_name

    assert stored_files(private_storage) == {
        original_name,
        replacement_name,
    }

    assert revision_count(resident) == revisions + 1
    assert audit_count(resident) == audits + 1

    snapshots = list(
        ResidentRevision.objects.filter(resident=resident).values_list("snapshot", flat=True)
    )

    assert original_name in {snapshot["photo"] for snapshot in snapshots}

    assert replacement_name in {snapshot["photo"] for snapshot in snapshots}

    with resident_photo_storage().open(original_name, "rb") as image:
        assert image.read() == original_content

    with resident_photo_storage().open(replacement_name, "rb") as image:
        assert image.read() != original_content


def test_registration_response_failure_removes_new_photo(
    client,
    definition,
    private_storage,
):
    from audit.models import AuditEvent

    residents_before = Resident.objects.count()
    revisions_before = ResidentRevision.objects.count()
    audits_before = AuditEvent.objects.filter(
        target_type="profiling.resident",
    ).count()

    def fail_representation(serializer, instance):
        assert instance.photo.name
        assert len(stored_files(private_storage)) == 1
        assert Resident.objects.count() == residents_before + 1
        assert ResidentRevision.objects.count() == revisions_before + 1

        raise RuntimeError("Synthetic registration response failure")

    with patch.object(
        ResidentSerializer,
        "to_representation",
        autospec=True,
        side_effect=fail_representation,
    ):
        with pytest.raises(
            RuntimeError,
            match="Synthetic registration response failure",
        ):
            client.post(
                RESIDENTS_URL,
                {
                    "given_name": "Synthetic",
                    "family_name": "Photo Rollback",
                    "birth_date": "2000-06-15",
                    "form_definition": str(definition.pk),
                    "residency_classification": "Resident",
                    "photo": make_photo(),
                },
                format="multipart",
            )

    assert Resident.objects.count() == residents_before
    assert ResidentRevision.objects.count() == revisions_before

    assert (
        AuditEvent.objects.filter(
            target_type="profiling.resident",
        ).count()
        == audits_before
    )

    assert stored_files(private_storage) == set()
