"""Website detection and audit checks.

Rules enforced here:
- A social or directory page is never classified as an official website.
- Absence of a website is only "high" confidence when two independent methods agree.
- Robots.txt is respected before any page is fetched.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Callable
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import httpx

from .config import settings
from .matching import domain_matches_name

SOCIAL_DOMAINS = frozenset(
    {"facebook.com", "instagram.com", "tiktok.com", "x.com", "twitter.com", "linkedin.com", "youtube.com"}
)
DIRECTORY_DOMAINS = frozenset(
    {"yelp.com", "tripadvisor.com", "yellowpages.com", "google.com", "openstreetmap.org",
     "wikipedia.org", "foursquare.com", "mapquest.com"}
)

_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_VIEWPORT_RE = re.compile(r"<meta[^>]+name=[\"']viewport[\"']", re.IGNORECASE)
_TEL_RE = re.compile(r"href=[\"']tel:", re.IGNORECASE)
_MAILTO_RE = re.compile(r"href=[\"']mailto:", re.IGNORECASE)
_CTA_RE = re.compile(
    r"book (now|online)|request (an )?appointment|get a quote|order online|contact us", re.IGNORECASE
)


@dataclass
class SiteCheck:
    reachable: bool
    final_url: str | None = None
    status_code: int | None = None
    https: bool = False
    tls_error: bool = False
    blocked_by_robots: bool = False
    title: str | None = None
    has_viewport_meta: bool = False
    has_phone_link: bool = False
    has_email_link: bool = False
    has_cta: bool = False
    error: str | None = None


def _full_url(url: str) -> str:
    return url if "://" in url else f"https://{url}"


def host_of(url: str) -> str:
    return (urlparse(_full_url(url)).hostname or "").lower()


def _host_in(host: str, domains: frozenset[str]) -> bool:
    return any(host == d or host.endswith("." + d) for d in domains)


def is_third_party_url(url: str) -> bool:
    return _host_in(host_of(url), SOCIAL_DOMAINS | DIRECTORY_DOMAINS)


def parse_html(html: str) -> dict:
    match = _TITLE_RE.search(html)
    return {
        "title": " ".join(match.group(1).split())[:200] if match else None,
        "has_viewport_meta": bool(_VIEWPORT_RE.search(html)),
        "has_phone_link": bool(_TEL_RE.search(html)),
        "has_email_link": bool(_MAILTO_RE.search(html)),
        "has_cta": bool(_CTA_RE.search(html)),
    }


def _default_fetch(url: str) -> httpx.Response:
    with httpx.Client(
        timeout=settings.http_timeout_seconds,
        follow_redirects=True,
        headers={"User-Agent": settings.user_agent},
    ) as client:
        return client.get(url)


def _robots_allows(base: str, target: str, fetch: Callable) -> bool:
    try:
        response = fetch(f"{base}/robots.txt")
    except httpx.HTTPError:
        return True
    if response.status_code != 200:
        return True
    parser = RobotFileParser()
    parser.parse(response.text.splitlines())
    return parser.can_fetch("LeadAtlas", target)


def check_website(url: str, fetch: Callable | None = None) -> SiteCheck:
    fetch = fetch or _default_fetch
    target = _full_url(url)
    parsed = urlparse(target)
    base = f"{parsed.scheme}://{parsed.netloc}"

    if not _robots_allows(base, target, fetch):
        return SiteCheck(reachable=False, blocked_by_robots=True, error="Disallowed by robots.txt")

    try:
        response = fetch(target)
    except httpx.HTTPError as exc:
        message = str(exc)
        tls = "certificate" in message.lower() or "ssl" in message.lower()
        return SiteCheck(reachable=False, tls_error=tls, error=message[:300])

    final_url = str(response.url)
    if response.status_code >= 400:
        return SiteCheck(reachable=False, status_code=response.status_code,
                         final_url=final_url, error=f"HTTP {response.status_code}")

    return SiteCheck(
        reachable=True,
        final_url=final_url,
        status_code=response.status_code,
        https=final_url.startswith("https://"),
        **parse_html(response.text or ""),
    )


def classify_website(url: str | None, check: SiteCheck | None, business_name: str) -> str:
    """Return a website status code (see README for the full list)."""
    if not url:
        return "no_website"
    if is_third_party_url(url):
        return "social_only" if _host_in(host_of(url), SOCIAL_DOMAINS) else "directory_only"
    if check is None or check.blocked_by_robots:
        return "website_status_uncertain"
    if not domain_matches_name(host_of(url), business_name):
        return "website_status_uncertain"
    if check.tls_error:
        return "technical_error"
    if not check.reachable:
        return "inaccessible"
    if not check.https:
        return "needs_improvement"
    if not check.has_viewport_meta or not (check.has_cta or check.has_phone_link or check.has_email_link):
        return "needs_improvement"
    return "official_verified"


def no_website_confidence(methods: dict[str, bool | None]) -> str:
    """Two independent methods must agree before absence is high confidence.

    A value of True means the method found no website; False means it found one;
    None means the method was not run.
    """
    confirmed = sum(1 for result in methods.values() if result is True)
    if confirmed >= 2:
        return "high"
    if confirmed == 1:
        return "low"
    return "unverified"
