"""Azure OpenAI v1 Responses REST stream; credentials never leave the API."""

import asyncio
import json
from collections.abc import AsyncIterator
from functools import lru_cache
from typing import Any, Literal, Protocol

import httpx
from azure.identity import DefaultAzureCredential

from scentiq_api.agent.policy import AGENT_INSTRUCTIONS

ToolChoice = Literal["auto", "required", "none"]

# A reasoning model spends part of this thinking before the first visible word.
MAX_OUTPUT_TOKENS = 2400
# Several compact tool results fit; the monthly allowance is still reserved per request.
MAX_INPUT_BYTES = 64000


TOKEN_SCOPE = "https://ai.azure.com/.default"


@lru_cache(maxsize=4)
def _credential(client_id: str | None) -> DefaultAzureCredential:
    """One sign-in per identity. It keeps its token until that is close to expiring."""
    return DefaultAzureCredential(managed_identity_client_id=client_id)


class BudgetExhausted(RuntimeError):
    """This month's inference allowance is used up."""


class AgentProvider(Protocol):
    def stream(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        safety_identifier: str,
        *,
        tool_choice: ToolChoice,
    ) -> AsyncIterator[dict[str, Any]]: ...


class AzureResponsesProvider:
    def __init__(
        self,
        endpoint: str,
        deployment: str,
        *,
        api_key: str | None = None,
        client_id: str | None = None,
        reasoning_effort: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        base = endpoint.rstrip("/")
        self.url = base + ("/responses" if base.endswith("/openai/v1") else "/openai/v1/responses")
        self.deployment = deployment
        self.api_key = api_key
        self.client_id = client_id
        self.reasoning_effort = reasoning_effort
        self.client = client

    async def stream(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        safety_identifier: str,
        *,
        tool_choice: ToolChoice = "auto",
    ) -> AsyncIterator[dict[str, Any]]:
        headers: dict[str, str] = {}
        if self.api_key:
            headers["api-key"] = self.api_key
        else:
            # The async Azure sign-in needs aiohttp, which the API does not ship.
            token = await asyncio.to_thread(_credential(self.client_id).get_token, TOKEN_SCOPE)
            headers["Authorization"] = "Bearer " + token.token
        payload: dict[str, Any] = {
            "model": self.deployment,
            "instructions": AGENT_INSTRUCTIONS,
            "input": messages,
            "tools": tools,
            "store": False,
            "stream": True,
            "tool_choice": tool_choice,
            "parallel_tool_calls": False,
            "max_output_tokens": MAX_OUTPUT_TOKENS,
            "safety_identifier": safety_identifier,
        }
        if self.reasoning_effort:
            payload["reasoning"] = {"effort": self.reasoning_effort}
            payload["text"] = {"verbosity": "low"}
        if self.client is not None:
            async for event in self._request(self.client, headers, payload):
                yield event
        else:
            async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=5.0)) as client:
                async for event in self._request(client, headers, payload):
                    yield event

    async def _request(
        self, client: httpx.AsyncClient, headers: dict[str, str], payload: dict[str, Any]
    ) -> AsyncIterator[dict[str, Any]]:
        async with client.stream("POST", self.url, headers=headers, json=payload) as response:
            response.raise_for_status()
            completed = False
            async for line in response.aiter_lines():
                if not line.startswith("data:") or line[5:].strip() == "[DONE]":
                    continue
                raw = json.loads(line[5:].strip())
                kind = raw.get("type")
                if kind == "response.output_text.delta":
                    yield {"type": "text_delta", "delta": str(raw.get("delta", ""))}
                elif kind == "response.output_item.done":
                    item = raw.get("item", {})
                    if item.get("type") == "function_call":
                        yield {
                            "type": "function_call",
                            "name": item["name"],
                            "arguments": item["arguments"],
                            "call_id": item["call_id"],
                        }
                elif kind in {"response.completed", "response.incomplete"}:
                    # An answer cut off at the token limit was still billed, so report its usage.
                    completed = True
                    usage = raw.get("response", {}).get("usage", {})
                    yield {
                        "type": "usage",
                        "input_tokens": usage.get("input_tokens"),
                        "output_tokens": usage.get("output_tokens"),
                    }
                    if kind == "response.incomplete":
                        raise RuntimeError("Agent answer was cut off")
                elif kind in {"error", "response.failed"}:
                    raise RuntimeError("Agent provider could not complete")
            if not completed:
                raise RuntimeError("Agent provider stream ended early")


class BudgetedProvider:
    """Reserve every advisor iteration from the same global ranking ledger."""

    def __init__(self, provider: AgentProvider, bind: Any, settings: Any) -> None:
        self.provider = provider
        self.deployment = getattr(provider, "deployment", None)
        self.bind = bind
        self.settings = settings

    async def stream(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        safety_identifier: str,
        *,
        tool_choice: ToolChoice,
    ) -> AsyncIterator[dict[str, Any]]:
        from scentiq_api.services.ai_ranking import request_cost, reserve_budget, settle_budget

        # UTF-8 bytes upper-bound textual token counts, including tool output.
        input_bytes = len(
            json.dumps(
                {"messages": messages, "tools": tools, "instructions": AGENT_INSTRUCTIONS},
                ensure_ascii=False,
            ).encode("utf-8")
        )
        if input_bytes > MAX_INPUT_BYTES:
            raise RuntimeError("Advisor input exceeds inference limit")
        reservation = reserve_budget(
            self.bind,
            self.settings,
            request_cost(self.settings, input_bytes + 4096, MAX_OUTPUT_TOKENS),
        )
        if reservation is None:
            raise BudgetExhausted("Inference budget exhausted")
        settled = False
        async for event in self.provider.stream(
            messages, tools, safety_identifier, tool_choice=tool_choice
        ):
            if event.get("type") == "usage" and not settled:
                input_tokens, output_tokens = event.get("input_tokens"), event.get("output_tokens")
                if (
                    type(input_tokens) is int
                    and type(output_tokens) is int
                    and input_tokens >= 0
                    and output_tokens >= 0
                ):
                    settle_budget(
                        self.bind,
                        reservation,
                        request_cost(self.settings, input_tokens, output_tokens),
                    )
                    settled = True
            yield event
