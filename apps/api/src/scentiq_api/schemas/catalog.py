from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from scentiq_api.schemas.enums import NoteStage, Occasion, Projection, Season


class BrandResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    slug: str
    country: str | None = None


class FragranceSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    concentration: str | None
    release_year: int | None
    image_blob_path: str | None
    image_url: str | None = None
    # Set when ScentIQ cut the bottle's picture out itself; see services/cutouts.py.
    cutout_code: str | None = None
    # How far down its picture the bottle stands, 0 to 1, when that is not the usual place.
    cutout_foot: float | None = None
    # The cheapest current offer in US dollars, as a decimal string, the shop asking it, and the
    # bottle it is for, without which it could be a travel spray or a full bottle.
    price_from: str | None = None
    price_from_shop: str | None = None
    price_from_ml: float | None = None
    gender: Literal["male", "female", "unisex"] | None = None
    olfactory_family: str | None = None
    rating_average: float | None = None
    rating_count: int | None = None
    top_accords: list[str] = Field(default_factory=list)
    longevity_score: float | None
    projection_level: Projection | None
    brand: BrandResponse
    # True for the caller's own private entry, false for a shared curated one.
    is_custom: bool = False


class NoteResponse(BaseModel):
    id: UUID
    name: str
    slug: str
    stage: NoteStage
    weight: float | None = None


class AccordResponse(BaseModel):
    id: UUID
    name: str
    slug: str
    weight: float


class SeasonResponse(BaseModel):
    season: Season
    weight: float


class OccasionResponse(BaseModel):
    occasion: Occasion
    weight: float


class PerfumerResponse(BaseModel):
    id: UUID
    name: str
    slug: str


class CommunityResponse(BaseModel):
    longevity_average: float | None = None
    longevity_votes: int | None = None
    sillage_average: float | None = None
    sillage_votes: int | None = None
    price_value_average: float | None = None
    price_value_votes: int | None = None
    have_count: int | None = None
    had_count: int | None = None
    want_count: int | None = None
    perceived_female: int | None = None
    perceived_female_leaning: int | None = None
    perceived_unisex: int | None = None
    perceived_male_leaning: int | None = None
    perceived_male: int | None = None
    day_votes: int | None = None
    night_votes: int | None = None
    voters: int | None = None
    captured_at: datetime | None = None


class SourceResponse(BaseModel):
    source: str
    url: str | None


class OfferResponse(BaseModel):
    """What one shop asked for one bottle size, in US dollars."""

    shop: str
    size_ml: float
    price: str
    price_per_ml: str
    # The listing, when the search gave one.
    url: str | None
    seen_at: datetime


class FragranceDetail(FragranceSummary):
    description: str | None
    product_line: str | None
    notes: list[NoteResponse]
    accords: list[AccordResponse]
    seasons: list[SeasonResponse]
    occasions: list[OccasionResponse]
    perfumers: list[PerfumerResponse]
    community: CommunityResponse | None
    similar: list[FragranceSummary]
    sources: list[SourceResponse]
    # Cheapest first.
    offers: list[OfferResponse] = Field(default_factory=list)
    # When a search of the shops last gave an answer. Null when none ever did.
    prices_checked_at: datetime | None = None


class FragranceCreateRequest(BaseModel):
    """A private custom fragrance.

    Brand, name and concentration are required; the descriptive and
    classification metadata a curated entry carries is optional here, and
    insights report what is missing rather than guessing.
    """

    model_config = ConfigDict(extra="forbid")

    brand_name: str = Field(min_length=1, max_length=120)
    name: str = Field(min_length=1, max_length=255)
    concentration: str = Field(min_length=1, max_length=40)
    release_year: int | None = Field(default=None, ge=1700, le=2100)
    description: str | None = Field(default=None, max_length=4000)
    longevity_score: float | None = Field(default=None, ge=0, le=10)
    projection_level: Projection | None = None

    @field_validator("brand_name", "name", "concentration")
    @classmethod
    def require_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Value must not be blank")
        return stripped

    @field_validator("description")
    @classmethod
    def blank_to_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None
