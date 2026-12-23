"""Bounded model/tool loop, with a plain answer from ScentIQ's own engine when it fails."""

import asyncio
import hashlib
import json
import logging
import re
import time
from collections.abc import AsyncGenerator, AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import uuid4

from scentiq_api.agent.evidence import detail, evidence, follow_ups, narrate
from scentiq_api.agent.policy import AGENT_PROMPT_VERSION, needs_member_data
from scentiq_api.agent.provider import AgentProvider, BudgetExhausted, ToolChoice
from scentiq_api.agent.tools import (
    LOOKUP_TOOLS,
    TOOL_KINDS,
    TOOL_LABELS,
    AgentTools,
    ToolRejected,
    definitions,
)
from scentiq_api.logging import format_runtime_event
from scentiq_api.schemas.agent import AgentChatRequest

logger = logging.getLogger("scentiq_api.diagnostic")
MAX_TOOL_CALLS = 6
MAX_ITERATIONS = 4
MAX_SECONDS = 45.0
MAX_CARDS = 3

# "Show me another option": the member asking to move on from the current pick.
_ANOTHER = re.compile(
    r"\b(?:another|a different|a new)\s+(?:\w+\s+)?"
    r"(?:option|recommendation|suggestion|pick|one|fragrance|scent|perfume|cologne|bottle"
    r"|discovery|blend|stack|layering|combo)\b",
    re.IGNORECASE,
)
_LAYERING = re.compile(r"\b(?:layer\w*|stack|blend|combo)\b", re.IGNORECASE)
_DISCOVERY = re.compile(r"\b(?:discover\w*|buy|try)\b", re.IGNORECASE)


class AgentService:
    def __init__(
        self,
        tools: AgentTools,
        provider: AgentProvider | None,
        *,
        timeout_seconds: float = MAX_SECONDS,
        max_tool_calls: int = MAX_TOOL_CALLS,
        max_iterations: int = MAX_ITERATIONS,
        prompt_version: str = AGENT_PROMPT_VERSION,
    ) -> None:
        self.tools = tools
        self.provider = provider
        self.timeout_seconds = min(timeout_seconds, MAX_SECONDS)
        self.max_tool_calls = min(max_tool_calls, MAX_TOOL_CALLS)
        self.max_iterations = min(max_iterations, MAX_ITERATIONS)
        self.prompt_version = prompt_version

    async def chat(
        self, request: AgentChatRequest, history: list[dict[str, Any]] | None = None
    ) -> AsyncGenerator[dict[str, Any]]:
        """Answer one question. A saved thread passes its own `history`."""
        started = time.monotonic()
        used: list[str] = []
        results: list[tuple[str, Any]] = []
        fallback = False
        text_seen = False
        error_kind: str | None = None
        usage = {"input_tokens": 0, "output_tokens": 0}
        yield {"type": "status", "label": "Thinking…"}
        try:
            # Only an explicit request from the member advances the choice shown across the app.
            # The model itself has read-only tools.
            if _ANOTHER.search(request.message):
                moved = self.next_choice(request.message)
                if moved is not None:
                    for event in moved:
                        yield event
                    yield {"type": "done", "grounded": True}
                    return
            # Keep part of the same deadline for the plain answer.
            async with asyncio.timeout(self.timeout_seconds * 0.85):
                if self.provider is None:
                    raise RuntimeError("Provider unavailable")
                messages: list[dict[str, Any]] = [
                    {"role": "developer", "content": self.tools.moment()}
                ]
                messages += (
                    history
                    if history is not None
                    else [turn.model_dump() for turn in request.history]
                )
                messages.append({"role": "user", "content": request.message})
                identifier = hashlib.sha256(str(self.tools.user_id).encode()).hexdigest()
                personal = needs_member_data(request.message)
                for turn in range(self.max_iterations):
                    choice: ToolChoice = "auto"
                    if personal and not used:
                        choice = "required"
                    elif turn == self.max_iterations - 1 or len(used) >= self.max_tool_calls:
                        # Out of lookups: answer with what is already known.
                        choice = "none"
                    calls: list[dict[str, Any]] = []
                    text_seen = False
                    async for event in self.provider.stream(
                        messages, definitions(), identifier, tool_choice=choice
                    ):
                        if event["type"] == "function_call":
                            calls.append(event)
                            if len(used) + len(calls) > self.max_tool_calls:
                                raise ToolRejected("Tool limit reached")
                        elif event["type"] == "usage":
                            for key in usage:
                                usage[key] += event.get(key) or 0
                        elif event["type"] == "text_delta" and (used or not personal):
                            text_seen = True
                            yield {"type": "text_delta", "delta": event["delta"]}
                    if not calls:
                        if not text_seen:
                            raise ToolRejected("No grounded answer")
                        break
                    if text_seen:
                        yield {"type": "text_delta", "delta": "\n\n"}
                    for call in calls:
                        name = call["name"]
                        if name not in TOOL_LABELS:
                            raise ToolRejected("Unsupported tool")
                        yield {"type": "tool_started", "tool": name, "label": TOOL_LABELS[name]}
                        used.append(name)
                        messages.append(
                            {key: call[key] for key in ("type", "name", "arguments", "call_id")}
                        )
                        try:
                            result = await self.tools.execute_async(name, call["arguments"])
                        except ToolRejected as exc:
                            # Tell the model, so it can correct itself within the same limits.
                            output = json.dumps({"error": str(exc)})
                            yield {"type": "tool_finished", "tool": name, "detail": "Not available"}
                        else:
                            results.append((name, result))
                            output = evidence(result)
                            found = detail(name, result)
                            yield {"type": "tool_finished", "tool": name, "detail": found}
                        messages.append(
                            {
                                "type": "function_call_output",
                                "call_id": call["call_id"],
                                "output": output,
                            }
                        )
                else:
                    raise ToolRejected("Iteration limit reached")
                for event in self.cards(results):
                    yield event
        except asyncio.CancelledError:
            error_kind = "cancelled"
            raise
        except Exception as exc:
            error_kind = "timeout" if isinstance(exc, TimeoutError) else type(exc).__name__
            fallback = True
            yield {
                "type": "fallback",
                "label": (
                    "Scentinel has used this month's AI allowance, so this answer comes straight "
                    "from ScentIQ's own engine."
                    if isinstance(exc, BudgetExhausted)
                    else "Scentinel's AI is unavailable right now, so this answer comes straight "
                    "from ScentIQ's own engine."
                ),
            }
            if text_seen:
                yield {"type": "text_delta", "delta": "\n\n"}
            try:
                remaining = self.timeout_seconds - (time.monotonic() - started)
                if remaining <= 0:
                    raise TimeoutError
                async with asyncio.timeout(remaining):
                    async for event in self.plain_answer(request.message, used, results):
                        yield event
            except asyncio.CancelledError:
                error_kind = "cancelled"
                raise
            except Exception:
                yield {
                    "type": "text_delta",
                    "delta": (
                        "I cannot reach your ScentIQ data right now. Try again in a moment. "
                        "If it keeps happening, check your location in Settings."
                    ),
                }
        finally:
            fields = {
                "duration_ms": round((time.monotonic() - started) * 1000),
                "prompt_version": self.prompt_version,
                "model_deployment": getattr(self.provider, "deployment", None),
                "tool_count": len(used),
                "tool_names": used,
                "model_error": error_kind,
                "fallback_used": fallback,
                "token_usage": usage,
            }
            logger.info(format_runtime_event("agent_request", "INFO", **fields), extra=fields)
        yield {"type": "suggestions", "items": follow_ups(results)}
        yield {"type": "done", "grounded": bool(results)}

    @staticmethod
    def cards(results: list[tuple[str, Any]]) -> list[dict[str, Any]]:
        """The results worth showing: answers first, a lookup only when it is the answer."""
        kept = {name: result for name, result in results if result}
        answers = [name for name in kept if name not in LOOKUP_TOOLS]
        shown = answers[-MAX_CARDS:] or list(kept)[-1:]
        return [
            {"type": "card", "card": {"kind": TOOL_KINDS[name], "data": kept[name]}}
            for name in shown
        ]

    def next_choice(self, message: str) -> list[dict[str, Any]] | None:
        """Move to the next saved option, or None when there is nothing to move on from."""
        surface: Literal["discovery", "layering"] | None = (
            "layering"
            if _LAYERING.search(message)
            else "discovery"
            if _DISCOVERY.search(message)
            else None
        )
        if surface is not None:
            from scentiq_api.schemas.surface_choices import SurfaceChoiceRequest
            from scentiq_api.services.surface_choices import SurfaceChoiceService

            choice = SurfaceChoiceService(self.tools.session).choose(
                self.tools.user_id, surface, SurfaceChoiceRequest(idempotency_key=uuid4())
            )
            self.tools.session.commit()
            if choice.selected is None:
                return None
            data = [choice.selected.model_dump(mode="json")]
            name = (
                "get_layering_suggestions"
                if surface == "layering"
                else "get_discover_recommendations"
            )
            text = narrate(name, data)
            if choice.options_exhausted:
                text += "\n\nThat was the last option in this batch."
            return [
                {"type": "text_delta", "delta": text},
                {"type": "card", "card": {"kind": TOOL_KINDS[name], "data": data}},
                {"type": "suggestions", "items": follow_ups([(name, data)])},
            ]
        from scentiq_api.schemas.wear_recommendations import RecommendationNextRequest
        from scentiq_api.services.recommendation_choices import RecommendationChoiceService
        from scentiq_api.services.wear_recommendations import WearRecommendationService

        plan = WearRecommendationService(self.tools.session).today(self.tools.user_id)
        if not plan.recommendations:
            return None
        current = plan.recommendations[0]
        option = RecommendationChoiceService(self.tools.session).next(
            self.tools.user_id,
            current.id,
            RecommendationNextRequest(
                idempotency_key=uuid4(), expected_fragrance_id=current.fragrance.id
            ),
        )
        self.tools.session.commit()
        if option.fragrance.id == current.fragrance.id:
            return [
                {
                    "type": "text_delta",
                    "delta": (
                        "You have seen every option for today. "
                        "Open Today to start the options over."
                    ),
                }
            ]
        picked = option.model_dump(mode="json")
        name = "get_today_recommendations"
        return [
            {"type": "text_delta", "delta": narrate(name, picked)},
            {"type": "card", "card": {"kind": TOOL_KINDS[name], "data": picked}},
            {"type": "suggestions", "items": follow_ups([(name, picked)])},
        ]

    async def plain_answer(
        self, message: str, used: list[str], results: list[tuple[str, Any]]
    ) -> AsyncIterator[dict[str, Any]]:
        """Answer from the engine alone, reusing anything already looked up."""
        name, args = self.fallback_intent(message)
        have = {tool: result for tool, result in results}
        if name is None or (name not in have and len(used) >= self.max_tool_calls):
            if results:
                tool, result = results[-1]
                yield {"type": "text_delta", "delta": narrate(tool, result)}
                for event in self.cards(results):
                    yield event
                return
            yield {
                "type": "text_delta",
                "delta": (
                    "I can still help with what to wear today, your week, blends from your shelf, "
                    "what you are not wearing, and what to try next. Pick one below or ask again."
                ),
            }
            return
        if name not in have:
            if name == "get_layering_suggestions" and len(used) + 2 <= self.max_tool_calls:
                used.append("get_collection")
                owned = await self.tools.execute_async(
                    "get_collection", '{"status":"owned","limit":30}'
                )
                text = message.casefold()
                matches = sorted(
                    (item for item in owned if item["fragrance"]["name"].casefold() in text),
                    key=lambda item: len(item["fragrance"]["name"]),
                    reverse=True,
                )
                if matches and (
                    len(matches) == 1
                    or len(matches[0]["fragrance"]["name"]) > len(matches[1]["fragrance"]["name"])
                ):
                    args["anchor_fragrance_id"] = matches[0]["fragrance"]["id"]
                elif any(word in text for word in ("with ", "around ")):
                    results.append(("get_collection", owned))
                    yield {
                        "type": "text_delta",
                        "delta": "Which bottle should the blend start from? Name one you own.",
                    }
                    for event in self.cards([("get_collection", owned)]):
                        yield event
                    return
            yield {"type": "tool_started", "tool": name, "label": TOOL_LABELS[name]}
            used.append(name)
            have[name] = await self.tools.execute_async(name, json.dumps(args))
            results.append((name, have[name]))
            yield {"type": "tool_finished", "tool": name, "detail": detail(name, have[name])}
        yield {"type": "text_delta", "delta": narrate(name, have[name])}
        for event in self.cards([(name, have[name])]):
            yield event

    @staticmethod
    def fallback_intent(message: str) -> tuple[str | None, dict[str, Any]]:
        text = message.casefold()
        if any(term in text for term in ("neglect", "rarely", "forgotten", "not wearing")):
            return "get_neglected_fragrances", {}
        if any(term in text for term in ("most worn", "most wear", "worth", "invest", "spent")):
            return "get_collection_insights", {}
        if "week" in text:
            return "get_week_plan", {}
        if any(term in text for term in ("layer", "stack", "combo", "blend")):
            goal = (
                "summer"
                if "summer" in text
                else "winter"
                if "winter" in text
                else "evening"
                if any(word in text for word in ("tonight", "date", "dinner"))
                else None
            )
            triple = any(word in text for word in ("three", "3-", "3 scent"))
            return "get_layering_suggestions", {"stack_size": 3 if triple else 2, "goal": goal}
        if (
            any(term in text for term in ("buy", "missing", "winter", "summer", "discover", "try"))
            and "wear" not in text
        ):
            season = "winter" if "winter" in text else "summer" if "summer" in text else None
            return (
                "get_discover_recommendations",
                {"mode": "seasonal" if season else "balance", "season": season},
            )
        if "tomorrow" in text:
            tomorrow = datetime.now(UTC) + timedelta(days=1)
            return "preview_recommendation", {"recommended_for": tomorrow.isoformat()}
        for word, occasion in (
            ("work", "work"),
            ("office", "work"),
            ("date", "date"),
            ("dinner", "dinner"),
        ):
            if word in text:
                return (
                    "preview_recommendation",
                    {
                        "occasion": occasion,
                        "daypart": "night" if occasion in {"date", "dinner"} else "day",
                    },
                )
        if any(term in text for term in ("wear", "today")):
            return "get_today_recommendations", {}
        if any(term in text for term in ("shelf", "collection", "do i own", "my bottles")):
            return "get_collection_insights", {}
        return None, {}
