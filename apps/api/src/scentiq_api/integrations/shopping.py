"""Shopping search through DataForSEO: post searches, then collect them once they have run.

Setting a search is what costs money, so a post is never retried here. Collecting is free. Error
details stay out of messages, since a response can echo the account it was made with.
"""

from __future__ import annotations

import base64
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

import httpx

from scentiq_api.services.price_matching import Listing

API_URL = "https://api.dataforseo.com/v3/merchant/google/products"
MAX_SEARCHES = 100
# One page of up to 40 results at normal priority, in millionths of a US dollar.
SEARCH_MICROUSD = 1_000
UNITED_STATES = 2840

_OK = 20_000
_CREATED = 20_100
_NO_RESULTS = 40_102
_WAITING = {40_601, 40_602}
# The search itself is at fault, and would fail again. Anything else is about the account or the
# service, and passes.
_BAD_SEARCH = range(40_500, 40_600)
_LOST = {40_101, 40_103, 40_105, 40_400, 40_401, 40_403, *_BAD_SEARCH}


class ShoppingSearchError(Exception):
    """The search service could not be reached, or refused the request."""


@dataclass(frozen=True)
class PostedSearches:
    # One per query and in the same order; None where a search was not taken.
    task_ids: list[str | None]
    # None when the service did not say.
    cost_microusd: int | None
    # Which queries would be refused again. The others can be tried another day.
    refused: frozenset[int] = frozenset()


class ShoppingSearch(Protocol):
    def post(self, queries: Sequence[str]) -> PostedSearches: ...

    def collect(self, task_id: str) -> list[Listing] | None:
        """What a search found, or None while it is still running."""
        ...


class DataForSeoSearch:
    def __init__(self, credentials: str, *, transport: httpx.BaseTransport | None = None) -> None:
        token = base64.b64encode(credentials.strip().encode()).decode()
        self._client = httpx.Client(
            headers={"Authorization": f"Basic {token}"},
            timeout=httpx.Timeout(60),
            transport=transport,
        )

    def close(self) -> None:
        self._client.close()

    def post(self, queries: Sequence[str]) -> PostedSearches:
        if len(queries) > MAX_SEARCHES:
            raise ValueError(f"At most {MAX_SEARCHES} searches can be posted at once")
        payload = self._send(
            "POST",
            "/task_post",
            json=[
                {
                    # The service decodes "%" and "+" in keywords.
                    "keyword": query.replace("%", "%25").replace("+", "%2B")[:700],
                    "location_code": UNITED_STATES,
                    "language_code": "en",
                    "depth": 40,
                    "tag": str(index),
                }
                for index, query in enumerate(queries)
            ],
        )
        task_ids: list[str | None] = [None] * len(queries)
        refused: set[int] = set()
        for task in _dicts(payload.get("tasks")):
            tag, code = str((task.get("data") or {}).get("tag")), task.get("status_code")
            if not tag.isdecimal() or int(tag) >= len(queries):
                continue
            if code == _CREATED:
                task_ids[int(tag)] = str(task["id"])
            elif code in _BAD_SEARCH:
                refused.add(int(tag))
        return PostedSearches(task_ids, _microusd(payload.get("cost")), frozenset(refused))

    def collect(self, task_id: str) -> list[Listing] | None:
        payload = self._send("GET", f"/task_get/advanced/{task_id}")
        task = next(iter(_dicts(payload.get("tasks"))), {})
        code = task.get("status_code")
        if code in _WAITING:
            return None
        if code == _NO_RESULTS:
            return []
        if code in _LOST:
            raise ShoppingSearchError(f"search_failed_{code}")
        if code != _OK:
            raise ShoppingSearchError(f"search_unavailable_{code}")
        return [
            listing
            for result in _dicts(task.get("result"))
            for item in _dicts(result.get("items"))
            for entry in _entries(item)
            if (listing := _listing(entry)) is not None
        ]

    def _send(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        try:
            response = self._client.request(method, API_URL + path, **kwargs)
            payload = response.json()
        except httpx.HTTPError, ValueError:
            raise ShoppingSearchError("search_unavailable") from None
        if response.status_code != 200 or not isinstance(payload, dict):
            raise ShoppingSearchError(f"search_refused_{response.status_code}")
        if payload.get("status_code") != _OK:
            raise ShoppingSearchError(f"search_refused_{payload.get('status_code')}")
        return payload


def _dicts(value: object) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _microusd(value: object) -> int | None:
    cost = _number(value)
    return round(cost * 1_000_000) if cost is not None and cost >= 0 else None


def _number(value: object) -> Decimal | None:
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        return None
    return number if number.is_finite() else None


def _entries(item: dict[str, Any]) -> list[dict[str, Any]]:
    """Unpaid results only: following a sponsored link would charge the shop for the visit."""
    if item.get("type") == "google_shopping_serp":
        return [item]
    if item.get("type") == "google_shopping_carousel":
        return _dicts(item.get("items"))
    return []


def _listing(entry: dict[str, Any]) -> Listing | None:
    title, shop, price = entry.get("title"), entry.get("seller"), _number(entry.get("price"))
    # A price with a multiplier is one instalment of several.
    if not title or not shop or price is None or entry.get("price_multiplier"):
        return None
    try:
        amount = price.quantize(Decimal("0.01"))
    except InvalidOperation:
        return None
    tags, images = entry.get("tags"), entry.get("product_images")
    return Listing(
        title=str(title),
        shop=str(shop),
        price=amount,
        currency=str(entry.get("currency") or ""),
        url=_secure(entry.get("shopping_url")),
        remarks=" ".join(
            str(part)
            for part in (entry.get("snippet"), *(tags if isinstance(tags, list) else ()))
            if part
        ),
        image_url=_secure(next(iter(images), None)) if isinstance(images, list) else None,
    )


def _secure(url: object) -> str | None:
    return url if isinstance(url, str) and url.startswith("https://") else None
