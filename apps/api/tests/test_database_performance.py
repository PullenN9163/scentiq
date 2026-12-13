import json
import logging
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.pool import QueuePool

from scentiq_api.database import create_database_engine, instrument_queries, query_stats
from scentiq_api.logging import RequestLoggingMiddleware


def test_api_pool_is_bounded_without_opening_connections() -> None:
    engine = create_database_engine("postgresql+psycopg://localhost/scentiq_test")
    try:
        assert isinstance(engine.pool, QueuePool)
        assert engine.pool.size() == 8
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
