import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, Float, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base

LEAD_STATUSES = (
    "new_discovery",
    "research_required",
    "qualified",
    "proposal_generated",
    "contacted",
    "follow_up_required",
    "interested",
    "negotiation",
    "won",
    "lost",
    "do_not_contact",
)


def new_id() -> str:
    return str(uuid.uuid4())


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Business(Base):
    __tablename__ = "businesses"
    __table_args__ = (
        UniqueConstraint("source", "source_id", name="uq_business_source_record"),
        Index("ix_business_country_category", "country", "category"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(255))
    normalized_name: Mapped[str] = mapped_column(String(255), index=True)
    category: Mapped[str] = mapped_column(String(80), index=True)
    country: Mapped[str] = mapped_column(String(80), default="")
    region: Mapped[str] = mapped_column(String(120), default="")
    city: Mapped[str] = mapped_column(String(120), default="")
    address: Mapped[str] = mapped_column(String(400), default="")
    phone: Mapped[str | None] = mapped_column(String(60))
    email: Mapped[str | None] = mapped_column(String(255))
    website: Mapped[str | None] = mapped_column(String(500))
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    has_online_booking: Mapped[bool] = mapped_column(Boolean, default=False)

    source: Mapped[str] = mapped_column(String(80))
    source_id: Mapped[str] = mapped_column(String(160))
    source_retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    activity_status: Mapped[str] = mapped_column(String(40), default="activity_uncertain")
    activity_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    activity_evidence_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    activity_reason: Mapped[str] = mapped_column(String(500), default="")

    website_status: Mapped[str] = mapped_column(String(40), default="unchecked")
    website_mobile_ok: Mapped[bool | None] = mapped_column(Boolean)
    website_performance_score: Mapped[int | None] = mapped_column(Integer)
    website_performance_error: Mapped[str | None] = mapped_column(String(300))
    website_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    website_reason: Mapped[str] = mapped_column(String(500), default="")
    no_website_confidence: Mapped[str] = mapped_column(String(20), default="unverified")

    opportunity_score: Mapped[int | None] = mapped_column(Integer, index=True)
    score_explanations: Mapped[str] = mapped_column(Text, default="[]")

    lead_status: Mapped[str] = mapped_column(String(40), default="new_discovery")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class DiscoveryJob(Base):
    __tablename__ = "discovery_jobs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    source: Mapped[str] = mapped_column(String(80))
    category: Mapped[str] = mapped_column(String(80))
    area_name: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20), default="queued")
    requested_limit: Mapped[int] = mapped_column(Integer)
    fetched_count: Mapped[int] = mapped_column(Integer, default=0)
    inserted_count: Mapped[int] = mapped_column(Integer, default=0)
    duplicate_count: Mapped[int] = mapped_column(Integer, default=0)
    error_message: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
