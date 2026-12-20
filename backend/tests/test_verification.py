import httpx

from app.verification import check_website, classify_website, no_website_confidence
from tests.fakes import make_fetch

GOOD_HTML = (
    '<html><head><title>Acme Plumbing</title>'
    '<meta name="viewport" content="width=device-width"></head>'
    '<body><a href="tel:+15550100">Call</a> <a href="#">Book now</a></body></html>'
)


def test_missing_url_is_no_website():
    assert classify_website(None, None, "Acme Plumbing") == "no_website"


def test_directory_listing_is_never_official():
    def boom(url):
        raise AssertionError("third-party pages must not be fetched as the official site")

    assert classify_website("https://www.yelp.com/biz/acme", None, "Acme") == "directory_only"


def test_social_profile_is_social_only():
    assert classify_website("https://facebook.com/acmeplumbing", None, "Acme Plumbing") == "social_only"


def test_robots_disallow_makes_status_uncertain():
    fetch = make_fetch({}, robots="User-agent: *\nDisallow: /")
    check = check_website("https://acmeplumbing.com", fetch=fetch)
    assert check.blocked_by_robots
    assert classify_website("https://acmeplumbing.com", check, "Acme Plumbing") == "website_status_uncertain"


def test_404_is_inaccessible():
    fetch = make_fetch({"https://acmeplumbing.com": (404, "")})
    check = check_website("https://acmeplumbing.com", fetch=fetch)
    assert classify_website("https://acmeplumbing.com", check, "Acme Plumbing") == "inaccessible"


def test_connection_error_is_inaccessible_not_closed():
    fetch = make_fetch({})  # unknown URL raises ConnectError
    check = check_website("https://acmeplumbing.com", fetch=fetch)
    assert not check.reachable
    assert classify_website("https://acmeplumbing.com", check, "Acme Plumbing") == "inaccessible"


def test_good_site_is_official_verified():
    fetch = make_fetch({"https://acmeplumbing.com": (200, GOOD_HTML)})
    check = check_website("https://acmeplumbing.com", fetch=fetch)
    assert check.has_viewport_meta and check.has_cta and check.has_phone_link
    assert classify_website("https://acmeplumbing.com", check, "Acme Plumbing") == "official_verified"


def test_missing_viewport_needs_improvement():
    html = GOOD_HTML.replace('<meta name="viewport" content="width=device-width">', "")
    fetch = make_fetch({"https://acmeplumbing.com": (200, html)})
    check = check_website("https://acmeplumbing.com", fetch=fetch)
    assert classify_website("https://acmeplumbing.com", check, "Acme Plumbing") == "needs_improvement"


def test_domain_not_matching_name_is_uncertain():
    fetch = make_fetch({"https://randomsite.net": (200, GOOD_HTML)})
    check = check_website("https://randomsite.net", fetch=fetch)
    assert classify_website("https://randomsite.net", check, "Acme Plumbing") == "website_status_uncertain"


def test_absence_needs_two_independent_methods_for_high_confidence():
    assert no_website_confidence({"a": True, "b": None}) == "low"
    assert no_website_confidence({"a": True, "b": True}) == "high"
    assert no_website_confidence({"a": None}) == "unverified"
