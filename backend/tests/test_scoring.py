from app.scoring import score_opportunity


def _score(**overrides):
    base = dict(
        website_status="no_website", mobile_ok=None, performance_score=None,
        has_online_booking=False, has_contact_channel=True,
        activity_status="verified_active", activity_confidence=0.9,
        no_website_confidence="high",
    )
    base.update(overrides)
    return score_opportunity(**base)


def test_confirmed_no_website_active_business_is_high_opportunity():
    result = _score()
    assert result.score == 78
    assert result.classification == "high_opportunity"
    assert any("two independent methods" in line for line in result.explanations)


def test_uncertain_activity_caps_score_at_59():
    result = _score(activity_status="activity_uncertain", activity_confidence=0.2)
    assert result.score == 59
    assert result.classification == "needs_additional_research"


def test_permanently_closed_scores_zero():
    assert _score(activity_status="permanently_closed").score == 0


def test_score_is_clamped_between_0_and_100():
    result = score_opportunity(
        website_status="official_verified", mobile_ok=None, performance_score=None,
        has_online_booking=True, has_contact_channel=False,
        activity_status="verified_active", activity_confidence=0.9,
    )
    assert result.score == 0
    assert result.classification == "low_priority"


def test_unconfirmed_absence_is_penalised():
    assert _score(no_website_confidence="low").score == 55 - 15 + 10 + 5


def test_slow_mobile_performance_adds_points():
    base = _score(website_status="needs_improvement", no_website_confidence="unverified",
                  performance_score=None, mobile_ok=None)
    slow = _score(website_status="needs_improvement", no_website_confidence="unverified",
                  performance_score=30, mobile_ok=None)
    assert slow.score == base.score + 10
