"""Builds apps/web/features/landing/demo-shelf-data.ts from the catalog dataset.

    unzip datasets/raw/fragrantica_full_kaggle.zip perfumes.jsonl -d WORK_DIR
    python3 scripts/renders/demo_shelf.py WORK_DIR/perfumes.jsonl

Edit SHELF to change the bottles on the public page. The first three fields
come from the catalog; `sample` is an invented wear history for the demo.
"""

import json
import re
import sys
from pathlib import Path

# catalog slug: (image slug, display name or None, sample history)
# sample: rating, days since last wear, wears in 30 days, ratings by occasion
SHELF = {
    "Hermes/Terre-d-Hermes": ("terre-dhermes", None, (5, 9, 2, {"work": 5, "casual": 4, "formal": 4})),
    "Giorgio-Armani/Acqua-di-Gio-Profondo": ("acqua-di-gio-profondo", None, (4, 16, 1, {"casual": 5, "work": 4})),
    "Tom-Ford/Tobacco-Vanille": ("tobacco-vanille", None, (5, 21, 1, {"dinner": 5, "date": 4, "work": 1})),
    "Maison-Martin-Margiela/By-the-Fireplace": ("by-the-fireplace", None, (4, 34, 0, {"casual": 5, "dinner": 4})),
    "Maison-Francis-Kurkdjian/Baccarat-Rouge-540": ("baccarat-rouge-540", None, (4, 5, 3, {"date": 5, "formal": 5, "work": 2})),
    "Diptyque/Philosykos-Eau-de-Parfum": ("philosykos", "Philosykos", (4, 12, 1, {"casual": 5, "work": 4})),
    "Chloe/Chloe-Eau-de-Parfum": ("chloe", None, (3, 41, 0, {"casual": 4, "work": 4, "date": 4})),
    "Le-Labo/Another-13": ("another-13", None, (5, 2, 5, {"work": 5, "casual": 4, "date": 4})),
    "Maison-Francis-Kurkdjian/Grand-Soir": ("grand-soir", None, (5, 18, 1, {"formal": 5, "dinner": 5, "date": 4})),
    "Byredo/Blanche": ("blanche", None, (4, 27, 0, {"work": 5, "casual": 4})),
    "Viktor-Rolf/Spicebomb": ("spicebomb", None, (4, 11, 1, {"date": 5, "dinner": 4})),
    "Creed/Aventus": ("aventus", None, (4, 7, 2, {"work": 4, "formal": 4, "casual": 4, "date": 4})),
}


def projection(average):
    return "intimate" if average < 1.5 else "moderate" if average < 2.5 else "strong"


def main() -> None:
    wanted = {key.lower(): key for key in SHELF}
    found = {}
    for line in open(sys.argv[1], encoding="utf-8"):
        match = re.search(r'"slug":"([^"]+)"', line[:300])
        key = wanted.get(match.group(1).lower()) if match else None
        if not key:
            continue
        row = json.loads(line)
        if row["people"] and row["people"] > (found.get(key) or {"people": 0})["people"]:
            found[key] = row
    missing = set(SHELF) - set(found)
    if missing:
        raise SystemExit(f"not in the dataset: {sorted(missing)}")
    entries = []
    for key, (slug, name, sample) in SHELF.items():
        row = found[key]
        tiers = row["notes"]["tiered"] or {}
        flat = [note["name"] for note in row["notes"].get("flat") or []]
        seasons = {("fall" if k == "autumn" else k): v for k, v in row["seasons"].items()}
        most = max(seasons.values())
        rating, days, wears, occasions = sample
        entries.append({
            "slug": slug,
            "name": name or row["name"],
            "house": row["brand"],
            "year": row["year"],
            "accords": [a["name"] for a in row["accords"][:5]],
            "notes": {
                "top": [n["name"] for n in tiers.get("top", [])[:4]],
                "middle": [n["name"] for n in tiers.get("middle", [])[:4]],
                "base": [n["name"] for n in tiers.get("base", [])[:4]] or flat[:6],
            },
            "communityRating": round(row["rating"]["average"], 2),
            "projection": projection(row["sillage"]["average"]),
            "longevity": round((row["longevity"]["average"] - 1) * 2.5, 1),
            "seasons": {k: round(v / most, 2) for k, v in seasons.items()},
            "votes": row["daypart"],
            "sample": {"rating": rating, "daysSinceWear": days, "wearsLast30Days": wears, "occasions": occasions},
        })
    target = Path(__file__).parents[2] / "apps/web/features/landing/demo-shelf-data.ts"
    body = json.dumps(entries, ensure_ascii=False, indent=2)
    body = re.sub(r'^(\s*)"(\w+)":', r"\1\2:", body, flags=re.M)
    target.write_text(
        "// Written by scripts/renders/demo_shelf.py. Change the shelf there, not here.\n"
        'import type { DemoFragrance } from "./demo-shelf";\n\n'
        f"export const DEMO_SHELF: DemoFragrance[] = {body};\n",
        encoding="utf-8",
    )


main()
