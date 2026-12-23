from pydantic import BaseModel

from scentiq_api.schemas.catalog import FragranceSummary


class MoodShelf(BaseModel):
    key: str
    title: str
    # The accords the mood is made of, in words.
    blurb: str
    items: list[FragranceSummary]


class HouseTile(BaseModel):
    name: str
    slug: str
    # Every fragrance of theirs in the catalog, not only the popular ones.
    fragrances: int
    # Their best-known fragrance.
    cover: FragranceSummary


class NoteTile(BaseModel):
    name: str
    slug: str


class LikeShelf(BaseModel):
    """What people say a bottle on the member's shelf reminds them of."""

    owned: FragranceSummary
    items: list[FragranceSummary]


class DiscoveryShelvesResponse(BaseModel):
    like: list[LikeShelf]
    moods: list[MoodShelf]
    houses: list[HouseTile]
    notes: list[NoteTile]
