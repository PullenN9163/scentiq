"""Load the bottle picture catalog from a file, and list fragrances that still lack a picture.

A deployed API loads the catalog in private storage by itself when it starts. This loads a local
file instead, and is safe to repeat:

    uv run --directory apps/api python -m scentiq_api.load_cutouts [FILE]

Without a file, as after the migrations on every deploy, nothing is changed. Prints a JSON
summary, with the owned and wishlisted catalog fragrances that have no picture so the next batch
can cover them. It never prints who has them.
"""

import json
import sys
from pathlib import Path

from sqlalchemy.orm import Session

from scentiq_api.config import Settings
from scentiq_api.database import create_database_engine
from scentiq_api.services.cutouts import CutoutService, read_catalog


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    engine = create_database_engine(Settings().database_url_value)
    try:
        with Session(engine) as session:
            service = CutoutService(session)
            summary: dict[str, object] = {}
            if arguments:
                summary = dict(service.load(read_catalog(Path(arguments[0]).read_bytes())))
                session.commit()
            summary["owned_without_picture"] = [
                str(item) for item in service.owned_without_picture()
            ]
    finally:
        engine.dispose()
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
