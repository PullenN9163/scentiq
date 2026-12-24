"""Cut-out bottle pictures, and loading what is known about them into the catalog."""

import re
from collections.abc import Iterable, Iterator
from itertools import batched
from typing import Annotated, Literal
from uuid import UUID

from azure.core.exceptions import AzureError, ResourceNotFoundError
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import ColumnElement, Table, and_, bindparam, func, or_, select, update
from sqlalchemy.orm import Session

from scentiq_api.errors import not_found, service_unavailable
from scentiq_api.models import Fragrance, FragranceSource, UserCollectionItem
from scentiq_api.storage.images import ImageStorage

# Most fragrances use the catalog site's own cut-out, whose address follows from the photo's.
CATALOG_SOURCE = "fragrantica"
CATALOG_PHOTO = "https://fimgs.net/mdimg/perfume/375x500.{}.jpg"
# The rest are cut out by ScentIQ and kept in private storage. Upload the pictures a catalog
# names before the catalog itself.
STORED_CATALOG = "cutouts/catalog.json"
# Any fixed number: it keeps two starting replicas from loading at the same moment.
_LOAD_LOCK = 7_203_114
CODE_PATTERN = r"^[a-z0-9][a-z0-9-]{2,89}$"
# A code that means "the cut-out the catalog site keeps under this number", for a fragrance that
# has no page of its own there. The web app turns it into an address (apps/web/lib/cutout.ts).
SHARED_CODE = "catalog-{}"
_SHARED_CODE_PATTERN = re.compile(r"catalog-\d+")
CutoutWidth = Literal["375", "750"]
Foot = Annotated[float, Field(gt=0, le=1)]


def picture_path(code: str, width: CutoutWidth) -> str:
    return f"cutouts/{code}/{width}.webp"


class StoredCutout(BaseModel):
    """A picture ScentIQ cut out itself. Its bottle always stands at the usual height."""

    model_config = ConfigDict(extra="forbid")

    code: str = Field(pattern=CODE_PATTERN)
    source: str
    record: str
    # Where the photo came from, so it can be credited or taken down.
    page_url: str
    image_url: str

    @field_validator("code")
    @classmethod
    def is_not_shared(cls, code: str) -> str:
        if _SHARED_CODE_PATTERN.fullmatch(code):
            raise ValueError("Codes of this form belong to the catalog site's pictures")
        return code


class SharedCutout(BaseModel):
    """A fragrance listed twice, whose other entry is the one with a picture."""

    model_config = ConfigDict(extra="forbid")

    source: str
    record: str
    # The other entry's number on the catalog site.
    like: str = Field(pattern=r"^\d{1,9}$")


class CutoutCatalog(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # How far down its picture a bottle stands, by catalog record. Only those that stand
    # somewhere unusual are listed; the web app knows the usual place.
    feet: dict[str, Foot] = Field(default_factory=dict)
    stored: list[StoredCutout] = Field(default_factory=list)
    shared: list[SharedCutout] = Field(default_factory=list)


def has_no_picture() -> ColumnElement[bool]:
    """True of a fragrance that the app can only show as a plain bottle."""
    return and_(
        Fragrance.cutout_code.is_(None),
        or_(
            Fragrance.image_url.is_(None),
            Fragrance.image_url.not_like(CATALOG_PHOTO.format("%")),
        ),
    )


class CutoutService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def _linked(
        self, source: str, records: Iterable[str]
    ) -> Iterator[tuple[UUID, str, str | None]]:
        """Shared catalog rows by source record. A member's own entry keeps its own picture."""
        for batch in batched(sorted(records), 5_000, strict=False):
            rows = self.session.execute(
                select(
                    FragranceSource.fragrance_id,
                    FragranceSource.source_record_id,
                    Fragrance.image_url,
                )
                .join(Fragrance, Fragrance.id == FragranceSource.fragrance_id)
                .where(
                    FragranceSource.source == source,
                    FragranceSource.source_record_id.in_(batch),
                    Fragrance.owner_user_id.is_(None),
                )
                .order_by(FragranceSource.source_record_id)
            )
            yield from ((row[0], row[1], row[2]) for row in rows)

    def load(self, catalog: CutoutCatalog) -> dict[str, int]:
        """Make the stored cut-outs match `catalog`. Running it again changes nothing."""
        pictures: dict[str, dict[str, tuple[str, float | None]]] = {}
        for source, record, picture in (
            *((item.source, item.record, (item.code, None)) for item in catalog.stored),
            *(
                (
                    item.source,
                    item.record,
                    (SHARED_CODE.format(item.like), catalog.feet.get(item.like)),
                )
                for item in catalog.shared
            ),
        ):
            if pictures.setdefault(source, {}).setdefault(record, picture) != picture:
                raise ValueError("A fragrance is linked to two cut-outs")

        wanted: dict[UUID, tuple[str | None, float | None]] = {}
        for fragrance_id, record, image_url in self._linked(CATALOG_SOURCE, catalog.feet):
            # Merged rows carry several records; only the one pictured says where it stands.
            if image_url == CATALOG_PHOTO.format(record):
                wanted[fragrance_id] = (None, catalog.feet[record])
        for source, records in pictures.items():
            for fragrance_id, record, _ in self._linked(source, records):
                wanted[fragrance_id] = records[record]

        current: dict[UUID, tuple[str | None, float | None]] = {
            row.id: (row.cutout_code, row.cutout_foot)
            for row in self.session.execute(
                select(Fragrance.id, Fragrance.cutout_code, Fragrance.cutout_foot).where(
                    or_(Fragrance.cutout_code.is_not(None), Fragrance.cutout_foot.is_not(None))
                )
            )
        }
        nothing = (None, None)
        changes = [
            {"row": fragrance_id, "code": code, "foot": foot}
            for fragrance_id in current.keys() | wanted.keys()
            if (target := wanted.get(fragrance_id, nothing)) != current.get(fragrance_id, nothing)
            for code, foot in (target,)
        ]
        if changes:
            table = Fragrance.__table__
            assert isinstance(table, Table)
            # `updated_at` drives recommendation caches; a new picture must not disturb them.
            self.session.connection().execute(
                update(table)
                .where(table.c.id == bindparam("row"))
                .values(
                    cutout_code=bindparam("code"),
                    cutout_foot=bindparam("foot"),
                    updated_at=table.c.updated_at,
                ),
                changes,
            )
            self.session.expire_all()
        return {
            "changed": len(changes),
            "feet": sum(foot is not None for _, foot in wanted.values()),
            "shared": sum(
                bool(code and _SHARED_CODE_PATTERN.fullmatch(code)) for code, _ in wanted.values()
            ),
            "stored": sum(
                bool(code and not _SHARED_CODE_PATTERN.fullmatch(code))
                for code, _ in wanted.values()
            ),
        }

    def owned_without_picture(self) -> list[UUID]:
        """Shared catalog fragrances on any shelf that have no bottle picture, never whose."""
        return list(
            self.session.scalars(
                select(Fragrance.id)
                .where(
                    Fragrance.owner_user_id.is_(None),
                    has_no_picture(),
                    Fragrance.id.in_(
                        select(UserCollectionItem.fragrance_id).where(
                            UserCollectionItem.status.in_(("owned", "wishlist"))
                        )
                    ),
                )
                .order_by(Fragrance.id)
            )
        )


def read_catalog(data: bytes) -> CutoutCatalog:
    catalog = CutoutCatalog.model_validate_json(data)
    if not (catalog.feet or catalog.stored or catalog.shared):
        raise ValueError("The cut-out catalog is empty")
    return catalog


def load_stored(session: Session, storage: ImageStorage) -> dict[str, int] | None:
    """Bring the database in line with the stored catalog. None, and no change, without one."""
    try:
        catalog = read_catalog(storage.read(STORED_CATALOG))
    except FileNotFoundError, ResourceNotFoundError:
        return None
    if session.get_bind().dialect.name == "postgresql":
        session.execute(select(func.pg_advisory_xact_lock(_LOAD_LOCK)))
    summary = CutoutService(session).load(catalog)
    session.commit()
    return summary


def read_picture(storage: ImageStorage, code: str, width: CutoutWidth) -> bytes:
    try:
        return storage.read(picture_path(code, width))
    except (FileNotFoundError, ResourceNotFoundError) as error:
        raise not_found("Bottle picture not found") from error
    except AzureError as error:
        raise service_unavailable(
            "image_storage_unavailable", "Image storage is temporarily unavailable."
        ) from error
