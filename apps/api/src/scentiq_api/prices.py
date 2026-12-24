"""Look for current shop prices.

    uv run --directory apps/api python -m scentiq_api.prices refresh --limit 300

Collects searches that have finished, then posts up to `--limit` new ones, never past
`PRICE_MONTHLY_BUDGET_USD` in a calendar month. Safe to repeat and safe to stop. Prints a JSON
summary.
"""

import argparse
import json
from collections.abc import Sequence
from datetime import timedelta

from sqlalchemy import text
from sqlalchemy.orm import Session

from scentiq_api.config import Settings
from scentiq_api.database import create_database_engine
from scentiq_api.integrations.shopping import DataForSeoSearch
from scentiq_api.logging import configure_runtime_logging
from scentiq_api.services.prices import PriceService

# Any fixed number: it keeps a manual run and the nightly one from paying for the same searches.
_RUN_LOCK = 7_203_115


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Look for current shop prices")
    refresh = parser.add_subparsers(dest="command", required=True).add_parser("refresh")
    refresh.add_argument("--limit", type=int, default=500, help="most searches to post")
    refresh.add_argument("--wait-minutes", type=float, default=20)
    args = parser.parse_args(argv)

    settings = Settings()
    if settings.price_search_credentials is None:
        print(json.dumps({"skipped": "PRICE_SEARCH_CREDENTIALS is not set"}))
        return 0
    configure_runtime_logging()
    engine = create_database_engine(settings.database_url_value)
    search = DataForSeoSearch(settings.price_search_credentials.get_secret_value())
    try:
        with engine.connect() as lock:
            if engine.dialect.name == "postgresql" and not lock.scalar(
                text("SELECT pg_try_advisory_lock(:key)"), {"key": _RUN_LOCK}
            ):
                print(json.dumps({"skipped": "another run is in progress"}))
                return 0
            # The lock belongs to the connection, so it outlives this transaction.
            lock.commit()
            with Session(engine) as session:
                summary = PriceService(
                    session, search, monthly_budget_usd=settings.price_monthly_budget_usd
                ).refresh(limit=args.limit, wait=timedelta(minutes=args.wait_minutes))
    finally:
        search.close()
        engine.dispose()
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
