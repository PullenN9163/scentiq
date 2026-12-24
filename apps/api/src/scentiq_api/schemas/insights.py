"""Collection insight contracts.

Insights are computed from persisted collection and wear history. Custom
fragrances often lack classification metadata, so every breakdown reports how
many items could not be classified rather than silently dropping them.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field


class CountSlice(BaseModel):
    label: str
    count: int


class WeightedSlice(BaseModel):
    label: str
    count: int
    # Share of the classified total, 0..1, rounded to three decimals.
    share: float


class MostWornEntry(BaseModel):
    collection_item_id: UUID
    fragrance_id: UUID
    fragrance_name: str
    brand_name: str
    wear_count: int


class OwnedInsightEntry(MostWornEntry):
    last_worn_at: datetime | None
    user_rating: int | None


class NoteFrequency(BaseModel):
    label: str
    stage: str
    count: int
    share: float


class RedundancyPair(BaseModel):
    first_id: UUID
    first_name: str
    second_id: UUID
    second_name: str
    overlap: float
    shared_accords: list[str]


class CostTotal(BaseModel):
    """An amount in US dollars, and how many bottles it covers."""

    total: str
    bottles: int


class CostSlice(CostTotal):
    label: str


class CostEntry(BaseModel):
    """One owned bottle. Money is a decimal string in US dollars; null when it is not known."""

    collection_item_id: UUID
    fragrance_id: UUID
    fragrance_name: str
    brand_name: str
    size_ml: float | None
    cost: str | None
    # True when `cost` is a shop's price because the member entered none.
    estimated: bool
    per_ml: str | None
    price_today: str | None
    # Who asks `price_today`.
    shop: str | None
    value_left: str | None


class CostAnalysis(BaseModel):
    bottles: int
    paid: CostTotal
    estimated: CostTotal
    # `paid` and `estimated` together.
    cost: CostTotal
    today: CostTotal
    left: CostTotal
    average_per_bottle: str | None
    average_per_ml: str | None
    by_house: list[CostSlice]
    # Each bottle counts once, under its strongest accord.
    by_accord: list[CostSlice]
    # Every owned bottle, most expensive first and unpriced ones last.
    entries: list[CostEntry]


class CollectionInsightsResponse(BaseModel):
    total_items: int
    owned_items: int
    wishlist_items: int
    retired_items: int
    custom_items: int
    # Money is serialised as a decimal string; null when nothing is priced.
    total_purchase_value: str | None
    priced_items: int
    average_rating: float | None
    rated_items: int
    total_wears: int
    wears_last_30_days: int
    distinct_fragrances_worn: int
    most_worn: list[MostWornEntry]
    accords: list[WeightedSlice]
    seasons: list[WeightedSlice]
    occasions: list[WeightedSlice]
    ownership_types: list[CountSlice]
    # Items with no shared-catalog classification to aggregate.
    unclassified_items: int
    least_worn: list[OwnedInsightEntry] = Field(default_factory=list)
    neglected: list[OwnedInsightEntry] = Field(default_factory=list)
    highest_rated: list[OwnedInsightEntry] = Field(default_factory=list)
    note_frequency: list[NoteFrequency] = Field(default_factory=list)
    redundancy_pairs: list[RedundancyPair] = Field(default_factory=list)
    season_coverage_score: float | None = None
    season_evidence_coverage: float = 0
    season_gaps: list[str] = Field(default_factory=list)
    occasion_behavior: list[WeightedSlice] = Field(default_factory=list)
    # Only in the full report.
    costs: CostAnalysis | None = None
