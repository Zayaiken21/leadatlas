"""Exports. A source-data field is included only if every exported record's source licenses it."""
from __future__ import annotations

import csv
import io
import json
from datetime import datetime

from .sources.base import REGISTRY

DEFAULT_FIELDS = [
    "name", "category", "country", "region", "city", "address", "phone", "email", "website",
    "latitude", "longitude", "source", "source_id", "activity_status", "activity_confidence",
    "website_status", "opportunity_score", "lead_status", "source_retrieved_at",
]
# Fields that come from an external provider and are subject to its licence.
SOURCE_DATA_FIELDS = frozenset(
    {"name", "address", "city", "region", "country", "phone", "email", "website", "latitude", "longitude"}
)


def _cell(row, column: str):
    value = getattr(row, column, None)
    return value.isoformat() if isinstance(value, datetime) else value


def export_businesses(rows, fmt: str, fields: list[str] | None = None) -> tuple[str, str]:
    requested = list(fields or DEFAULT_FIELDS)
    permitted = set(requested)
    attributions: set[str] = set()

    for source in {row.source for row in rows}:
        adapter = REGISTRY.get(source)
        allowed = adapter.export_fields if adapter else frozenset()
        permitted -= {f for f in SOURCE_DATA_FIELDS if f in requested and f not in allowed}
        if adapter:
            attributions.add(adapter.attribution)

    columns = [f for f in requested if f in permitted]
    records = [{c: _cell(row, c) for c in columns} for row in rows]

    if fmt == "json":
        body = json.dumps(
            {"attribution": sorted(attributions), "fields": columns, "records": records},
            ensure_ascii=False, indent=2, default=str,
        )
        return "application/json", body
    if fmt == "csv":
        buffer = io.StringIO()
        for attribution in sorted(attributions):
            buffer.write(f"# Attribution: {attribution}\n")
        writer = csv.DictWriter(buffer, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(records)
        return "text/csv; charset=utf-8", buffer.getvalue()
    raise ValueError(f"Unsupported export format: {fmt}")
