import logging
from datetime import timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from scentiq_api.auth import AuthenticatedUser, CurrentUserDependency
from scentiq_api.logging import format_runtime_event
from scentiq_api.repositories import (
    CollectionRepository,
    DiscoveryRepository,
    FragranceRepository,
    HybridJobRepository,
    InsightsRepository,
    LayeringRepository,
    UserRepository,
    WearLogRepository,
)
from scentiq_api.schemas import (
    CommunityResponse,
    DashboardPageResponse,
    FragrancePageResponse,
    LayeringPageResponse,
    OccasionResponse,
    SeasonResponse,
    WeekFragrance,
    WeekPageResponse,
)
from scentiq_api.services import (
    CollectionService,
    DiscoveryService,
    FragranceService,
    HybridJobService,
    InsightsService,
    LayeringService,
    ProfileService,
    RecommendationService,
    WearLogService,
    to_fragrance_summary,
)
from scentiq_api.services.prices import prices_are_old, want_prices

logger = logging.getLogger("scentiq_api.diagnostic")


def create_page_data_router(
    get_session: object,
    current_user: CurrentUserDependency,
    *,
    catalog_version: str,
    algorithm_version: str,
    max_age_seconds: int,
) -> APIRouter:
    router = APIRouter(prefix="/page-data", tags=["page-data"])

    def collection(session: Session) -> CollectionService:
        return CollectionService(CollectionRepository(session), FragranceRepository(session))

    def recommendations(session: Session) -> RecommendationService:
        return RecommendationService(
            HybridJobService(HybridJobRepository(session)),
            DiscoveryService(DiscoveryRepository(session)),
            LayeringService(LayeringRepository(session)),
            catalog_version=catalog_version,
            algorithm_version=algorithm_version,
            max_age=timedelta(seconds=max_age_seconds),
        )

    def wears(session: Session) -> WearLogService:
        return WearLogService(WearLogRepository(session), CollectionRepository(session))

    @router.get("/dashboard", response_model=DashboardPageResponse)
    def dashboard(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
        lite: Annotated[bool, Query()] = False,
    ) -> DashboardPageResponse:
        insights_service = InsightsService(InsightsRepository(session))
        connected = None
        if lite:
            me, insights, connected = insights_service.dashboard_header(user.user_id)
        else:
            me = ProfileService(UserRepository(session)).get(user.user_id)
            insights = insights_service.for_user(user.user_id)
        response = DashboardPageResponse(
            me=me,
            insights=insights,
            has_calendar_connections=connected,
            recent_wears=wears(session).list_for_user(user.user_id, limit=10),
        )
        session.commit()
        return response

    @router.get("/layering", response_model=LayeringPageResponse)
    def layering(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> LayeringPageResponse:
        response = LayeringPageResponse(
            collection=collection(session).list_for_user(user.user_id),
            recommendations=recommendations(session).get(user.user_id),
        )
        session.commit()
        return response

    @router.get("/week", response_model=WeekPageResponse)
    def week(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> WeekPageResponse:
        me = ProfileService(UserRepository(session)).get(user.user_id)
        owned_ids = {
            item.fragrance_id
            for item in CollectionRepository(session).list_for_user(user.user_id)
            if item.status == "owned"
        }
        fragrances = FragranceRepository(session).get_many(user.user_id, owned_ids)
        response = WeekPageResponse(
            me=me,
            owned=[
                WeekFragrance(
                    **to_fragrance_summary(item).model_dump(),
                    seasons=[
                        SeasonResponse(season=link.season, weight=float(link.weight))
                        for link in item.seasons
                    ],
                    occasions=[
                        OccasionResponse(occasion=link.occasion, weight=float(link.weight))
                        for link in item.occasions
                    ],
                    community=(
                        CommunityResponse.model_validate(item.community, from_attributes=True)
                        if item.community is not None
                        else None
                    ),
                )
                for item in fragrances
            ],
        )
        session.commit()
        return response

    @router.get("/fragrances/{fragrance_id}", response_model=FragrancePageResponse)
    def fragrance(
        fragrance_id: UUID,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> FragrancePageResponse:
        item = CollectionRepository(session).find_existing(user.user_id, fragrance_id)
        detail = FragranceService(FragranceRepository(session)).get(user.user_id, fragrance_id)
        page = FragrancePageResponse(
            fragrance=detail,
            collection_item=(collection(session).get(user.user_id, item.id) if item else None),
            recent_wears=wears(session).list_for_user(
                user.user_id,
                fragrance_id=fragrance_id,
                # Twelve weeks of daily wears, which the page charts.
                limit=90,
            ),
        )
        if not detail.is_custom and prices_are_old(detail.prices_checked_at):
            try:
                want_prices(session, fragrance_id)
                session.commit()
            except SQLAlchemyError:
                # Newer prices can wait. The page has everything else.
                session.rollback()
                logger.warning(format_runtime_event("price_request_failed", "WARNING"))
        return page

    return router
