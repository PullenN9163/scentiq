"""What tool results become: compact evidence for the model, and plain words for the member."""

import json
from typing import Any

MAX_EVIDENCE_CHARS = 9000

# Of no use to an answer: pictures, versions and internal bookkeeping.
_NOISE = {
    "image_blob_path",
    "image_url",
    "cutout_code",
    "cutout_foot",
    "slug",
    "is_custom",
    "algorithm_version",
    "model_version",
    "profile_version",
    "generation_mode",
    "context_key",
    "canonical_fragrance_id",
    "score_components",
    # Its findings are already written out in the explanation.
    "analysis",
    "remaining_options",
    "options_exhausted",
    "weather_fetched_at",
    "weather_resolution",
    "source_url",
    "sources",
    "rating_count",
    "evidence_label",
    "purchase_date",
}


class Shortened(list[Any]):
    """The first of a longer list, and how long that was when anyone counted."""

    def __init__(self, rows: list[Any], total: int | None = None) -> None:
        super().__init__(rows)
        self.total = total


def shortened(rows: list[Any], source: list[Any]) -> list[Any]:
    """`rows`, marked as the first of `source` when they are not all of it."""
    if isinstance(source, Shortened):
        return Shortened(rows, source.total)
    return Shortened(rows) if len(rows) < len(source) else rows


def _compact(value: Any, items: int) -> Any:
    if isinstance(value, dict):
        brand = value.get("brand")
        result = {
            key: _compact(item, items)
            for key, item in value.items()
            if key not in _NOISE and item not in (None, "", [], {})
        }
        # A house is its name; its identifier is never needed.
        if isinstance(brand, dict) and brand.get("name"):
            result["brand"] = brand["name"]
        return result
    if isinstance(value, list):
        return [_compact(item, items) for item in value[:items]]
    if isinstance(value, float):
        return round(value, 2)
    if isinstance(value, str):
        return value[:240]
    return value


def evidence(result: Any) -> str:
    """The result as short JSON. Long lists are cut further until it fits."""
    for items in (30, 20, 12, 8, 5, 3):
        body = _compact(result, items)
        if isinstance(result, list):
            # Without this, part of a shelf reads as all of it.
            part = shortened(body, result)
            if isinstance(part, Shortened) and part.total != len(part):
                body = {"showing_first": len(part), "rows": body}
                if part.total is not None:
                    body = {"total": part.total, **body}
        text = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
        if len(text) <= MAX_EVIDENCE_CHARS:
            return text
    return text[:MAX_EVIDENCE_CHARS]


def _rows(value: Any) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _found(result: Any, rows: list[dict[str, Any]]) -> int:
    return (result.total if isinstance(result, Shortened) else None) or len(rows)


def _picks(result: Any) -> list[dict[str, Any]]:
    if not isinstance(result, dict):
        return []
    return _rows(result["recommendations"]) if "recommendations" in result else [result]


def _name(row: Any) -> str | None:
    scent = row.get("fragrance") if isinstance(row, dict) else None
    name = scent.get("name") if isinstance(scent, dict) else None
    if name is None and isinstance(row, dict):
        name = row.get("fragrance_name")
    return name if isinstance(name, str) else None


def _names(rows: list[dict[str, Any]], limit: int = 3) -> list[str]:
    return [name for name in (_name(row) for row in rows) if name][:limit]


def _blend(stack: dict[str, Any]) -> str:
    return " + ".join(_names(_rows(stack.get("items"))))


def _join(names: list[str]) -> str:
    bold = [f"**{name}**" for name in names]
    if len(bold) < 2:
        return "".join(bold)
    return ", ".join(bold[:-1]) + " and " + bold[-1]


def _count(number: int, word: str, plural: str | None = None) -> str:
    return f"{number} {word if number == 1 else plural or word + 's'}"


def _sentence(text: str) -> str:
    text = text.strip()
    if not text:
        return ""
    return text[0].upper() + text[1:] + ("" if text[-1] in ".!?" else ".")


def detail(name: str, result: Any) -> str | None:
    """A few words on what a tool found, for the "what I checked" trail."""
    rows = _rows(result)
    found_rows = _found(result, rows)
    if name in {"get_collection", "search_catalog"}:
        return _count(found_rows, "fragrance") if rows else "Nothing found"
    if name in {"get_today_recommendations", "preview_recommendation"}:
        context = (_picks(result) or [{}])[0].get("context") or {}
        facts = [context.get("condition"), context.get("occasion")]
        return ", ".join(str(fact) for fact in facts if fact) or None
    if name == "get_week_plan":
        return _count(len(_picks(result)), "day")
    if name == "get_collection_insights" and isinstance(result, dict):
        owned = _count(int(result.get("owned_items") or 0), "bottle")
        return f"{owned}, {_count(int(result.get('total_wears') or 0), 'wear')}"
    if name == "get_recent_wears":
        return _count(found_rows, "wear")
    if name == "get_neglected_fragrances":
        return _count(found_rows, "bottle")
    if name in {"get_layering_suggestions", "evaluate_layering_stack"}:
        return _count(found_rows if rows else 1 if isinstance(result, dict) else 0, "blend")
    if name == "get_discover_recommendations":
        return _count(found_rows, "suggestion")
    if name == "get_fragrance_detail" and isinstance(result, dict):
        found = result.get("name")
        return found if isinstance(found, str) else None
    return None


def follow_ups(results: list[tuple[str, Any]]) -> list[str]:
    """Up to three next questions, worded with what was just shown."""
    if not results:
        return ["What should I wear today?", "Suggest a blend from my shelf"]
    name, result = results[-1]
    rows = _rows(result)
    asks: list[str] = []
    if name in {"get_today_recommendations", "preview_recommendation"}:
        pick = (_picks(result) or [{}])[0]
        if first := _name(pick):
            asks.append(f"What could I layer with {first}?")
            if other := _names(_rows(pick.get("alternatives")), 1):
                asks.append(f"Why {first} over {other[0]}?")
        asks.append("Plan the rest of my week")
    elif name == "get_week_plan":
        asks = ["Which day is the hardest to dress for?", "What am I not wearing enough?"]
    elif name in {"get_layering_suggestions", "evaluate_layering_stack"}:
        stack = rows[0] if rows else result if isinstance(result, dict) else {}
        asks = ["Make it fresher", "Make it last longer"]
        if members := _names(_rows(stack.get("items")), 1):
            asks.append(f"What else goes with {members[0]}?")
    elif name in {"get_discover_recommendations", "search_catalog"}:
        if names := _names(rows, 2):
            asks.append(f"Which of my bottles is closest to {names[0]}?")
            asks.append(f"Tell me more about {names[-1]}")
        asks.append("What is my shelf missing?")
    elif name == "get_fragrance_detail" and isinstance(result, dict) and result.get("name"):
        asks = [f"When should I wear {result['name']}?", f"What layers with {result['name']}?"]
    elif name == "get_neglected_fragrances":
        if names := _names(rows, 1):
            asks.append(f"When would {names[0]} suit me?")
        asks += ["Work one into my week", "Can I blend any of these?"]
    else:
        asks = ["What am I not wearing enough?", "What is my shelf missing?"]
    return [ask for ask in dict.fromkeys(asks) if len(ask) <= 90][:3]


def narrate(name: str, result: Any) -> str:
    """A short, true answer built only from the result, for when the model is unavailable."""
    rows = _rows(result)
    if name in {"get_today_recommendations", "preview_recommendation"}:
        picks = _picks(result)
        if not picks or not (first := _name(picks[0])):
            return (
                "I have nothing to recommend yet. Add a few bottles in Collection and set your "
                "location in Settings, and I can match them to your day."
            )
        pick = picks[0]
        sprays = pick.get("recommended_sprays")
        text = f"Wear **{first}**"
        if isinstance(sprays, int):
            text += f", {_count(sprays, 'spray')}"
        text += ". " + " ".join(_sentence(str(reason)) for reason in pick.get("reasons", [])[:2])
        if others := _names(_rows(pick.get("alternatives")), 2):
            text += f"\n\nIf that is not the mood, try {_join(others)}."
        return text
    if name == "get_week_plan":
        picks = _picks(result)
        if not picks:
            return "There is no week to plan yet. Add a few bottles in Collection first."
        names = _names(picks, 7)
        distinct = list(dict.fromkeys(names))
        return (
            f"Your next {_count(len(picks), 'day')} use {_count(len(distinct), 'bottle')}: "
            f"{_join(distinct)}. Open Week to change a day."
        )
    if name in {"get_layering_suggestions", "evaluate_layering_stack"}:
        stacks = rows or ([result] if isinstance(result, dict) and result else [])
        if not stacks:
            return "I need at least two bottles on your shelf before I can suggest a blend."
        stack = stacks[0]
        text = f"Try **{_blend(stack)}**"
        if isinstance(stack.get("score_percent"), int) and stack["score_percent"]:
            text += f", a {stack['score_percent']}% match"
        text += ". " + " ".join(_sentence(str(reason)) for reason in stack.get("reasons", [])[:2])
        parts = [
            f"{_count(item['suggested_sprays'], 'spray')} of {_name(item)}"
            for item in _rows(stack.get("items"))
            if isinstance(item.get("suggested_sprays"), int) and _name(item)
        ]
        if parts:
            text += "\n\nStart with " + ", then ".join(parts) + "."
        return text
    if name == "get_discover_recommendations":
        names = _names(rows)
        if not names:
            return "I found nothing new to suggest. Add more bottles or tastes and ask again."
        text = f"Worth trying: {_join(names)}."
        if rows[0].get("reasons"):
            text += f" {names[0]}: {_sentence(str(rows[0]['reasons'][0]))}"
        return text
    if name == "search_catalog":
        names = _names(rows)
        return f"I found {_join(names)}." if names else "I could not find that in the catalog."
    if name == "get_neglected_fragrances":
        names = _names(rows)
        if not names:
            return "Nothing on your shelf stands out as neglected."
        return (
            f"You have gone longest without {_join(names)}. Wears you did not log are not counted."
        )
    if name == "get_collection_insights" and isinstance(result, dict):
        text = (
            f"You own {_count(int(result.get('owned_items') or 0), 'bottle')} and have logged "
            f"{_count(int(result.get('total_wears') or 0), 'wear')}."
        )
        if most := _names(_rows(result.get("most_worn"))):
            text += f" You reach most for {_join(most)}."
        accords = [
            str(row["label"]) for row in _rows(result.get("accords"))[:3] if row.get("label")
        ]
        if accords:
            text += f" Your shelf leans {', '.join(accords).lower()}."
        return text
    if name == "get_collection":
        return (
            f"I found {_count(_found(result, rows), 'fragrance')} in your collection."
            if rows
            else "I found nothing like that in your collection. You can add bottles in Collection."
        )
    return "Here is what ScentIQ has on that."
