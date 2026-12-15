import json
import logging
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.pool import QueuePool

from scentiq_api.database import (
    QueryStats,
    RequestPool,
    create_database_engine,
    instrument_queries,
    query_stats,
)
from scentiq_api.logging import RequestLoggingMiddleware


def test_api_pool_is_bounded_without_opening_connections() -> None:
    engine = create_database_engine("postgresql+psycopg://localhost/scentiq_test")
    try:
        assert isinstance(engine.pool, QueuePool)
        assert engine.pool.size() == 15
        assert engine.pool.timeout() == 5
        assert engine.pool.checkedout() == 0
    finally:
        engine.dispose()


def test_request_query_metrics_are_isolated_and_sanitized(
    caplog: pytest.LogCaptureFixture,
) -> None:
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False})
    instrument_queries(engine)
    barrier = Barrier(2)
    app = FastAPI()
    app.add_middleware(RequestLoggingMiddleware)

    @app.get("/probe/{count}")
    def probe(count: int) -> int:
        with engine.connect() as connection:
            barrier.wait(timeout=5)
            for _ in range(count):
                connection.execute(text("SELECT :secret"), {"secret": "private-value"})
        return count

    try:
        with (
            caplog.at_level(logging.INFO, logger="scentiq_api.request"),
            TestClient(app) as client,
            ThreadPoolExecutor(max_workers=2) as workers,
        ):
            responses = list(workers.map(client.get, ["/probe/1", "/probe/3"]))
            assert [response.json() for response in responses] == [1, 3]
            assert client.get("/missing").status_code == 404
        rows = {
            row["path"]: row
            for record in caplog.records
            if record.name == "scentiq_api.request"
            for row in [json.loads(record.getMessage())]
        }
        for count in (1, 3):
            row = rows[f"/probe/{count}"]
            assert row["sql_count"] == count
            assert 0 <= row["sql_ms"] <= row["duration_ms"] + 0.01
        assert "sql_count" not in rows["/missing"]
        assert "private-value" not in caplog.text
        assert "SELECT" not in caplog.text
        assert query_stats.get() is None
    finally:
        engine.dispose()


def test_queue_timer_excludes_connection_creation() -> None:
    engine = create_engine(
        "sqlite://", poolclass=RequestPool, pool_size=1, max_overflow=0, pool_timeout=0.04
    )
    stats = QueryStats()
    token = query_stats.set(stats)
    try:
        from sqlalchemy.exc import TimeoutError as PoolTimeout

        with engine.connect():
            assert stats.pool_wait_ms == 0
            with pytest.raises(PoolTimeout):
                engine.connect()
            assert stats.checkout_ms >= stats.pool_wait_ms >= 30
    finally:
        query_stats.reset(token)
        engine.dispose()


def test_hot_connections_skip_ping_but_failed_idle_ping_reconnects(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from scentiq_api.database import _check_idle_connections

    engine = create_engine("sqlite://", poolclass=RequestPool, pool_size=1, max_overflow=0)
    _check_idle_connections(engine)
    calls: list[object] = []

    def failed_ping(connection: object) -> bool:
        calls.append(connection)
        return False

    monkeypatch.setattr(engine.dialect, "do_ping", failed_ping)
    now = [0.0]
    monkeypatch.setattr("scentiq_api.database.perf_counter", lambda: now[0])
    try:
        with engine.connect() as fresh:
            original = fresh.connection.driver_connection
        now[0] = 4
        with engine.connect() as hot:
            assert hot.connection.driver_connection is original
        assert calls == []
        now[0] = 15
        with engine.connect() as recovered:
            assert calls == [original]
            assert recovered.connection.driver_connection is not original
            assert recovered.scalar(text("SELECT 1")) == 1
    finally:
        engine.dispose()


def test_cgroup_v1_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from scentiq_api.logging import cpu_counters

    stats = tmp_path / "cpu.stat"
    monkeypatch.setattr("scentiq_api.logging._CPU_STATS", (tmp_path / "missing", stats))
    assert cpu_counters() == {}
    stats.write_text("nr_periods 12\nnr_throttled 2\nthrottled_time 10000\n")
    assert cpu_counters() == {"nr_periods": 12, "nr_throttled": 2}


def test_only_retries_initial_checkout_once(monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import Mock

    from psycopg import OperationalError

    engine = create_engine("sqlite://", poolclass=RequestPool)
    stats = QueryStats()
    token = query_stats.set(stats)
    try:
        attempt = Mock(side_effect=OperationalError("offline"))
        monkeypatch.setattr(QueuePool, "connect", attempt)
        with pytest.raises(OperationalError):
            engine.pool.connect()
        assert attempt.call_count == 2
        assert stats.checkout_retries == 1
    finally:
        query_stats.reset(token)
        engine.dispose()
