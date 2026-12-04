"""Present recorded category counts without inferring geographic boundaries."""

from collections.abc import Iterable


def recorded_distribution(rows: Iterable[tuple[str | None, int]]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for raw_label, count in rows:
        label = raw_label.strip() if raw_label else ""
        label = label or "Not recorded"
        counts[label] = counts.get(label, 0) + count
    return dict(sorted(counts.items(), key=lambda item: item[0].casefold()))
