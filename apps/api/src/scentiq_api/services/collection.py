"""Collection reads and writes, all scoped to the authenticated user."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import cast
from uuid import UUID

from scentiq_api.errors import conflict, not_found
from scentiq_api.models import UserCollectionItem
from scentiq_api.repositories import CollectionRepository, FragranceRepository
from scentiq_api.schemas import (
    CollectionItemCreateRequest,
    CollectionItemResponse,
    CollectionItemUpdateRequest,
)
from scentiq_api.schemas.enums import Season
from scentiq_api.services.fragrances import to_fragrance_summary
from scentiq_api.services.hybrid_jobs import HybridJobService


def _money(value: Decimal | None) -> str | None:
    if value is None:
        return None
    # Fixed-point text, never scientific notation.
    return format(value.quantize(Decimal("0.01")), "f")


def _response(
    item: UserCollectionItem,
    worn: tuple[int, datetime] | None = None,
    best_season: Season | None = None,
) -> CollectionItemResponse:
    return CollectionItemResponse(
        id=item.id,
        ownership_type=item.ownership_type,
        bottle_size_ml=float(item.bottle_size_ml) if item.bottle_size_ml is not None else None,
        remaining_ml=float(item.remaining_ml) if item.remaining_ml is not None else None,
        purchase_price=_money(item.purchase_price),
        purchase_date=item.purchase_date,
        user_rating=item.user_rating,
        custom_longevity=(
            float(item.custom_longevity) if item.custom_longevity is not None else None
        ),
        custom_projection=item.custom_projection,
        status=item.status,
        fragrance=to_fragrance_summary(item.fragrance),
        wear_count=worn[0] if worn else 0,
        last_worn_at=worn[1] if worn else None,
        best_season=best_season,
    )


class CollectionService:
    def __init__(
        self,
        repository: CollectionRepository,
        fragrances: FragranceRepository,
        hybrid_jobs: HybridJobService | None = None,
    ) -> None:
        self._repository = repository
        self._fragrances = fragrances
        self._hybrid_jobs = hybrid_jobs

    def list_for_user(self, user_id: UUID) -> list[CollectionItemResponse]:
        items = self._repository.list_for_user(user_id)
        if not items:
            return []
        worn = self._repository.wear_totals(user_id)
        seasons = self._repository.best_seasons(user_id)
        return [
            _response(item, worn.get(item.id), cast(Season | None, seasons.get(item.fragrance_id)))
            for item in items
        ]

    def get(self, user_id: UUID, item_id: UUID) -> CollectionItemResponse:
        item = self._repository.get_for_user(user_id, item_id)
        if item is None:
            raise not_found("Collection item not found")
        return _response(item, self._repository.wear_totals(user_id, item_id).get(item_id))

    def add(
        self,
        user_id: UUID,
        request: CollectionItemCreateRequest,
    ) -> CollectionItemResponse:
        # Visibility check doubles as the ownership check: a private fragrance
        # belonging to another user simply is not found.
        fragrance = self._fragrances.get(user_id, request.fragrance_id)
        if fragrance is None:
            raise not_found("Fragrance not found")

        if self._repository.find_existing(user_id, request.fragrance_id) is not None:
            raise conflict(
                "collection_item_exists",
                "That fragrance is already in your collection",
            )

        item = UserCollectionItem(
            user_id=user_id,
            fragrance_id=request.fragrance_id,
            ownership_type=request.ownership_type,
            bottle_size_ml=request.bottle_size_ml,
            remaining_ml=request.remaining_ml,
            purchase_price=request.purchase_price,
            purchase_date=request.purchase_date,
            user_rating=request.user_rating,
            custom_longevity=request.custom_longevity,
            custom_projection=request.custom_projection,
            status=request.status,
        )
        created = self._repository.add(item)
        created.fragrance = fragrance
        if self._hybrid_jobs is not None:
            self._hybrid_jobs.invalidate_recommendations(
                user_id,
                reason="collection_changed",
            )
        return _response(created)

    def update(
        self,
        user_id: UUID,
        item_id: UUID,
        request: CollectionItemUpdateRequest,
    ) -> CollectionItemResponse:
        item = self._repository.get_for_user(user_id, item_id)
        if item is None:
            raise not_found("Collection item not found")

        # `exclude_unset` is what separates "omitted" from "explicitly null":
        # an omitted field is left alone, an explicit null clears the value.
        changes = request.model_dump(exclude_unset=True)
        if not changes:
            return self.get(user_id, item_id)

        updated = self._repository.apply_changes(item, changes)
        if self._hybrid_jobs is not None:
            self._hybrid_jobs.invalidate_recommendations(
                user_id,
                reason="collection_changed",
            )
        return _response(updated, self._repository.wear_totals(user_id, item_id).get(item_id))
