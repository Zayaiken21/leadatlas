"""OpenStreetMap discovery through the public Overpass API (ODbL, attribution required)."""
from __future__ import annotations

import time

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


# Seconds to wait before retrying a server that is busy (429/502/503/504).
RETRY_DELAYS: tuple[float, ...] = (3.0,)
BUSY_STATUSES = frozenset({429, 502, 503, 504})

FALLBACK_ENDPOINTS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)


def _endpoints() -> list[str]:
    """Configured server first, then fallbacks, without duplicates."""
    return list(dict.fromkeys([settings.overpass_url, *FALLBACK_ENDPOINTS]))


def _post_ipv4(url: str, data: dict, headers: dict, timeout: float) -> httpx.Response:
    # Some hosts (including Render) have no IPv6 route, and the Overpass
    # server's IPv6 address then fails with "Network is unreachable".
    # Binding the local address to 0.0.0.0 forces IPv4 connections.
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
        data = {"data": self.build_query(query)}
        headers = {"User-Agent": settings.user_agent, "Accept": "application/json"}
        timeout = settings.http_timeout_seconds + 60
        failures: list[str] = []

        for url in _endpoints():
            host = url.split("/")[2]
            response = None
            for attempt in range(len(RETRY_DELAYS) + 1):
                try:
                    response = _post_ipv4(url, data=data, headers=headers, timeout=timeout)
                except httpx.HTTPError as exc:
                    failures.append(f"{host}: connection failed ({exc.__class__.__name__})")
                    response = None
                    break
                if response.status_code in BUSY_STATUSES and attempt < len(RETRY_DELAYS):
                    time.sleep(RETRY_DELAYS[attempt])
                    continue
                break
            if response is None:
                continue
            if response.status_code in BUSY_STATUSES or response.status_code >= 500:
                failures.append(f"{host}: busy or failing (HTTP {response.status_code})")
                continue
            if response.status_code >= 400:
                # The query itself was rejected; another server would reject it too.
                raise SourceError(f"Overpass rejected the query (HTTP {response.status_code})")
            try:
                payload = response.json()
            except ValueError:
                snippet = " ".join((response.text or "")[:120].split())
                failures.append(f"{host}: not JSON ({snippet or 'empty response'})")
                continue
            return parse_elements(payload, query.category)

        raise SourceError("All Overpass servers failed: " + "; ".join(failures), retryable=True)
