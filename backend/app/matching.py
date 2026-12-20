"""Name normalisation, business matching and deduplication helpers."""
from __future__ import annotations

import math
import re
import unicodedata
from difflib import SequenceMatcher
from urllib.parse import urlparse

LEGAL_SUFFIXES = frozenset(
    {"llc", "ltd", "limited", "inc", "corp", "corporation", "co", "gmbh", "sa", "sl",
     "pty", "plc", "llp", "pllc"}
)


def normalize_name(name: str) -> str:
    """Lowercase, strip accents and punctuation, drop legal suffixes.

    Names with no Latin characters fall back to a lowercase form so that
    international records are still comparable.
    """
    decomposed = unicodedata.normalize("NFKD", name)
    ascii_only = "".join(c for c in decomposed if not unicodedata.combining(c))
    latin = re.sub(r"[^a-z0-9 ]+", " ", ascii_only.lower())
    tokens = [t for t in latin.split() if t not in LEGAL_SUFFIXES]
    if tokens:
        return " ".join(tokens)
    return re.sub(r"\s+", " ", name.lower()).strip()


def name_similarity(a: str, b: str) -> float:
    na, nb = normalize_name(a), normalize_name(b)
    if not na or not nb:
        return 0.0
    return SequenceMatcher(None, na, nb).ratio()


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def _host(url: str | None) -> str | None:
    if not url:
        return None
    full = url if "://" in url else f"https://{url}"
    host = (urlparse(full).hostname or "").lower()
    return host.removeprefix("www.") or None


def domain_matches_name(host: str, business_name: str) -> bool:
    """Weak ownership signal: a distinctive name token appears in the domain."""
    compact_host = re.sub(r"[^a-z0-9]", "", host.lower())
    tokens = [t for t in normalize_name(business_name).split() if len(t) >= 3]
    return any(token in compact_host for token in tokens)


def is_duplicate(a: dict, b: dict, max_distance_m: float = 150.0, min_similarity: float = 0.9) -> bool:
    """Decide whether two candidate records describe the same business.

    Each dict needs: name, and optionally website, latitude, longitude, city.
    """
    host_a, host_b = _host(a.get("website")), _host(b.get("website"))
    if host_a and host_a == host_b:
        return True
    if name_similarity(a["name"], b["name"]) < min_similarity:
        return False
    if a.get("latitude") is None or b.get("latitude") is None:
        same_city = bool(a.get("city")) and a.get("city") == b.get("city")
        return same_city and normalize_name(a["name"]) == normalize_name(b["name"])
    distance = haversine_m(a["latitude"], a["longitude"], b["latitude"], b["longitude"])
    return distance <= max_distance_m
