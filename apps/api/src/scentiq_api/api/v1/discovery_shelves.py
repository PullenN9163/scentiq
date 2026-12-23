from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from scentiq_api.auth import AuthenticatedUser, CurrentUserDependency
from scentiq_api.repositories.shelves import ShelfRepository
from scentiq_api.schemas.shelves import DiscoveryShelvesResponse
from scentiq_api.services.shelves import ShelfService


def create_discovery_shelves_router(
    get_session: object, current_user: CurrentUserDependency
) -> APIRouter:
    router = APIRouter(tags=["discover"])

    @router.get("/discovery-shelves", response_model=DiscoveryShelvesResponse)
    def discovery_shelves(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> DiscoveryShelvesResponse:
        return ShelfService(ShelfRepository(session)).for_member(user.user_id)

    return router
