from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from scentiq_api.schemas.catalog import FragranceSummary

LayeringMode = Literal["safe", "balanced", "contrast", "experimental"]
LayeringGoal = Literal[
    "fresher",
    "warmer",
    "sweeter",
    "darker",
    "cleaner",
    "softer",
    "more_projection",
    "more_intimate",
    "daytime",
    "evening",
    "spring",
    "summer",
    "fall",
    "winter",
]
LayeringRole = Literal["anchor", "bridge", "accent"]
SprayZone = Literal[
    "chest",
    "back_of_neck",
    "neck",
    "wrists",
    "inner_elbows",
    "behind_ears",
    "behind_knees",
]


class LayeringSuggestion(BaseModel):
    first: FragranceSummary
    second: FragranceSummary
    mode: LayeringMode
    score: float
    shared_notes: list[str]
    complementary_accords: list[str]
    season_overlap: float = Field(ge=0, le=1)


class SprayZoneApplication(BaseModel):
    zone: SprayZone
    sprays: int = Field(ge=1, le=3)


class LayeringStackItem(BaseModel):
    fragrance: FragranceSummary
    role: LayeringRole
    application_order: int = Field(ge=1, le=3)
    suggested_sprays: int = Field(ge=1, le=6)
    # Where on the body to apply this scent; empty on blends saved before zones existed.
    zones: list[SprayZoneApplication] = Field(default_factory=list)


class LayeringScoreComponents(BaseModel):
    bridge: float
    complement: float
    season_context: float
    projection_balance: float
    longevity_balance: float
    novelty: float
    user_affinity: float
    redundancy_penalty: float
    overload_penalty: float
    known_pairing: float = 0.5


class BlendTrait(BaseModel):
    """One scent quality and its share of the blend."""

    label: str
    percent: int = Field(ge=0, le=100)


class BlendShare(BaseModel):
    """What one bottle contributes. ``only_here`` is what the others lack."""

    fragrance_id: UUID
    name: str
    percent: int = Field(ge=0, le=100)
    brings: list[str]
    only_here: list[str]


class BlendPhase(BaseModel):
    phase: Literal["opening", "heart", "drydown"]
    traits: list[BlendTrait]


class BlendLink(BaseModel):
    """Two scent qualities that meet. ``ratio`` compares catalog formulas with chance."""

    kind: Literal["shared", "paired", "clash"]
    first: str
    second: str
    first_name: str
    second_name: str
    ratio: float | None = None


class BlendGoalEffect(BaseModel):
    """What a preset changed, as a rank against the catalog before and after."""

    goal: LayeringGoal
    before_percent: int = Field(ge=0, le=100)
    after_percent: int = Field(ge=0, le=100)
    changes: list[str]


class BlendMeasure(BaseModel):
    key: str
    label: str
    percent: int = Field(ge=0, le=100)
    detail: str


class BlendSource(BaseModel):
    title: str
    url: str
    kind: Literal["editorial", "brand", "community"]


class BlendConfidence(BaseModel):
    """How much is recorded about these bottles. It is separate from the score."""

    label: Literal["Low", "Medium", "High"]
    percent: int = Field(ge=0, le=100)
    missing: list[str]
    own_ratings: int = 0


class BlendAnalysis(BaseModel):
    """The numbers behind a blend's score, ready to show."""

    formulas: int
    character: list[BlendTrait]
    shares: list[BlendShare]
    timeline: list[BlendPhase]
    connections: list[BlendLink]
    clashes: list[BlendLink]
    goal_effect: BlendGoalEffect | None = None
    measures: list[BlendMeasure]
    sources: list[BlendSource]
    confidence: BlendConfidence


class LayeringExplanation(BaseModel):
    why_they_fit: list[str]
    what_changes: list[str]
    watch_out_for: list[str]


class LayeringStackSuggestion(BaseModel):
    generation_mode: str = "baseline"
    profile_version: str | None = None
    model_version: str | None = None
    ai_reasons: list[str] = Field(default_factory=list)
    items: list[LayeringStackItem]
    mode: LayeringMode
    goal: LayeringGoal | None = None
    score: float = Field(ge=0, le=1)
    score_percent: int = Field(default=0, ge=0, le=100)
    goal_fit: float | None = Field(default=None, ge=0, le=1)
    score_components: LayeringScoreComponents
    shared_notes: list[str]
    shared_accords: list[str]
    bridge_signals: list[str]
    complementary_signals: list[str]
    best_contexts: list[str]
    reasons: list[str]
    warnings: list[str]
    total_sprays: int
    evidence_coverage: float = Field(ge=0, le=1)
    algorithm_version: str = "layering-v5"
    evidence_label: Literal["limited", "partial", "strong"]
    verdict: Literal[
        "Strong fit",
        "Promising blend",
        "Bold experiment",
        "Tricky balance",
        "Needs a wear test",
    ]
    evidence_summary: Literal[
        "Lots of information",
        "Some information missing",
        "Little information available",
    ]
    explanation: LayeringExplanation
    # Researched pairings that applied to this blend, and what each active filter did to it.
    pairing_evidence: list[str] = Field(default_factory=list)
    filter_effects: list[str] = Field(default_factory=list)
    # Missing on blends stored before layering-v5.
    analysis: BlendAnalysis | None = None


class LayeringStackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    fragrance_ids: list[UUID] = Field(min_length=2, max_length=3)
    mode: LayeringMode = "balanced"
    goal: LayeringGoal | None = None

    @model_validator(mode="after")
    def distinct_items(self) -> LayeringStackRequest:
        if len(set(self.fragrance_ids)) != len(self.fragrance_ids):
            raise ValueError("Choose distinct fragrances")
        return self


class LayeringTuneRequest(LayeringStackRequest):
    """Re-make a blend for a preset. The first bottle stays unless others are locked instead."""

    locked_ids: list[UUID] = Field(default_factory=list, max_length=3)

    @model_validator(mode="after")
    def locked_items_are_in_the_blend(self) -> LayeringTuneRequest:
        if not set(self.locked_ids) <= set(self.fragrance_ids):
            raise ValueError("Lock only fragrances in the blend")
        return self


class LayeringSwap(BaseModel):
    removed: FragranceSummary
    added: FragranceSummary


class LayeringSwapIdea(LayeringSwap):
    """One bottle worth unlocking, and the score it would give."""

    score_percent: int = Field(ge=0, le=100)


class LayeringTuneResponse(BaseModel):
    suggestion: LayeringStackSuggestion
    swaps: list[LayeringSwap]
    best_swap: LayeringSwapIdea | None = None
    alternatives: list[LayeringStackSuggestion]


class LayeringStackSaveRequest(LayeringStackRequest):
    name: str = Field(min_length=1, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)


class LayeringStackRenameRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)


class LayeringStackWearRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    worn_at: datetime | None = None
    rating: int | None = Field(default=None, ge=1, le=5)
    notes: str | None = Field(default=None, max_length=2000)


class LayeringStackRatingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rating: int = Field(ge=1, le=5)


class LayeringStackWearResponse(BaseModel):
    id: UUID
    stack_id: UUID
    worn_at: datetime
    rating: int | None
    notes: str | None


class SavedLayeringStack(BaseModel):
    id: UUID
    name: str
    notes: str | None
    created_at: datetime
    last_worn_at: datetime | None
    average_rating: float | None
    wear_count: int
    suggestion: LayeringStackSuggestion


class LayeringIntelligencePage(BaseModel):
    supported_goals: list[LayeringGoal]
    suggestions: list[LayeringStackSuggestion]
    saved: list[SavedLayeringStack]
