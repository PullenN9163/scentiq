"""Load the bottle designs that ship with this release into the catalog.

Runs after the migrations on every deploy and is safe to repeat:

    uv run --directory apps/api python -m scentiq_api.load_bottles [FILE]

Prints a JSON summary, with the owned catalog fragrances that still lack a bottle so the next
batch can cover them. It never prints who owns them.
"""

import json
import sys
from pathlib import Path

from pydantic import TypeAdapter
from sqlalchemy.orm import Session

from scentiq_api.config import Settings
from scentiq_api.database import create_database_engine
from scentiq_api.services.bottles import BottleDesign, BottleService

CATALOG = Path(__file__).parent / "data" / "bottles.json"


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    path = Path(arguments[0]) if arguments else CATALOG
    engine = create_database_engine(Settings().database_url_value)
    try:
        with Session(engine) as session:
            service = BottleService(session)
            summary: dict[str, object] = {"bottles": 0}
            # Without a file the stored bottles are left as they are.
            if path.exists():
                designs = TypeAdapter(list[BottleDesign]).validate_json(path.read_bytes())
                summary = dict(service.load(designs))
                session.commit()
            summary["owned_without_bottle"] = [str(item) for item in service.owned_without_bottle()]
    finally:
        engine.dispose()
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
