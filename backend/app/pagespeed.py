"""Google PageSpeed Insights performance check.

Optional: runs only when PAGESPEED_ENABLED=true. Failures never break verification;
they are recorded as "not measured" with the reason.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import httpx

from .config import settings

PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"


@dataclass(frozen=True)
class PerformanceResult:
    score: int | None
    error: str | None = None


def _default_get(url: str, params: dict) -> httpx.Response:
    return httpx.get(PSI_ENDPOINT, params=params, timeout=settings.http_timeout_seconds + 30)


def measure_performance(url: str, strategy: str = "mobile", get: Callable | None = None) -> PerformanceResult:
    if not settings.pagespeed_enabled:
        return PerformanceResult(score=None, error="PageSpeed checks are disabled")
    if strategy not in ("mobile", "desktop"):
        raise ValueError("strategy must be 'mobile' or 'desktop'")

    params = {"url": url, "strategy": strategy, "category": "performance"}
    if settings.pagespeed_api_key:
        params["key"] = settings.pagespeed_api_key

    get = get or _default_get
    try:
        response = get(PSI_ENDPOINT, params)
    except httpx.HTTPError as exc:
        return PerformanceResult(score=None, error=f"PageSpeed request failed: {exc}"[:300])

    if response.status_code != 200:
        return PerformanceResult(score=None, error=f"PageSpeed returned HTTP {response.status_code}")

    try:
        raw = response.json()["lighthouseResult"]["categories"]["performance"]["score"]
    except (ValueError, KeyError, TypeError):
        return PerformanceResult(score=None, error="PageSpeed response had no performance score")
    if raw is None:
        return PerformanceResult(score=None, error="PageSpeed could not score this page")
    return PerformanceResult(score=round(float(raw) * 100))
