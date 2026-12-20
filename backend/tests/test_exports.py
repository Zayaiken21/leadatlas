import json

from app.exports import export_businesses
from app.models import Business
from app.sources.base import REGISTRY, SourceAdapter, register


class PermissiveAdapter(SourceAdapter):
    name = "test_permissive"
    attribution = "Test attribution A"
    export_fields = frozenset({"name", "phone", "website", "city"})
    categories = frozenset({"restaurants"})

    def search(self, query):
        return []


class RestrictiveAdapter(SourceAdapter):
    name = "test_restrictive"
    attribution = "Test attribution B"
    export_fields = frozenset({"name", "city"})
    categories = frozenset({"restaurants"})

    def search(self, query):
        return []


register(PermissiveAdapter())
register(RestrictiveAdapter())


def _row(source, phone):
    return Business(name="Row " + source, city="Toronto", phone=phone, website="https://x.example",
                    source=source, source_id="1", category="restaurants", activity_status="likely_active",
                    activity_confidence=0.6, website_status="no_website", lead_status="new_discovery")


def test_phone_is_withheld_when_any_source_does_not_license_it():
    rows = [_row("test_permissive", "555-0100"), _row("test_restrictive", "555-0199")]
    media, body = export_businesses(rows, "csv")
    assert media.startswith("text/csv")
    header = body.splitlines()[len([l for l in body.splitlines() if l.startswith("#")])]
    assert "phone" not in header.split(",")
    assert "555-0100" not in body and "555-0199" not in body
    assert "# Attribution: Test attribution A" in body
    assert "# Attribution: Test attribution B" in body


def test_json_export_lists_fields_and_attribution():
    rows = [_row("test_permissive", "555-0100")]
    _, body = export_businesses(rows, "json")
    data = json.loads(body)
    assert "phone" in data["fields"]
    assert data["attribution"] == ["Test attribution A"]
    assert data["records"][0]["lead_status"] == "new_discovery"


def test_unknown_source_gets_no_source_data():
    rows = [_row("not_registered", "555-0100")]
    _, body = export_businesses(rows, "json")
    data = json.loads(body)
    assert "phone" not in data["fields"]
    assert "name" not in data["fields"]
    assert "lead_status" in data["fields"]
