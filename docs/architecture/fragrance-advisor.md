# Fragrance advisor

The Agent uses the same deterministic wear, layering, discovery, collection, and insights services as the rest of ScentIQ. The model interprets questions and explains service results. Recommendation rankings, roles, application order, and spray splits remain domain-service outputs.

## Service boundary

The browser posts to the same-origin Next.js `/api/agent/chat` route. The server-only API client attaches the Clerk session token and forwards to `POST /api/v1/agent/chat`. FastAPI verifies the session and binds the internal member identifier to a read-only tool dispatcher. No tool accepts a member identifier. Private custom fragrances remain subject to the existing visibility predicates.

The API uses Azure OpenAI's stable v1 Responses endpoint with HTTP streaming and function tools. An application policy, versioned `scentiq-agent-v3`, requires fresh tool evidence for anything about the member. Such a question must start with a tool call, and text emitted before one is discarded. A general question, such as the difference between two concentrations, may be answered directly; `done` then carries `grounded: false` and the interface labels the answer as general knowledge. Result cards are constructed exclusively from service results and follow the explanation, at most three per answer.

Provider requests set `store: false` and include a SHA-256 hash of the internal identifier as the safety identifier, so the provider keeps no chat. The current message is bounded to 2,000 characters and the actual HTTP body to 65,536 bytes at both service boundaries.

## Saved chats

A request with `save: true` is stored in `agent_threads` and `agent_messages`, owned by the member. The question is committed before any inference starts, and the answer is written however the stream ends, including when the member stops it. The next question sends the model at most eight earlier turns, each cut to 2,000 characters and 10,000 in total, read from the database rather than from the browser. An answer's cards are reduced to the names it showed.

- `GET /agent/threads` and `GET /agent/threads/{id}` list and open chats; `PATCH` renames one.
- `DELETE /agent/threads/{id}` deletes one and `DELETE /agent/threads` deletes all. Deletion is immediate and permanent, apart from database backups until they expire.
- `replace_message_id` edits or retries an earlier question: it and everything after it are replaced.
- Deleting the account deletes every chat through the foreign keys.
- A chat holds at most 200 messages. Another member's chat is reported as not found.

Without `save`, nothing is stored and the client sends its own recent turns, bounded to eight turns and 12,000 characters. The older interface works this way.

`GET /agent/starters` returns opening questions built from the member's shelf, stored weather and weekday. It never calls the model.

## Tools and bounds

Available tools are `get_today_recommendations`, `get_week_plan`, `get_collection`, `get_collection_insights`, `get_recent_wears`, `get_neglected_fragrances`, `get_discover_recommendations`, `get_layering_suggestions`, `evaluate_layering_stack`, `get_fragrance_detail`, `search_catalog`, and `preview_recommendation`.

Pydantic validates arguments and rejects additional fields. Queries, result counts, dates, enum values, and stack sizes are bounded. User-selected layering stacks require owned fragrances; catalog detail may also return a visible shared fragrance. There are no network-fetch, SQL, shell, code-execution, calendar-write, or other arbitrary tools. Context refresh and domain calculations run locally using a separate worker-owned database session for each serialized tool invocation.

The request allows six total tool attempts and four model turns, with a 45-second overall response deadline. The last turn is not offered tools, so it has to answer. A tool call with invalid arguments is reported back to the model, which can correct it within the same limits. Operators may lower these limits but cannot raise their validated ceilings. Fifteen percent of the time budget is reserved for deterministic fallback. A timed-out worker may finish its finite service operation and close its own session, while the response stops waiting; it never reuses the request's session. Recommendation tools can persist the same recommendation cache used by Today and My Week, but the model cannot accept, reject, wear, or mutate a collection item.

Wear-tool payloads use a card-sized shortlist before the global 24,000-character output limit. Week summaries prioritize seven daily contexts and show one alternative per recommendation; Today shows up to three contexts and two alternatives. The shortlist retains a saved selected alternative and the full card scoring, context, image, and decision fields. Omitted event contexts and alternative options are disclosed in the plan's gaps, with the complete plan available in Today or My Week.

The member's cards keep those full payloads. The model receives a smaller copy, without pictures, versions or internal fields and at most 9,000 characters per result, which keeps the cost of a question down.

## Privacy and telemetry

Tool output excludes member/email identifiers, private notes, calendar titles, descriptions, attendee lists, meeting URLs, raw source payloads, and tokens. Catalog note lists are retained as source evidence; private free-text note fields are removed. Results are bounded before they are forwarded to the model. A member's own typed question is sent to the configured provider, so the UI should not encourage entering credentials or private calendar content.

Agent diagnostics record duration, deployment, policy version, tool count and names, provider failure category, timeout/cancellation, fallback state, and token counts when returned. Raw prompts, conversation turns, tool payloads, provider errors, and secrets are not logged. Saved chats live only in the database. Token counts are usage metadata; ScentIQ does not calculate a price without an operator-supplied pricing source.

## Streaming protocol

The response is UTF-8 `application/x-ndjson` with `Cache-Control: no-store`. Each line is an independent JSON event:

```json
{"type":"thread","thread":{"id":"…","title":"…","updated_at":"…"},"user_message_id":"…","message_id":"…"}
{"type":"status","label":"Thinking…"}
{"type":"tool_started","tool":"get_collection_insights","label":"Comparing your collection…"}
{"type":"tool_finished","tool":"get_collection_insights","detail":"12 bottles, 40 wears"}
{"type":"text_delta","delta":"Your recorded history…"}
{"type":"card","card":{"kind":"insights","data":{"total_wears":40}}}
{"type":"suggestions","items":["What is my shelf missing?"]}
{"type":"done","grounded":true}
```

Cards have the kinds `recommendation`, `week`, `collection`, `insights`, `wears`, `discover`, `layering`, or `fragrance`. Their data uses the corresponding authoritative service response, after privacy filtering. `thread` and `suggestions` are sent only for saved chats, because older clients reject events they do not know. `detail` says in a few words what a tool found, for the "What I checked" trail. `fallback` carries a safe display label. Provider debug events are never forwarded. The browser parser handles fragmented UTF-8 and incomplete lines, rejects unsupported events, bounds response size, and treats a stream without `done` as interrupted.

The composer supports Enter, Shift+Enter, and cancellation. Screen-reader announcements report preparation, completion, or failure rather than reading every token. Cards link to the relevant ScentIQ surfaces; wear cards reuse the normal confirmation flow and layering cards preload the selected owned stack in Layering Lab.

## Failure behavior

With inference disabled, missing deployment configuration, provider errors, invalid tools, exhausted budgets, or timeout, common requests use deterministic intent matching against the same services. The answer is written from the service result, and the response marks that the AI is unavailable or that the monthly allowance is used up. Tool results already gathered are reused. Unsupported requests receive a concise list of supported capabilities; unavailable member context produces a safe retry message. Provider errors and account details are not exposed to the browser.

See the [advisor operations runbook](../runbooks/fragrance-advisor.md) for configuration and deployment prerequisites.
