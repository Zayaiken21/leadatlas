"""OpenStreetMap discovery through the public Overpass API (ODbL, attribution required)."""
from __future__ import annotations

import httpx

from ..config import settings
from .base import DiscoveryQuery, RawBusiness, SourceAdapter, SourceError

CATEGORY_TAGS: dict[str, tuple[tuple[str, str], ...]] = {
    "restaurants": (("amenity", "restaurant"), ("amenity", "cafe"), ("amenity", "fast_food")),
    "automotive_services": (("shop", "car_repair"),),
    "plumbers": (("craft", "plumber"),),
    "electricians": (("craft", "electrician"),),
    "dentists": (("amenity", "dentist"),),
    "barbershops": (("shop", "barber"),),
    "beauty_salons": (("shop", "beauty"),),
    "gyms": (("leisure", "fitness_centre"),),
    "hotels": (("tourism", "hotel"),),
    "law_firms": (("office", "lawyer"),),
    "accounting_firms": (("office", "accountant"),),
    "real_estate_agencies": (("office", "estate_agent"),),
    "clothing_stores": (("shop", "clothes"),),
    "childcare_providers": (("amenity", "kindergarten"),),
    "photography": (("shop", "photo"),),
}

ATTRIBUTION = "© OpenStreetMap contributors (ODbL 1.0), openstreetmap.org/copyright"
EXPORTABLE = frozenset(
    {"name", "address", "city", "region", "country", "phone", "email", "website", "latitude", "longitude"}
)


def parse_elements(payload: dict, category: str) -> list[RawBusiness]:
    records: list[RawBusiness] = []
    for element in payload.get("elements", []):
        tags = element.get("tags") or {}
        name = (tags.get("name") or "").strip()
        if not name:
            continue
        center = element.get("center") or {}
        street = " ".join(p for p in (tags.get("addr:housenumber"), tags.get("addr:street")) if p)
        records.append(
            RawBusiness(
                source_id=f"{element.get('type', 'node')}/{element.get('id')}",
                name=name,
                category=category,
                country=tags.get("addr:country", ""),
                region=tags.get("addr:state", ""),
                city=tags.get("addr:city", ""),
                address=", ".join(p for p in (street, tags.get("addr:postcode")) if p),
                phone=tags.get("phone") or tags.get("contact:phone"),
                email=tags.get("email") or tags.get("contact:email"),
                website=tags.get("website") or tags.get("contact:website"),
                latitude=element.get("lat", center.get("lat")),
                longitude=element.get("lon", center.get("lon")),
                has_online_booking=tags.get("reservation") in {"yes", "only", "required"}
                or tags.get("booking") == "yes",
            )
        )
    return records


def _post_ipv4(url, data, headers, timeout):
    # Force IPv4: Render has no IPv6 route, so Overpass's IPv6 address fails.
    transport = httpx.HTTPTransport(local_address="0.0.0.0")
    with httpx.Client(transport=transport, timeout=timeout, headers=headers) as client:
        return client.post(url, data=data)

class OverpassAdapter(SourceAdapter):
    name = "openstreetmap_overpass"
    attribution = ATTRIBUTION
    export_fields = EXPORTABLE
    categories = frozenset(CATEGORY_TAGS)

    def validate(self, query: DiscoveryQuery) -> None:
        super().validate(query)
        if any(ch in query.area_name for ch in ('"', "\\", "\n", "\r")):
            raise ValueError("Area name contains characters that are not allowed")

    def build_query(self, query: DiscoveryQuery) -> str:
        clauses = "".join(
            f'nwr["{key}"="{value}"](area.searchArea);' for key, value in CATEGORY_TAGS[query.category]
        )
        return (
            "[out:json][timeout:60];"
            f'area["name"="{query.area_name}"]["boundary"="administrative"]->.searchArea;'
            f"({clauses});out center {query.limit};"
        )

    def search(self, query: DiscoveryQuery) -> list[RawBusiness]:
        self.validate(query)
        try:
            response = _post_ipv4(
                settings.overpass_url,
                data={"data": self.build_query(query)},
                headers={"User-Agent": settings.user_agent},
                timeout=settings.http_timeout_seconds + 60,
            )
        except httpx.HTTPError as exc:
            raise SourceError(f"Overpass request failed: {exc}", retryable=True) from exc
        if response.status_code == 429 or response.status_code >= 500:
            raise SourceError(f"Overpass unavailable (HTTP {response.status_code})", retryable=True)
        if response.status_code >= 400:
            raise SourceError(f"Overpass rejected the query (HTTP {response.status_code})")
        try:
            payload = response.json()
        except ValueError as exc:
            raise SourceError("Overpass returned invalid JSON", retryable=True) from exc
        return parse_elements(payload, query.category)
