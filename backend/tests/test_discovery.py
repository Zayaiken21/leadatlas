import pytest

from app.db import Base, SessionLocal, engine
from app.models import Business, DiscoveryJob
from app.services import run_discovery
from app.sources.base import DiscoveryQuery, RawBusiness, SourceAdapter, SourceError
from app.sources.overpass import OverpassAdapter, parse_elements


class FakeAdapter(SourceAdapter):
    name = "fake_source"
    attribution = "Fake attribution"
    export_fields = frozenset({"name"})
    categories = frozenset({"restaurants"})

    def __init__(self, records=None, error=None):
        self.records = records or []
        self.error = error

    def search(self, query):
        if self.error:
            raise self.error
        return self.records[: query.limit]


def _raw(source_id, name, lat, lon):
    return RawBusiness(source_id=source_id, name=name, category="restaurants",
                       city="Toronto", latitude=lat, longitude=lon)


@pytest.fixture
def db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    session = SessionLocal()
    yield session
    session.close()


def test_discovery_inserts_and_deduplicates(db):
    adapter = FakeAdapter([
        _raw("node/1", "Bob's Diner", 43.0, -79.0),
        _raw("node/2", "Bobs Diner", 43.0, -79.0),
        _raw("node/3", "Maple Cafe", 45.0, -75.0),
    ])
    job = run_discovery(db, adapter, DiscoveryQuery(category="restaurants", area_name="Toronto", limit=50))
    assert job.status == "completed"
    assert job.inserted_count == 2
    assert job.duplicate_count == 1
    assert db.query(Business).count() == 2


def test_rerun_does_not_insert_again(db):
    records = [_raw("node/1", "Bob's Diner", 43.0, -79.0)]
    run_discovery(db, FakeAdapter(records), DiscoveryQuery(category="restaurants", area_name="Toronto"))
    job = run_discovery(db, FakeAdapter(records), DiscoveryQuery(category="restaurants", area_name="Toronto"))
    assert job.inserted_count == 0
    assert db.query(Business).count() == 1


def test_provider_failure_marks_job_failed_and_saves_nothing(db):
    adapter = FakeAdapter(error=SourceError("provider down", retryable=True))
    job = run_discovery(db, adapter, DiscoveryQuery(category="restaurants", area_name="Toronto"))
    assert job.status == "failed"
    assert "provider down" in job.error_message
    assert db.query(Business).count() == 0


def test_hitting_limit_is_reported_as_partial(db):
    adapter = FakeAdapter([_raw("node/1", "A Cafe", 1.0, 1.0), _raw("node/2", "Z Grill", 2.0, 2.0)])
    job = run_discovery(db, adapter, DiscoveryQuery(category="restaurants", area_name="Toronto", limit=2))
    assert job.status == "partial"


def test_unsupported_category_is_rejected_before_job_is_created(db):
    with pytest.raises(ValueError):
        run_discovery(db, FakeAdapter(), DiscoveryQuery(category="spaceships", area_name="Toronto"))
    assert db.query(DiscoveryJob).count() == 0


def test_overpass_parses_nodes_and_ways_and_skips_unnamed():
    payload = {"elements": [
        {"type": "node", "id": 1, "lat": 43.1, "lon": -79.1,
         "tags": {"name": "Joe's Garage", "phone": "+1 555 0100", "addr:city": "Toronto"}},
        {"type": "way", "id": 2, "center": {"lat": 43.2, "lon": -79.2},
         "tags": {"name": "Blue Fox", "website": "https://bluefox.example", "reservation": "yes"}},
        {"type": "node", "id": 3, "lat": 43.3, "lon": -79.3, "tags": {}},
    ]}
    records = parse_elements(payload, "restaurants")
    assert [r.name for r in records] == ["Joe's Garage", "Blue Fox"]
    assert records[1].latitude == 43.2
    assert records[1].has_online_booking is True
    assert records[0].source_id == "node/1"


def test_overpass_rejects_quotes_in_area_name():
    with pytest.raises(ValueError):
        OverpassAdapter().validate(DiscoveryQuery(category="restaurants", area_name='Bad"Name'))


def test_overpass_network_error_is_retryable_source_error(monkeypatch):
    import httpx

    def boom(*args, **kwargs):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr("app.sources.overpass._post_ipv4", boom)
    with pytest.raises(SourceError) as info:
        OverpassAdapter().search(DiscoveryQuery(category="restaurants", area_name="Toronto"))
    assert info.value.retryable
