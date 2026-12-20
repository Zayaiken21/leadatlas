import httpx


class FakeResponse:
    def __init__(self, status_code: int, text: str, url: str):
        self.status_code = status_code
        self.text = text
        self.url = url


def make_fetch(pages: dict[str, tuple[int, str]], robots: str | None = None):
    """Return a fetch function that serves canned pages and never touches the network."""

    def fetch(url: str):
        if url.endswith("/robots.txt"):
            return FakeResponse(200 if robots else 404, robots or "", url)
        if url in pages:
            status, text = pages[url]
            return FakeResponse(status, text, url)
        raise httpx.ConnectError(f"no route to {url}")

    return fetch
