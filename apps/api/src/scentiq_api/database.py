from collections.abc import Callable
from contextvars import ContextVar
from dataclasses import dataclass
from time import perf_counter
from typing import Any, Protocol, runtime_checkable

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

DatabaseProbe = Callable[[], None]
SessionFactory = sessionmaker[Session]


@dataclass
class QueryStats:
    count: int = 0
    duration_ms: float = 0.0


# A mutable request-local object also works in FastAPI's synchronous worker threads.
query_stats: ContextVar[QueryStats | None] = ContextVar("query_stats", default=None)


def instrument_queries(engine: Engine) -> None:
    """Measure completed cursor executions without retaining SQL or bind parameters."""

    @event.listens_for(engine, "before_cursor_execute", named=True)
    def start(context: Any, **_: object) -> None:
        if context is not None and query_stats.get() is not None:
            context._scentiq_start = perf_counter()

    @event.listens_for(engine, "after_cursor_execute", named=True)
    def finish(context: Any, **_: object) -> None:
        stats = query_stats.get()
        started = getattr(context, "_scentiq_start", None)
        if stats is not None and started is not None:
            stats.count += 1
            stats.duration_ms += (perf_counter() - started) * 1000


@runtime_checkable
class _DisposableDatabaseProbe(Protocol):
    def __call__(self) -> None: ...

    def dispose(self) -> None: ...


class _SQLAlchemyDatabaseProbe:
    def __init__(self, database_url: str) -> None:
        # Readiness must stay independent of application pool contention.
        self._engine: Engine = create_engine(
            database_url,
            pool_size=1,
            max_overflow=0,
            pool_timeout=1,
            connect_args={"connect_timeout": 3},
        )

    def __call__(self) -> None:
        with self._engine.connect() as connection:
            connection.execute(text("SELECT 1"))

    def dispose(self) -> None:
        self._engine.dispose()


def create_database_probe(database_url: str) -> DatabaseProbe:
    return _SQLAlchemyDatabaseProbe(database_url)


def create_database_engine(database_url: str) -> Engine:
    # One API process per replica. Two replicas allow 20 request connections plus
    # two independent probes. Keep spare database slots for jobs and maintenance.
    return create_engine(
        database_url, pool_pre_ping=True, pool_size=8, max_overflow=2, pool_timeout=5
    )


def create_session_factory(engine: Engine) -> SessionFactory:
    return sessionmaker(bind=engine, expire_on_commit=False)


def dispose_database_probe(database_probe: DatabaseProbe) -> None:
    if isinstance(database_probe, _DisposableDatabaseProbe):
        database_probe.dispose()
