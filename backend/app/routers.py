from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .activity import EVIDENCE_KINDS
from .db import get_db
from .exports import export_businesses
from .matching import normalize_name
from .models import LEAD_STATUSES, Business, DiscoveryJob, utcnow
from .services import apply_activity_evidence, run_discovery, serialize, verify_website
from .sources.base import REGISTRY, DiscoveryQuery

router = APIRouter(prefix="/api")


class JobIn(BaseModel):
    source: str = "openstreetmap_overpass"
    category: str = Field(min_length=1, max_length=80)
    area_name: str = Field(min_length=2, max_length=120)
    limit: int = Field(default=100, ge=1, le=500)


class BusinessUpdate(BaseModel):
    lead_status: str | None = None
    notes: str | None = Field(default=None, max_length=8000)


class EvidenceIn(BaseModel):
    source: str = Field(min_length=1, max_length=120)
    kind: str
    observed_on: date


class ActivityIn(BaseModel):
    evidence: list[EvidenceIn] = []
    permanently_closed: bool = False
    temporarily_closed: bool = False


def _get_business(db: Session, business_id: str) -> Business:
    business = db.get(Business, business_id)
    if business is None:
        raise HTTPException(404, "Business not found")
    return business


@router.get("/health")
def health():
    return {"status": "ok"}


@router.get("/categories")
def categories():
    return {name: sorted(adapter.categories) for name, adapter in REGISTRY.items()}


@router.post("/discovery/jobs", status_code=201)
def create_job(payload: JobIn, db: Session = Depends(get_db)):
    adapter = REGISTRY.get(payload.source)
    if adapter is None:
        raise HTTPException(404, "Unknown source")
    try:
        job = run_discovery(db, adapter, DiscoveryQuery(
            category=payload.category, area_name=payload.area_name, limit=payload.limit))
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return serialize(job)


@router.get("/discovery/jobs")
def list_jobs(limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db)):
    rows = db.scalars(select(DiscoveryJob).order_by(DiscoveryJob.created_at.desc()).limit(limit))
    return [serialize(row) for row in rows]


@router.get("/businesses")
def list_businesses(
    country: str | None = None,
    category: str | None = None,
    activity_status: str | None = None,
    website_status: str | None = None,
    q: str | None = Query(None, max_length=120),
    min_score: int | None = Query(None, ge=0, le=100),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    stmt = select(Business)
    if country:
        stmt = stmt.where(Business.country == country)
    if category:
        stmt = stmt.where(Business.category == category)
    if activity_status:
        stmt = stmt.where(Business.activity_status == activity_status)
    if website_status:
        stmt = stmt.where(Business.website_status == website_status)
    if q:
        stmt = stmt.where(Business.normalized_name.contains(normalize_name(q)))
    if min_score is not None:
        stmt = stmt.where(Business.opportunity_score >= min_score)
    stmt = stmt.order_by(Business.opportunity_score.desc().nulls_last(), Business.name).offset(offset).limit(limit)
    return {"items": [serialize(b) for b in db.scalars(stmt)], "limit": limit, "offset": offset}


@router.get("/businesses/{business_id}")
def get_business(business_id: str, db: Session = Depends(get_db)):
    return serialize(_get_business(db, business_id))


@router.patch("/businesses/{business_id}")
def update_business(business_id: str, payload: BusinessUpdate, db: Session = Depends(get_db)):
    business = _get_business(db, business_id)
    if payload.lead_status is not None:
        if payload.lead_status not in LEAD_STATUSES:
            raise HTTPException(422, "Unknown lead status")
        business.lead_status = payload.lead_status
    if payload.notes is not None:
        business.notes = payload.notes
    business.updated_at = utcnow()
    db.commit()
    return serialize(business)


@router.post("/businesses/{business_id}/verify-website")
def verify_business_website(business_id: str, db: Session = Depends(get_db)):
    business = _get_business(db, business_id)
    return serialize(verify_website(db, business))


@router.post("/businesses/{business_id}/activity")
def assess_activity(business_id: str, payload: ActivityIn, db: Session = Depends(get_db)):
    business = _get_business(db, business_id)
    for item in payload.evidence:
        if item.kind not in EVIDENCE_KINDS:
            raise HTTPException(422, f"Unknown evidence kind: {item.kind}")
    evidence = [
        {
            "source": item.source,
            "kind": item.kind,
            "date": datetime(item.observed_on.year, item.observed_on.month, item.observed_on.day,
                             tzinfo=timezone.utc),
        }
        for item in payload.evidence
    ]
    apply_activity_evidence(db, business, evidence, payload.permanently_closed, payload.temporarily_closed)
    return serialize(business)


@router.get("/stats")
def stats(db: Session = Depends(get_db)):
    total = db.scalar(select(func.count(Business.id))) or 0
    by_activity = dict(db.execute(
        select(Business.activity_status, func.count()).group_by(Business.activity_status)).all())
    by_website = dict(db.execute(
        select(Business.website_status, func.count()).group_by(Business.website_status)).all())
    countries = db.scalar(select(func.count(func.distinct(Business.country))).where(Business.country != "")) or 0
    city_pairs = db.execute(
        select(Business.country, Business.city).where(Business.city != "").distinct()).all()
    high_priority = db.scalar(
        select(func.count(Business.id)).where(Business.opportunity_score >= 75)) or 0
    awaiting = db.scalar(select(func.count(Business.id)).where(Business.website_checked_at.is_(None))) or 0
    return {
        "total_businesses": total,
        "verified_active": by_activity.get("verified_active", 0),
        "likely_active": by_activity.get("likely_active", 0),
        "without_website": by_website.get("no_website", 0),
        "broken_or_inaccessible": by_website.get("inaccessible", 0) + by_website.get("technical_error", 0),
        "needs_redesign": by_website.get("needs_improvement", 0),
        "high_priority_opportunities": high_priority,
        "countries_covered": countries,
        "cities_covered": len(city_pairs),
        "awaiting_verification": awaiting,
        "by_activity_status": by_activity,
        "by_website_status": by_website,
    }


@router.get("/export")
def export(
    format: str = Query("csv", pattern="^(csv|json)$"),
    category: str | None = None,
    country: str | None = None,
    db: Session = Depends(get_db),
):
    stmt = select(Business)
    if category:
        stmt = stmt.where(Business.category == category)
    if country:
        stmt = stmt.where(Business.country == country)
    rows = db.scalars(stmt.order_by(Business.name)).all()
    media_type, body = export_businesses(rows, format)
    return Response(
        content=body,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="leadatlas-export.{format}"'},
    )
