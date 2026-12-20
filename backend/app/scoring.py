"""Explainable website opportunity score (0-100)."""
from __future__ import annotations

from dataclasses import dataclass

WEBSITE_BASE = {
    "no_website": 55,
    "inaccessible": 60,
    "technical_error": 55,
    "social_only": 50,
    "directory_only": 50,
    "needs_improvement": 35,
    "website_status_uncertain": 10,
    "official_verified": 0,
    "unchecked": 0,
}


@dataclass(frozen=True)
class ScoreResult:
    score: int
    classification: str
    explanations: list[str]


def classify_score(score: int) -> str:
    if score >= 90:
        return "excellent_opportunity"
    if score >= 75:
        return "high_opportunity"
    if score >= 60:
        return "potential_opportunity"
    if score >= 40:
        return "needs_additional_research"
    return "low_priority"


def score_opportunity(
    *,
    website_status: str,
    mobile_ok: bool | None,
    performance_score: int | None,
    has_online_booking: bool,
    has_contact_channel: bool,
    activity_status: str,
    activity_confidence: float,
    no_website_confidence: str = "unverified",
) -> ScoreResult:
    if website_status not in WEBSITE_BASE:
        raise ValueError(f"Unknown website status: {website_status}")

    notes: list[str] = []
    score = WEBSITE_BASE[website_status]
    notes.append(f"Website status '{website_status}' contributes {score} points")

    if website_status == "no_website":
        if no_website_confidence == "high":
            score += 10
            notes.append("Absence of a website confirmed by two independent methods (+10)")
        else:
            score -= 15
            notes.append("Absence of a website not independently confirmed (-15)")
    if mobile_ok is False:
        score += 10
        notes.append("Mobile usability problem detected (+10)")
    if performance_score is not None and performance_score < 50:
        score += 10
        notes.append(f"Performance score {performance_score} is below 50 (+10)")
    if not has_online_booking:
        score += 8
        notes.append("No online booking detected (+8)")
    if has_contact_channel:
        score += 5
        notes.append("Public phone or email available (+5)")
    else:
        score -= 10
        notes.append("No public phone or email available (-10)")

    if activity_status in ("permanently_closed", "duplicate"):
        score = 0
        notes.append(f"Business is '{activity_status}'; score set to 0")
    elif activity_status == "temporarily_closed":
        score = min(score, 39)
        notes.append("Temporarily closed; capped at 39")
    elif activity_status == "activity_uncertain":
        score = min(score, 59)
        notes.append(f"Activity uncertain (confidence {activity_confidence:.2f}); capped at 59")

    score = max(0, min(100, score))
    return ScoreResult(score=score, classification=classify_score(score), explanations=notes)
