from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class BottleResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    code: str
    name: str
    # Glass, liquid, cap and label art in millimetres; see apps/web/features/bottle/spec.ts.
    spec: dict[str, Any]
    width_mm: float
    height_mm: float
    depth_mm: float
    confidence: Literal["measured", "estimated", "generated"]
    source_urls: list[str] = Field(default_factory=list)
