from functools import cache
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Response

from scentiq_api.auth import AuthenticatedUser, CurrentUserDependency
from scentiq_api.config import Settings
from scentiq_api.services.cutouts import CODE_PATTERN, CutoutWidth, read_picture
from scentiq_api.storage.images import ImageStorage, image_storage


def create_cutout_router(current_user: CurrentUserDependency, settings: Settings) -> APIRouter:
    router = APIRouter(prefix="/cutouts", tags=["cutouts"])

    @cache
    def storage() -> ImageStorage:
        # One client for them all: a new one signs in to storage again for every picture.
        return image_storage(settings)

    @router.get(
        "/{code}/{width}",
        response_class=Response,
        responses={
            200: {"content": {"image/webp": {"schema": {"type": "string", "format": "binary"}}}}
        },
    )
    def get_cutout(
        code: Annotated[str, Path(pattern=CODE_PATTERN)],
        width: CutoutWidth,
        _user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> Response:
        # The code changes whenever the picture does, so one never goes stale.
        return Response(
            read_picture(storage(), code, width),
            media_type="image/webp",
            headers={
                "Cache-Control": "private, max-age=31536000, immutable",
                "X-Content-Type-Options": "nosniff",
            },
        )

    return router
