"""Use-case layer shared by the API: discovery, verification, activity and scoring."""
from __future__ import annotations

import json
import logging
from datetime import datetime
from typing import Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from .activity import ActivityResult, classify_activity
from .config import settings
from .matching import is_duplicate, normalize_name
from .models import Business, DiscoveryJob, utcnow
from .pagespeed import measure_performance
from .scoring import score_opportunity
from .sources.base import DiscoveryQuery, RawBusiness, SourceAdapter, SourceError
from .verification import check_website, classify_website, is_third_party_url, no_website_confidence

logger = logging.getLogger("leadatlas.services")

WEBSITE_REASONS = {
    "official_verified": "Official site reachable over HTTPS, names match, and contact or booking cues found.",
    "needs_improvement": "Site is reachable but missing HTTPS, a mobile viewport, or a clear contact or booking call to action.",
    "inaccessible": "Site returned an error or could not be reached.",
    "technical_error": "Site has a TLS or certificate problem.",
    "social_only": "Only a social media profile is linked; it is not treated as an official website.",
    "directory_only": "Only a third-party directory listing is linked; it is not treated as an official website.",
    "website_status_uncertain": "Ownership could not be matched or the site could not be checked (for example, robots.txt disallows it).",
}


def rescore(b: Business) -> None:
    result = score_opportunity(
        website_status=b.website_status,
        mobile_ok=b.website_mobile_ok,
        performance_score=b.website_performance_score,
        has_online_booking=b.has_online_booking,
        has_contact_channel=bool(b.phone or b.email),
        activity_status=b.activity_status,
        activity_confidence=b.activity_confidence,
        no_website_confidence=b.no_website_confidence,
    )
    b.opportunity_score = result.score
    b.score_explanations = json.dumps(result.explanations)


def apply_activity(b: Business, result: ActivityResult) -> None:
    b.activity_status = result.status
    b.activity_confidence = result.confidence
    b.activity_evidence_date = result.evidence_date
    b.activity_reason = result.reason[:500]


def assess_no_website(b: Business) -> None:
    # The only method wired up in this release is the source record itself.
    # An independent search adapter would supply a second method.
    b.website_status = "no_website"
    b.website_mobile_ok = None
    b.no_website_confidence = no_website_confidence(
        {"source_record_has_no_website": True, "independent_search": None}
    )
    b.website_reason = (
        "Absence confirmed by two independent methods."
        if b.no_website_confidence == "high"
        else "Source record lists no website. No independent check has confirmed this yet."
    )


def _build_business(raw: RawBusiness, source: str) -> Business:
    b = Business(
        name=raw.name,
        normalized_name=normalize_name(raw.name),
        category=raw.category,
        country=raw.country,
        region=raw.region,
        city=raw.city,
        address=raw.address,
        phone=raw.phone,
        email=raw.email,
        website=raw.website,
        latitude=raw.latitude,
        longitude=raw.longitude,
        has_online_booking=raw.has_online_booking,
        source=source,
        source_id=raw.source_id,
        source_retrieved_at=utcnow(),
    )
    if not raw.website:
        assess_no_website(b)
    apply_activity(b, classify_activity(now=utcnow(), evidence=[]))
    rescore(b)
    return b


def _candidate(name, latitude, longitude, website, city) -> dict:
    return {"name": name, "latitude": latitude, "longitude": longitude, "website": website, "city": city}


def run_discovery(db: Session, adapter: SourceAdapter, query: DiscoveryQuery) -> DiscoveryJob:
    adapter.validate(query)  # raises ValueError before any job row exists

    job = DiscoveryJob(
        source=adapter.name, category=query.category, area_name=query.area_name,
        status="running", requested_limit=query.limit,
    )
    db.add(job)
    db.commit()

    try:
        raw_records = adapter.search(query)
    except SourceError as exc:
        logger.warning("Discovery job %s failed: %s", job.id, exc)
        _finish(db, job, "failed", error=str(exc))
        return job

    job.fetched_count = len(raw_records)
    seen = [
        _candidate(b.name, b.latitude, b.longitude, b.website, b.city)
        for b in db.scalars(select(Business).where(Business.category == query.category))
    ]

    for raw in raw_records:
        already_stored = db.scalar(
            select(Business.id).where(Business.source == adapter.name, Business.source_id == raw.source_id)
        )
        if already_stored is not None:
            job.duplicate_count += 1
            continue
        candidate = _candidate(raw.name, raw.latitude, raw.longitude, raw.website, raw.city)
        if any(is_duplicate(candidate, other) for other in seen):
            job.duplicate_count += 1
            continue
        db.add(_build_business(raw, adapter.name))
        seen.append(candidate)
        job.inserted_count += 1

    status = "partial" if job.fetched_count >= query.limit else "completed"
    _finish(db, job, status)
    return job


def _finish(db: Session, job: DiscoveryJob, status: str, error: str | None = None) -> None:
    job.status = status
    job.error_message = error
    job.finished_at = utcnow()
    db.commit()


def verify_website(db: Session, b: Business, fetch: Callable | None = None,
                   performance_get: Callable | None = None) -> Business:
    if not b.website:
        assess_no_website(b)
        b.website_performance_score = None
        b.website_performance_error = None
    else:
        check = None if is_third_party_url(b.website) else check_website(b.website, fetch=fetch)
        status = classify_website(b.website, check, b.name)
        b.website_status = status
        b.website_mobile_ok = check.has_viewport_meta if check and check.reachable else None
        if settings.pagespeed_enabled and check is not None and check.reachable \
                and status not in ("social_only", "directory_only"):
            perf = measure_performance(check.final_url or b.website, get=performance_get)
            b.website_performance_score = perf.score
            b.website_performance_error = perf.error[:300] if perf.error else None
        else:
            b.website_performance_score = None
            b.website_performance_error = None
        reason = WEBSITE_REASONS.get(status, "")
        if check and check.error and status in ("inaccessible", "technical_error"):
            reason = f"{reason} Detail: {check.error}"
        b.website_reason = reason[:500]
    b.website_checked_at = utcnow()
    rescore(b)
    db.commit()
    return b


def apply_activity_evidence(db: Session, b: Business, evidence: list[dict],
                            permanently_closed: bool, temporarily_closed: bool) -> Business:
    result = classify_activity(
        now=utcnow(), evidence=evidence,
        permanently_closed=permanently_closed, temporarily_closed=temporarily_closed,
    )
    apply_activity(b, result)
    rescore(b)
    db.commit()
    return b


def serialize(obj) -> dict:
    out: dict = {}
    for column in obj.__table__.columns:
        value = getattr(obj, column.key)
        if isinstance(value, datetime):
            value = value.isoformat()
        out[column.key] = value
    if "score_explanations" in out:
        out["score_explanations"] = json.loads(out["score_explanations"] or "[]")
    return out
