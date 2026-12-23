"""Opening questions for Scentinel, worded with the member's own shelf, weather and week."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from scentiq_api.models import Fragrance, UserCollectionItem, WearLog, WeatherSnapshot
from scentiq_api.repositories import UserRepository, WeatherRepository
from scentiq_api.schemas.agent import AgentStarter
from scentiq_api.services.weather import zone_for

# A bottle is worth bringing back after about three weeks unworn.
NEGLECT = timedelta(days=21)
MAX_NAME = 40


def _weather_words(day: WeatherSnapshot | None) -> str | None:
    if day is None:
        return None
    condition = (day.condition or "").casefold()
    if "snow" in condition:
        return "a snowy day"
    if "rain" in condition or "drizzle" in condition or "storm" in condition:
        return "a rainy day"
    high = float(day.temperature_celsius)
    if high >= 27:
        return "a hot day"
    if high <= 7:
        return "a cold day"
    return None


def _shelf(session: Session, user_id: UUID) -> list[tuple[str, datetime | None, int]]:
    """Owned bottles with their last wear and wear count."""
    rows = session.execute(
        select(Fragrance.name, func.max(WearLog.worn_at), func.count(WearLog.id))
        .select_from(UserCollectionItem)
        .join(Fragrance, Fragrance.id == UserCollectionItem.fragrance_id)
        .outerjoin(WearLog, WearLog.collection_item_id == UserCollectionItem.id)
        .where(UserCollectionItem.user_id == user_id, UserCollectionItem.status == "owned")
        .group_by(UserCollectionItem.id, Fragrance.name)
        .order_by(Fragrance.name)
    )
    return [(name, _aware(last), wears) for name, last, wears in rows]


def _aware(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=UTC) if value is not None and value.tzinfo is None else value


def _week_ask(today: date) -> AgentStarter:
    # From Thursday the weekend is the nearer question.
    if today.weekday() in {3, 4, 5}:
        return AgentStarter(
            label="Sort out my weekend", question="What should I wear this weekend?"
        )
    return AgentStarter(label="Plan my week", question="Plan my week for me")


def starters(session: Session, user_id: UUID, *, now: datetime | None = None) -> list[AgentStarter]:
    moment = now or datetime.now(UTC)
    preferences = UserRepository(session).get_preferences(user_id)
    today = moment.astimezone(zone_for(preferences.timezone if preferences else None)).date()
    shelf = _shelf(session, user_id)
    if not shelf:
        return [
            AgentStarter(
                label="Help me find a first bottle",
                question="I am just starting out. How do I find a first fragrance I will love?",
            ),
            AgentStarter(
                label="EDT or EDP?",
                question="What is the difference between eau de toilette and eau de parfum?",
            ),
            AgentStarter(label="How layering works", question="How does layering fragrances work?"),
            AgentStarter(
                label="Make it last longer", question="How can a fragrance last longer on skin?"
            ),
        ]
    weather = _weather_words(WeatherRepository(session).get_day(user_id, today))
    asks = [
        AgentStarter(
            label=f"What suits {weather}?" if weather else "What should I wear today?",
            question=f"What should I wear today? It looks like {weather}."
            if weather
            else "What should I wear today?",
        ),
        _week_ask(today),
    ]
    named = [entry for entry in shelf if len(entry[0]) <= MAX_NAME]
    resting = [entry for entry in named if entry[1] is None or entry[1] < moment - NEGLECT]
    if resting:
        oldest = min(resting, key=lambda entry: entry[1] or datetime.min.replace(tzinfo=UTC))
        asks.append(
            AgentStarter(
                label=f"Bring back {oldest[0]}",
                question=f"I have not worn {oldest[0]} in a while. When would it suit me?",
            )
        )
    if len(shelf) > 1 and named:
        favourite = max(named, key=lambda entry: entry[2])
        asks.append(
            AgentStarter(
                label=f"Blend with {favourite[0]}",
                question=f"What on my shelf can I layer with {favourite[0]}?",
            )
        )
    if len(asks) < 4:
        asks.append(
            AgentStarter(label="What is my shelf missing?", question="What is my shelf missing?")
        )
    return asks[:4]
