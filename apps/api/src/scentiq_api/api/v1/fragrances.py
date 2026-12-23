"""Catalog endpoints. Visibility is always the authenticated caller's."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from scentiq_api.auth import AuthenticatedUser, CurrentUserDependency
from scentiq_api.repositories import FragranceRepository
from scentiq_api.repositories.fragrances import MAX_SEARCH_LIMIT
from scentiq_api.schemas import FragranceCreateRequest, FragranceDetail, FragranceSummary
from scentiq_api.services import FragranceService
from scentiq_api.services.ttl_cache import TtlLruCache


def create_fragrance_router(
    get_session: object,
    current_user: CurrentUserDependency,
) -> APIRouter:
    router = APIRouter(prefix="/fragrances", tags=["fragrances"])

    cache = TtlLruCache[list[FragranceSummary]](max_entries=128, ttl_seconds=60)

    @router.get("", response_model=list[FragranceSummary])
    def list_fragrances(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
        q: Annotated[str | None, Query(max_length=120)] = None,
        limit: Annotated[int, Query(ge=1, le=MAX_SEARCH_LIMIT)] = 25,
        offset: Annotated[int, Query(ge=0)] = 0,
        gender: Literal["male", "female", "unisex"] | None = None,
        family: Annotated[str | None, Query(max_length=60)] = None,
        season: Literal["spring", "summer", "fall", "winter"] | None = None,
        accord: Annotated[str | None, Query(max_length=100)] = None,
        house: Annotated[str | None, Query(max_length=140)] = None,
        note: Annotated[str | None, Query(max_length=140)] = None,
        minimum_value: Annotated[float | None, Query(ge=1, le=5)] = None,
        sort: Literal["relevance", "popular", "rating", "name"] = "relevance",
    ) -> list[FragranceSummary]:
        return FragranceService(FragranceRepository(session)).search(
            user.user_id,
            query=q,
            limit=limit,
            offset=offset,
            gender=gender,
            family=family,
            season=season,
            accord=accord,
            house=house,
            note=note,
            minimum_value=minimum_value,
            sort=sort,
            cache=cache,
            has_custom_entries=user.has_custom_entries,
        )

    @router.post("", response_model=FragranceSummary, status_code=status.HTTP_201_CREATED)
    def create_fragrance(
        payload: FragranceCreateRequest,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> FragranceSummary:
        created = FragranceService(FragranceRepository(session)).create_custom(
            user.user_id,
            payload,
        )
        session.commit()
        return created

    @router.get("/{fragrance_id}", response_model=FragranceDetail)
    def get_fragrance(
        fragrance_id: UUID,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> FragranceDetail:
        return FragranceService(FragranceRepository(session)).get(user.user_id, fragrance_id)

    return router
