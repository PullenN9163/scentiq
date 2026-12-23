from functools import cache
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Response
from sqlalchemy.orm import Session

from scentiq_api.auth import AuthenticatedUser, CurrentUserDependency
from scentiq_api.config import Settings
from scentiq_api.schemas.bottles import BottleResponse
from scentiq_api.services.bottles import CODE_PATTERN, BottlePicture, BottleService, read_picture
from scentiq_api.storage.images import ImageStorage, image_storage

BottleCode = Annotated[str, Path(pattern=CODE_PATTERN)]


def create_bottle_router(
    get_session: object, current_user: CurrentUserDependency, settings: Settings
) -> APIRouter:
    router = APIRouter(prefix="/bottles", tags=["bottles"])

    @cache
    def storage() -> ImageStorage:
        # One client for them all: a new one signs in to storage again for every picture.
        return image_storage(settings)

    @router.get("/{code}", response_model=BottleResponse)
    def get_bottle(
        code: BottleCode,
        session: Annotated[Session, Depends(get_session)],
        _user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> BottleResponse:
        return BottleResponse.model_validate(BottleService(session).get(code))

    @router.get(
        "/{code}/{picture}",
        response_class=Response,
        responses={
            200: {"content": {"image/webp": {"schema": {"type": "string", "format": "binary"}}}}
        },
    )
    def get_bottle_picture(
        code: BottleCode,
        picture: BottlePicture,
        _user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> Response:
        # The code changes whenever the design does, so a picture never goes stale.
        return Response(
            read_picture(storage(), code, picture),
            media_type="image/webp",
            headers={
                "Cache-Control": "private, max-age=31536000, immutable",
                "X-Content-Type-Options": "nosniff",
            },
        )

    return router
