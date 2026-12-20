import httpx
import pytest

from app import pagespeed
from app.config import settings
from app.pagespeed import measure_performance


class FakeJSON:
    def __init__(self, status_code, payload=None):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        if self._payload is None:
            raise ValueError("no json")
        return self._payload


@pytest.fixture
def enabled(monkeypatch):
    monkeypatch.setattr(settings, "pagespeed_enabled", True)
    monkeypatch.setattr(settings, "pagespeed_api_key", "")


def test_disabled_by_default_makes_no_request(monkeypatch):
    monkeypatch.setattr(settings, "pagespeed_enabled", False)

    def boom(*a, **k):
        raise AssertionError("must not call PageSpeed when disabled")

    result = measure_performance("https://acme.example", get=boom)
    assert result.score is None
    assert "disabled" in result.error


def test_score_is_converted_to_0_100(enabled):
    payload = {"lighthouseResult": {"categories": {"performance": {"score": 0.42}}}}
    result = measure_performance("https://acme.example", get=lambda u, p: FakeJSON(200, payload))
    assert result.score == 42
    assert result.error is None


def test_http_error_is_recorded_not_raised(enabled):
    result = measure_performance("https://acme.example", get=lambda u, p: FakeJSON(429))
    assert result.score is None
    assert "429" in result.error


def test_network_error_is_recorded_not_raised(enabled):
    def offline(url, params):
        raise httpx.ConnectError("offline")

    result = measure_performance("https://acme.example", get=offline)
    assert result.score is None
    assert "failed" in result.error


def test_malformed_response_is_recorded(enabled):
    result = measure_performance("https://acme.example", get=lambda u, p: FakeJSON(200, {"x": 1}))
    assert result.score is None
    assert "no performance score" in result.error


def test_api_key_is_sent_as_parameter_not_in_code(monkeypatch):
    monkeypatch.setattr(settings, "pagespeed_enabled", True)
    monkeypatch.setattr(settings, "pagespeed_api_key", "test-key")
    seen = {}

    def capture(url, params):
        seen.update(params)
        return FakeJSON(200, {"lighthouseResult": {"categories": {"performance": {"score": 1}}}})

    measure_performance("https://acme.example", get=capture)
    assert seen["key"] == "test-key"
    assert seen["strategy"] == "mobile"
