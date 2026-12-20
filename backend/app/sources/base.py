"""Source adapter contract. New providers implement SourceAdapter and register."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


class SourceError(Exception):
    def __init__(self, message: str, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


@dataclass(frozen=True)
class DiscoveryQuery:
    category: str
    area_name: str
    limit: int = 100


@dataclass
class RawBusiness:
    source_id: str
    name: str
    category: str
    country: str = ""
    region: str = ""
    city: str = ""
    address: str = ""
    phone: str | None = None
    email: str | None = None
    website: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    has_online_booking: bool = False


class SourceAdapter(ABC):
    name: str
    attribution: str
    export_fields: frozenset[str] = frozenset()
    categories: frozenset[str] = frozenset()

    def validate(self, query: DiscoveryQuery) -> None:
        if query.category not in self.categories:
            raise ValueError(f"{self.name} does not support category '{query.category}'")

    @abstractmethod
    def search(self, query: DiscoveryQuery) -> list[RawBusiness]:
        """Return up to query.limit records. Raise SourceError on provider failure."""


REGISTRY: dict[str, SourceAdapter] = {}


def register(adapter: SourceAdapter) -> None:
    REGISTRY[adapter.name] = adapter
