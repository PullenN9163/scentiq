from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory


def test_intelligence_migration_extends_the_hybrid_schema_head() -> None:
    api_root = Path(__file__).parents[1]
    config = Config(str(api_root / "alembic.ini"))
    config.set_main_option("script_location", str(api_root / "migrations"))

    scripts = ScriptDirectory.from_config(config)

    assert scripts.get_heads() == ["20261223_0022"]
    assert scripts.get_revision("20261223_0022").down_revision == "20261223_0021"
    assert scripts.get_revision("20261223_0021").down_revision == "20261223_0020"
    assert scripts.get_revision("20261223_0020").down_revision == "20261223_0019"
    assert scripts.get_revision("20261223_0019").down_revision == "20261222_0018"
    assert scripts.get_revision("20261222_0018").down_revision == "20261121_0017"
    assert scripts.get_revision("20261115_0016").down_revision == "20261020_0015"
    assert scripts.get_revision("20261020_0015").down_revision == "20261020_0014"
    assert scripts.get_revision("20261005_0007").down_revision == "20260928_0006"
