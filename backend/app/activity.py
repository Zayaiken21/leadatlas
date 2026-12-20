"""Business activity classification. Activity is kept separate from website quality.

A missing or unreachable website is never treated as evidence of closure.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

RECENT_WINDOW = timedelta(days=365)
EVIDENCE_KINDS = frozenset(
    {"website_update", "public_announcement", "official_social", "registration",
     "posted_hours", "independent_source"}
)


@dataclass(frozen=True)
class ActivityResult:
    status: str
    confidence: float
    evidence_date: datetime | None
    reason: str


def classify_activity(
    *,
    now: datetime,
    evidence: list[dict],
    permanently_closed: bool = False,
    temporarily_closed: bool = False,
    duplicate_of: str | None = None,
) -> ActivityResult:
    """Each evidence item is a dict with source, kind and an aware datetime under date."""
    if duplicate_of:
        return ActivityResult("duplicate", 0.9, None, f"Matches existing record {duplicate_of}")
    if permanently_closed:
        return ActivityResult("permanently_closed", 0.9, None, "Official closure announcement recorded")
    if temporarily_closed:
        return ActivityResult("temporarily_closed", 0.85, None, "Temporary closure recorded")

    recent = [e for e in evidence if e.get("date") and now - e["date"] <= RECENT_WINDOW]
    if not recent:
        return ActivityResult(
            "activity_uncertain", 0.2, None,
            "No dated evidence in the last 12 months. A directory listing or an unreachable website is not evidence either way.",
        )

    sources = {e["source"] for e in recent}
    latest = max(e["date"] for e in recent)
    if len(sources) >= 2:
        confidence = min(0.95, 0.6 + 0.15 * len(sources))
        return ActivityResult(
            "verified_active", confidence, latest,
            f"{len(sources)} independent sources show activity in the last 12 months",
        )
    return ActivityResult("likely_active", 0.6, latest, "One source shows activity in the last 12 months")
