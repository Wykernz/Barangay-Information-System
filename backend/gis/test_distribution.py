"""Synthetic recorded-label aggregation without a database."""

from gis.distribution import recorded_distribution


def test_recorded_distribution_merges_only_blank_and_whitespace_variants():
    assert recorded_distribution(
        [(" Purok 1 ", 2), ("Purok 1", 3), ("purok 1", 1), ("", 4), (None, 2)]
    ) == {"Not recorded": 6, "Purok 1": 5, "purok 1": 1}


def test_empty_distribution_does_not_fabricate_a_purok():
    assert recorded_distribution([]) == {}
