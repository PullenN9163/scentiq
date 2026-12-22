from collections.abc import Callable
from contextvars import ContextVar
from dataclasses import dataclass, field
from time import perf_counter, sleep
from typing import Any, Protocol, runtime_checkable

from psycopg import OperationalError as DriverOperationalError
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.exc import DisconnectionError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import ConnectionPoolEntry, PoolProxiedConnection, QueuePool
from sqlalchemy.util.queue import Queue

DatabaseProbe = Callable[[], None]
SessionFactory = sessionmaker[Session]


@dataclass
class QueryStats:
    cache_hit: bool = False
    count: int = 0
    duration_ms: float = 0.0
    started: float = field(default_factory=perf_counter)
    dispatch_ms: float = 0.0
    pool_wait_ms: float = 0.0
    checkout_ms: float = 0.0
    checkout_retries: int = 0


# A mutable request-local object also works in FastAPI's synchronous worker threads.
query_stats: ContextVar[QueryStats | None] = ContextVar("query_stats", default=None)


def mark_response_cache_hit() -> None:
    if (stats := query_stats.get()) is not None:
        stats.cache_hit = True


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


class _TimedQueue(Queue[ConnectionPoolEntry]):
    """Time only the blocking queue operation, excluding connection creation and ping."""

    def get(self, block: bool = True, timeout: float | None = None) -> ConnectionPoolEntry:
        stats = query_stats.get()
        if not block or stats is None:
            return super().get(block, timeout)
        start = perf_counter()
        try:
            return super().get(block, timeout)
        finally:
            stats.pool_wait_ms += (perf_counter() - start) * 1000


class RequestPool(QueuePool):
    _queue_class = _TimedQueue

    def connect(self) -> PoolProxiedConnection:
        stats = query_stats.get()
        start = perf_counter()
        try:
            try:
                return super().connect()
            except DriverOperationalError as exc:
                # Only retry a fast failure before checkout, never a transaction.
                # A new libpq connection failure may not carry a SQLSTATE.
                if (
                    exc.sqlstate not in (None, "08001", "08006", "53300")
                    or perf_counter() - start > 1
                ):
                    raise
                if stats is not None:
                    stats.checkout_retries += 1
                sleep(0.1)
                return super().connect()
        finally:
            if stats is not None:
                stats.checkout_ms += (perf_counter() - start) * 1000


def create_database_engine(database_url: str) -> Engine:
    # 50 connections minus 15 reserved. Two replicas x (15 requests + 1
    # probe) leave three ordinary slots at peak. Keep one process per replica.
    engine = create_engine(
        database_url,
        poolclass=RequestPool,
        connect_args={"connect_timeout": 4},
        pool_size=15,
        max_overflow=0,
        pool_timeout=5,
        pool_use_lifo=True,
    )
    _check_idle_connections(engine)
    return engine


def _check_idle_connections(engine: Engine) -> None:
    # Avoid an extra cross-region SELECT 1 for a socket just returned after a
    # successful reset. Idle or locally closed connections still get checked.
    @event.listens_for(engine, "checkin")
    def checkin(connection: Any, record: ConnectionPoolEntry) -> None:
        if connection is not None:
            record.info["returned_at"] = perf_counter()

    @event.listens_for(engine, "checkout")
    def checkout(connection: Any, record: ConnectionPoolEntry, proxy: object) -> None:
        if getattr(connection, "closed", False):
            raise DisconnectionError("Database connection closed")
        returned_at = record.info.pop("returned_at", None)
        if returned_at is None or perf_counter() - returned_at < 10:
            return
        try:
            healthy = engine.dialect.do_ping(connection)
        except engine.dialect.loaded_dbapi.Error as error:
            raise DisconnectionError("Database connection check failed") from error
        if not healthy:
            raise DisconnectionError("Database connection unavailable")


def create_session_factory(engine: Engine) -> SessionFactory:
    return sessionmaker(bind=engine, expire_on_commit=False)


def dispose_database_probe(database_probe: DatabaseProbe) -> None:
    if isinstance(database_probe, _DisposableDatabaseProbe):
        database_probe.dispose()
