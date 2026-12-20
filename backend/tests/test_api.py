from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    assert client.get("/api/health").json() == {"status": "ok"}


def test_stats_on_empty_database_are_zero():
    data = client.get("/api/stats").json()
    assert data["total_businesses"] == 0
    assert data["countries_covered"] == 0
    assert data["high_priority_opportunities"] == 0


def test_categories_lists_overpass_categories():
    data = client.get("/api/categories").json()
    assert "restaurants" in data["openstreetmap_overpass"]


def test_unknown_business_is_404():
    assert client.get("/api/businesses/does-not-exist").status_code == 404
    assert client.post("/api/businesses/does-not-exist/verify-website").status_code == 404


def test_bad_lead_status_is_rejected():
    response = client.patch("/api/businesses/does-not-exist", json={"lead_status": "bogus"})
    assert response.status_code in (404, 422)


def test_export_csv_on_empty_database_has_header_only():
    response = client.get("/api/export?format=csv")
    assert response.status_code == 200
    assert response.headers["content-disposition"].endswith('.csv"')
    assert response.text.splitlines()[0].startswith("name,")
