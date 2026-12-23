"""Bottle shapes, their pictures, and loading both designs and links into the catalog."""

from typing import Any, Literal
from uuid import UUID

from azure.core.exceptions import AzureError, ResourceNotFoundError
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from scentiq_api.errors import not_found, service_unavailable
from scentiq_api.models import Fragrance, FragranceBottle, FragranceSource, UserCollectionItem
from scentiq_api.storage.images import ImageStorage

CATALOG_SOURCE = "fragrantica"
# The designs name real houses and carry their marks, so they are kept in private storage and
# never in the repository. Upload the pictures a catalog names before the catalog itself.
STORED_CATALOG = "bottles/catalog.json"
# Any fixed number: it keeps two starting replicas from loading at the same moment.
_LOAD_LOCK = 7_203_114
CODE_PATTERN = r"^[a-z0-9][a-z0-9-]{2,89}$"
# Widths of the cut-out picture in pixels, then the label's print and its metal mask.
BottlePicture = Literal["240", "480", "600", "ink", "foil"]


def picture_path(code: str, picture: BottlePicture) -> str:
    return f"bottles/{code}/{picture}.webp"


class BottleDesign(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(pattern=CODE_PATTERN)
    name: str = Field(min_length=1, max_length=255)
    spec: dict[str, Any]
    width_mm: float = Field(gt=0)
    height_mm: float = Field(gt=0)
    depth_mm: float = Field(gt=0)
    confidence: Literal["measured", "estimated", "generated"]
    source_urls: list[str] = Field(default_factory=list)
    # Fragrantica record numbers of the catalog fragrances sold in this bottle.
    records: list[str] = Field(default_factory=list)


class BottleService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def get(self, code: str) -> FragranceBottle:
        bottle = self.session.get(FragranceBottle, code)
        if bottle is None:
            raise not_found("Bottle not found")
        return bottle

    def load(self, designs: list[BottleDesign]) -> dict[str, int]:
        """Make the stored bottles match `designs`. Running it again changes nothing."""
        codes = {design.code for design in designs}
        records = {record: design.code for design in designs for record in design.records}
        if len(codes) != len(designs):
            raise ValueError("Two bottles share a code")
        if len(records) != sum(len(set(design.records)) for design in designs):
            raise ValueError("A fragrance is linked to two bottles")
        # Merged catalog rows can carry several records; any of them finds the fragrance.
        wanted = {
            row.fragrance_id: records[row.source_record_id]
            for row in self.session.execute(
                select(FragranceSource.fragrance_id, FragranceSource.source_record_id)
                .where(
                    FragranceSource.source == CATALOG_SOURCE,
                    FragranceSource.source_record_id.in_(records),
                )
                .order_by(FragranceSource.source_record_id)
            )
        }

        stored = {bottle.code: bottle for bottle in self.session.scalars(select(FragranceBottle))}
        for design in designs:
            values = design.model_dump(exclude={"records"})
            if (bottle := stored.get(design.code)) is None:
                self.session.add(FragranceBottle(**values))
            else:
                for key, value in values.items():
                    if getattr(bottle, key) != value:
                        setattr(bottle, key, value)
        self.session.flush()

        # Only shared catalog rows: a member's own entry keeps the member's own picture.
        shared = Fragrance.owner_user_id.is_(None)
        current = {
            row.id: row.bottle_code
            for row in self.session.execute(
                select(Fragrance.id, Fragrance.bottle_code).where(
                    shared, Fragrance.bottle_code.is_not(None) | Fragrance.id.in_(wanted)
                )
            )
        }
        # `updated_at` drives recommendation caches; a new picture must not disturb them.
        for fragrance_id, code in current.items():
            if code != (target := wanted.get(fragrance_id)):
                self.session.execute(
                    update(Fragrance)
                    .where(Fragrance.id == fragrance_id)
                    .values(bottle_code=target, updated_at=Fragrance.updated_at)
                    .execution_options(synchronize_session=False)
                )
        retired = stored.keys() - codes
        if retired:
            self.session.execute(delete(FragranceBottle).where(FragranceBottle.code.in_(retired)))
        return {
            "bottles": len(designs),
            "added": len(codes - stored.keys()),
            "removed": len(retired),
            "linked": sum(fragrance_id in current for fragrance_id in wanted),
            "unknown_records": len(records) - len(wanted),
        }

    def owned_without_bottle(self) -> list[UUID]:
        """Shared catalog fragrances on any shelf that still lack a bottle, never whose."""
        return list(
            self.session.scalars(
                select(Fragrance.id)
                .where(
                    Fragrance.owner_user_id.is_(None),
                    Fragrance.bottle_code.is_(None),
                    Fragrance.id.in_(
                        select(UserCollectionItem.fragrance_id).where(
                            UserCollectionItem.status == "owned"
                        )
                    ),
                )
                .order_by(Fragrance.id)
            )
        )


def read_designs(data: bytes) -> list[BottleDesign]:
    return TypeAdapter(list[BottleDesign]).validate_json(data)


def load_stored(session: Session, storage: ImageStorage) -> dict[str, int] | None:
    """Bring the catalog in line with the stored designs. None, and no change, without any."""
    try:
        designs = read_designs(storage.read(STORED_CATALOG))
    except FileNotFoundError, ResourceNotFoundError:
        return None
    if not designs:
        raise ValueError("The stored bottle catalog is empty")
    if session.get_bind().dialect.name == "postgresql":
        session.execute(select(func.pg_advisory_xact_lock(_LOAD_LOCK)))
    summary = BottleService(session).load(designs)
    session.commit()
    return summary


def read_picture(storage: ImageStorage, code: str, picture: BottlePicture) -> bytes:
    try:
        return storage.read(picture_path(code, picture))
    except (FileNotFoundError, ResourceNotFoundError) as error:
        raise not_found("Bottle picture not found") from error
    except AzureError as error:
        raise service_unavailable(
            "image_storage_unavailable", "Image storage is temporarily unavailable."
        ) from error
