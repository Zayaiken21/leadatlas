from datetime import datetime, timezone

from app.activity import classify_activity

NOW = datetime(2026, 12, 20, tzinfo=timezone.utc)


def _ev(source, when):
    return {"source": source, "kind": "website_update", "date": when}


def test_no_evidence_is_uncertain_not_closed():
    result = classify_activity(now=NOW, evidence=[])
    assert result.status == "activity_uncertain"


def test_two_recent_sources_verified_active():
    recent = datetime(2026, 6, 1, tzinfo=timezone.utc)
    result = classify_activity(now=NOW, evidence=[_ev("site", recent), _ev("social", recent)])
    assert result.status == "verified_active"


def test_one_recent_source_likely_active():
    recent = datetime(2026, 6, 1, tzinfo=timezone.utc)
    assert classify_activity(now=NOW, evidence=[_ev("site", recent)]).status == "likely_active"


def test_old_evidence_is_ignored():
    old = datetime(2020, 1, 1, tzinfo=timezone.utc)
    assert classify_activity(now=NOW, evidence=[_ev("site", old)]).status == "activity_uncertain"


def test_official_closure_is_respected():
    assert classify_activity(now=NOW, evidence=[], permanently_closed=True).status == "permanently_closed"
    assert classify_activity(now=NOW, evidence=[], temporarily_closed=True).status == "temporarily_closed"
