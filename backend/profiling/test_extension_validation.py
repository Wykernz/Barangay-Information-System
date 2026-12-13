
import pytest

from .models import FormField
from .services import ProfileValidationError, validate_profile_values


@pytest.mark.parametrize(
    "data_type",
    [
        FormField.DataType.TEXT,
        FormField.DataType.LONG_TEXT,
        FormField.DataType.INTEGER,
        FormField.DataType.DECIMAL,
        FormField.DataType.BOOLEAN,
        FormField.DataType.DATE,
        FormField.DataType.CHOICE,
    ],
)
def test_optional_scalar_fields_reject_empty_lists(data_type):
    field = FormField(
        key="sample",
        data_type=data_type,
        required=False,
        options=["A", "B"],
    )

    with pytest.raises(ProfileValidationError) as error:
        validate_profile_values([field], {"sample": []})

    assert "sample" in error.value.errors


def test_optional_multi_choice_accepts_empty_list():
    field = FormField(
        key="sample",
        data_type=FormField.DataType.MULTI_CHOICE,
        required=False,
        options=["A", "B"],
    )

    assert validate_profile_values(
        [field], {"sample": []}
    ) == {"sample": []}


def test_required_multi_choice_rejects_empty_list():
    field = FormField(
        key="sample",
        data_type=FormField.DataType.MULTI_CHOICE,
        required=True,
        options=["A", "B"],
    )

    with pytest.raises(ProfileValidationError) as error:
        validate_profile_values([field], {"sample": []})

    assert error.value.errors["sample"] == "This field is required."


@pytest.mark.parametrize("value", [None, "example", 123, []])
def test_unsupported_field_type_is_rejected(value):
    field = FormField(
        key="sample",
        data_type="unsupported",
        required=False,
    )

    with pytest.raises(ProfileValidationError) as error:
        validate_profile_values([field], {"sample": value})

    assert error.value.errors["sample"] == (
        "This field has an unsupported data type."
    )


@pytest.mark.parametrize(
    "data_type,value",
    [
        (FormField.DataType.INTEGER, 0),
        (FormField.DataType.INTEGER, -5),
        (FormField.DataType.DECIMAL, "0.00"),
        (FormField.DataType.BOOLEAN, False),
        (FormField.DataType.BOOLEAN, True),
        (FormField.DataType.TEXT, "Valid text"),
        (FormField.DataType.LONG_TEXT, "Valid long text"),
        (FormField.DataType.DATE, "2000-06-15"),
        (FormField.DataType.CHOICE, "A"),
        (FormField.DataType.MULTI_CHOICE, ["A", "B"]),
    ],
)
def test_valid_extension_values_remain_accepted(data_type, value):
    field = FormField(
        key="sample",
        data_type=data_type,
        required=True,
        options=["A", "B"],
    )

    assert validate_profile_values(
        [field], {"sample": value}
    ) == {"sample": value}


@pytest.mark.parametrize("value", [None, "", "   "])
def test_optional_fields_preserve_existing_missing_value_behavior(value):
    field = FormField(
        key="sample",
        data_type=FormField.DataType.INTEGER,
        required=False,
    )

    assert validate_profile_values(
        [field], {"sample": value}
    ) == {"sample": value}


def test_optional_field_can_be_omitted():
    field = FormField(
        key="sample",
        data_type=FormField.DataType.INTEGER,
        required=False,
    )

    assert validate_profile_values([field], {}) == {}


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-Infinity", True])
def test_decimal_rejects_non_finite_and_boolean_values(value):
    field = FormField(
        key="sample",
        data_type=FormField.DataType.DECIMAL,
        required=True,
    )

    with pytest.raises(ProfileValidationError) as error:
        validate_profile_values([field], {"sample": value})

    assert "sample" in error.value.errors
