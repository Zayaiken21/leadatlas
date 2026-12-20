from app.matching import domain_matches_name, is_duplicate, normalize_name


def test_normalize_strips_accents_punctuation_and_legal_suffix():
    assert normalize_name("Café Lumière Ltd.") == "cafe lumiere"


def test_normalize_keeps_non_latin_names_comparable():
    assert normalize_name("東京 食堂") != ""


def test_nearby_similar_names_are_duplicates():
    a = {"name": "Bob's Diner", "latitude": 43.0, "longitude": -79.0}
    b = {"name": "Bobs Diner", "latitude": 43.0005, "longitude": -79.0}
    assert is_duplicate(a, b)


def test_same_name_far_apart_is_not_duplicate():
    a = {"name": "Maple Cafe", "latitude": 43.0, "longitude": -79.0}
    b = {"name": "Maple Cafe", "latitude": 45.0, "longitude": -75.0}
    assert not is_duplicate(a, b)


def test_same_website_domain_is_duplicate_even_with_different_names():
    a = {"name": "Acme Plumbing", "website": "https://www.acmeplumbing.com/"}
    b = {"name": "Acme Plumbing Services", "website": "acmeplumbing.com"}
    assert is_duplicate(a, b)


def test_domain_must_contain_distinctive_name_token():
    assert domain_matches_name("acmeplumbing.com", "Acme Plumbing")
    assert not domain_matches_name("randomsite.net", "Acme Plumbing")
