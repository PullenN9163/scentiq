"""Load bottle designs from a file, and list the owned fragrances that still lack a bottle.

A deployed API loads the designs in private storage by itself when it starts. This loads a local
file instead, and is safe to repeat:

    uv run --directory apps/api python -m scentiq_api.load_bottles [FILE]

Without a file, as after the migrations on every deploy, the stored bottles are left as they are.
Prints a JSON summary, with the owned catalog fragrances that still lack a bottle so the next
batch can cover them. It never prints who owns them.
"""

import json
import sys
from pathlib import Path

from sqlalchemy.orm import Session

from scentiq_api.config import Settings
from scentiq_api.database import create_database_engine
from scentiq_api.services.bottles import BottleService, read_designs


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    engine = create_database_engine(Settings().database_url_value)
    try:
        with Session(engine) as session:
            service = BottleService(session)
            summary: dict[str, object] = {}
            if arguments:
                summary = dict(service.load(read_designs(Path(arguments[0]).read_bytes())))
                session.commit()
            summary["owned_without_bottle"] = [str(item) for item in service.owned_without_bottle()]
    finally:
        engine.dispose()
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
