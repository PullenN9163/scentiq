"""Learn what the blend engine knows from the catalog and write it as one small data file.

    uv run --project apps/api --with numpy python scripts/layering/learn_model.py

Learned: how telling each scent facet is, which facets perfumers combine more or less often than
chance, what wearers' season and day/night votes say about each facet, and the score tables that
make 50 a typical blend. Ratings are deliberately unused: on held-out fragrances, facet pairings
explained none of the difference in ratings.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import multiprocessing
import re
import unicodedata
import zipfile
from functools import cache
from pathlib import Path

import numpy as np

from scentiq_api.services import blend_model as model
from scentiq_api.services.scent_facets import FACETS, build_profile, note_facets

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "datasets/raw/fragrantica_full_kaggle.zip"
TARGET = ROOT / "apps/api/src/scentiq_api/data/layering_model.json"
KEYS = tuple(FACETS)
INDEX = {facet: position for position, facet in enumerate(KEYS)}
STAGES = (("notes_top", "top"), ("notes_middle", "middle"), ("notes_base", "base"))
SEASONS = ("spring", "summer", "autumn", "winter")
QUANTILES = np.linspace(0, 1, 41)
WORKERS = 4

# What each word means in facets. Season and day/night goals are learned from votes instead.
GOALS: dict[str, dict[str, float]] = {
    "fresher": {
        "citrus": 1,
        "aquatic": 1,
        "green": 0.9,
        "cool": 0.9,
        "tea": 0.7,
        "clean": 0.7,
        "herbal": 0.6,
        "lavender": 0.5,
        "orchard": 0.5,
        "fresh_spice": 0.5,
        "conifer": 0.4,
        "mineral": 0.4,
        "vanilla": -0.8,
        "sugar": -0.8,
        "amber": -0.8,
        "resin": -0.8,
        "tobacco": -0.8,
        "oud": -0.8,
        "leather": -0.6,
        "animalic": -0.7,
        "roasted": -0.7,
        "honey": -0.6,
        "warm_spice": -0.5,
        "smoke": -0.6,
        "patchouli": -0.4,
        "booze": -0.4,
    },
    "warmer": {
        "amber": 1,
        "warm_spice": 1,
        "vanilla": 0.8,
        "resin": 0.9,
        "tobacco": 0.9,
        "booze": 0.7,
        "honey": 0.6,
        "roasted": 0.6,
        "incense": 0.5,
        "creamy_wood": 0.5,
        "leather": 0.4,
        "oud": 0.4,
        "nuts": 0.5,
        "patchouli": 0.4,
        "sugar": 0.3,
        "aquatic": -1,
        "citrus": -0.7,
        "cool": -0.9,
        "green": -0.7,
        "clean": -0.6,
        "tea": -0.4,
        "orchard": -0.4,
    },
    "sweeter": {
        "sugar": 1,
        "vanilla": 0.8,
        "honey": 0.8,
        "berry": 0.6,
        "stonefruit": 0.6,
        "tropical": 0.5,
        "coconut": 0.6,
        "nuts": 0.6,
        "roasted": 0.4,
        "orchard": 0.4,
        "booze": 0.3,
        "smoke": -0.7,
        "leather": -0.6,
        "earth": -0.7,
        "moss": -0.7,
        "herbal": -0.6,
        "conifer": -0.6,
        "dry_wood": -0.4,
        "incense": -0.4,
        "mineral": -0.4,
        "green": -0.3,
        "fresh_spice": -0.3,
    },
    "darker": {
        "oud": 1,
        "leather": 1,
        "smoke": 1,
        "incense": 0.9,
        "tobacco": 0.8,
        "patchouli": 0.7,
        "animalic": 0.7,
        "resin": 0.6,
        "roasted": 0.4,
        "earth": 0.4,
        "moss": 0.3,
        "booze": 0.3,
        "warm_spice": 0.3,
        "citrus": -0.7,
        "aquatic": -0.8,
        "clean": -0.7,
        "orchard": -0.7,
        "soft_floral": -0.6,
        "tropical": -0.6,
        "green": -0.4,
        "berry": -0.3,
        "tea": -0.4,
        "coconut": -0.4,
        "white_floral": -0.3,
    },
    "cleaner": {
        "clean": 1,
        "musk": 0.7,
        "aquatic": 0.7,
        "citrus": 0.6,
        "tea": 0.5,
        "lavender": 0.6,
        "cool": 0.4,
        "powder": 0.2,
        "soft_floral": 0.4,
        "mineral": 0.3,
        "smoke": -0.9,
        "animalic": -1,
        "oud": -0.8,
        "tobacco": -0.7,
        "leather": -0.7,
        "roasted": -0.6,
        "honey": -0.5,
        "booze": -0.6,
        "sugar": -0.5,
        "patchouli": -0.5,
        "resin": -0.5,
        "warm_spice": -0.4,
        "earth": -0.3,
    },
    "softer": {
        "musk": 1,
        "powder": 0.9,
        "soft_floral": 0.7,
        "creamy_wood": 0.7,
        "coconut": 0.6,
        "tea": 0.5,
        "vanilla": 0.4,
        "clean": 0.3,
        "smoke": -1,
        "leather": -0.8,
        "oud": -0.9,
        "animalic": -0.8,
        "warm_spice": -0.6,
        "fresh_spice": -0.6,
        "tobacco": -0.5,
        "incense": -0.5,
        "conifer": -0.4,
        "cool": -0.5,
        "patchouli": -0.4,
        "anise": -0.4,
    },
}


# Close relatives stand in for each other: a formula lists "woody notes" or cedar, seldom both.
# Being rare together says nothing about a clash.
RELATIVES = (
    {"woods", "dry_wood", "creamy_wood", "conifer"},
    {"amber", "ambergris", "resin", "incense"},
    {"orchard", "berry", "stonefruit", "tropical"},
    {"rose", "white_floral", "yellow_floral", "soft_floral", "powder"},
    {"citrus", "aquatic", "clean", "cool", "tea"},
    {"green", "herbal", "lavender", "conifer", "tea"},
    {"warm_spice", "fresh_spice", "anise"},
    {"vanilla", "sugar", "honey", "nuts", "roasted", "coconut"},
    {"earth", "moss", "patchouli"},
    {"leather", "smoke", "animalic", "oud", "tobacco"},
)


@cache
def slug(value: str) -> str:
    text = unicodedata.normalize("NFKD", value.lower().replace("&", " and "))
    text = "".join(letter for letter in text if not unicodedata.combining(letter))
    return re.sub("[^a-z0-9]+", "-", text).strip("-")


def weighted(cell: str) -> list[tuple[str, float]]:
    found = []
    for part in filter(None, cell.split("|")):
        name, _, weight = part.rpartition(":")
        found.append((slug(name or weight), float(weight) if name else 0.5))
    top = max((weight for _, weight in found), default=0) or 1
    return [(name, weight / top) for name, weight in found]


def read_catalog() -> list[dict[str, str]]:
    wanted = ("name", "brand", "gender", "vote_count", "longevity_avg", "sillage_avg", *SEASONS)
    wanted += ("day", "night", "accords", *(column for column, _ in STAGES), "notes_flat")
    csv.field_size_limit(10**9)
    with zipfile.ZipFile(SOURCE).open("perfumes.csv") as handle:
        rows = csv.DictReader(io.TextIOWrapper(handle, encoding="utf-8", newline=""))
        return [
            {key: row[key] for key in wanted}
            for row in rows
            if row["accords"] and any(row[column] for column in (*dict(STAGES), "notes_flat"))
        ]


def row_notes(row: dict[str, str]) -> list[tuple[str, str, float]]:
    staged = [(name, stage, w) for column, stage in STAGES for name, w in weighted(row[column])]
    return staged or [(name, "general", weight) for name, weight in weighted(row["notes_flat"])]


def facts_of(rows: list[dict[str, str]]) -> tuple[np.ndarray, np.ndarray]:
    """Facet shares per fragrance, and which facets its own separate notes contain."""
    shares, present = np.zeros((len(rows), len(KEYS))), np.zeros((len(rows), len(KEYS)), bool)
    for position, row in enumerate(rows):
        notes = row_notes(row)
        for facet, share in build_profile(notes, weighted(row["accords"])).overall.items():
            shares[position, INDEX[facet]] = share
        for name, _, _ in notes:
            # One facet per note, or a single note such as tonka would look like a pairing.
            facets = note_facets(name)
            if facets:
                present[position, INDEX[max(facets, key=lambda item: item[1])[0]]] = True
    return shares, present


def chunked(rows: list, size: int = 5000) -> list[list]:
    return [rows[start : start + size] for start in range(0, len(rows), size)]


def number(rows: list[dict[str, str]], key: str) -> np.ndarray:
    return np.array([float(row[key] or 0) for row in rows])


def learn_affinity(present: np.ndarray, votes: np.ndarray) -> np.ndarray:
    """Log of observed over expected formulas for each facet pair.

    Expected counts allow for how common each facet is and how many facets a formula has. Pairs
    within five standard errors of chance count as zero.
    """
    use = present.sum(1) >= 3
    seen, weight = present[use].astype(float), np.clip(np.log1p(votes[use]), 0.5, 6)
    facet, formula = np.log(seen.mean(0) / (1 - seen.mean(0))), np.zeros(len(seen))
    for _ in range(15):
        chance = 1 / (1 + np.exp(-(facet + formula[:, None])))
        spread = chance * (1 - chance)
        formula += np.clip((seen.sum(1) - chance.sum(1)) / spread.sum(1), -1, 1)
        facet += np.clip((seen.sum(0) - chance.sum(0)) / spread.sum(0), -1, 1)
    observed, expected = (seen * weight[:, None]).T @ seen, (chance * weight[:, None]).T @ chance
    error = np.sqrt((chance * weight[:, None] ** 2).T @ chance)
    lift = np.log((observed + 100) / (expected + 100))
    lift[np.abs(observed - expected) < 5 * error] = 0
    for group in RELATIVES:
        inside = np.ix_([INDEX[facet] for facet in group], [INDEX[facet] for facet in group])
        lift[inside] = np.maximum(lift[inside], 0)
    np.fill_diagonal(lift, 0)
    return lift


def ridge(shares: np.ndarray, target: np.ndarray, weight: np.ndarray, strength: float = 20):
    center = np.average(shares, axis=0, weights=weight)
    middle = np.average(target, weights=weight)
    scaled = (shares - center) * weight[:, None] ** 0.5
    left = scaled.T @ scaled + strength * np.eye(shares.shape[1])
    slope = np.linalg.solve(left, scaled.T @ ((target - middle) * weight**0.5))
    return slope, lambda other: middle + (other - center) @ slope


def learn_votes(rows, shares, report) -> dict[str, np.ndarray]:
    """What wearers' season and day/night votes say about each facet, checked on held-out rows."""
    season = np.stack([number(rows, key) for key in SEASONS], 1)
    day, night = number(rows, "day"), number(rows, "night")
    groups = np.random.default_rng(3).integers(0, 5, len(rows))
    targets = {
        name: (season[:, position], season.sum(1))
        for position, name in enumerate(("spring", "summer", "fall", "winter"))
    }
    targets |= {"daytime": (day, day + night), "evening": (night, day + night)}
    learned = {}
    for name, (chosen, total) in targets.items():
        use = total >= 30
        x, y = shares[use], chosen[use] / total[use]
        weight, group = np.sqrt(total[use]), groups[use]
        predicted = np.zeros(len(y))
        for fold in range(5):
            _, predict = ridge(x[group != fold], y[group != fold], weight[group != fold])
            predicted[group == fold] = predict(x[group == fold])
        report[name] = round(float(np.corrcoef(predicted, y)[0, 1]), 3)
        slope, _ = ridge(x, y, weight)
        learned[name] = slope / np.abs(slope).max()
    return learned


def scent_from(row: dict[str, str], facts: model.Knowledge, key: str) -> model.Scent:
    sillage, longevity = float(row["sillage_avg"] or 0), float(row["longevity_avg"] or 0)
    # The same three levels the catalog import stores.
    level = None if not sillage else 0.25 if sillage < 1.5 else 0.55 if sillage < 2.5 else 0.9
    seasons = [float(row[season] or 0) for season in SEASONS]
    return model.make_scent(
        key,
        build_profile(row_notes(row), weighted(row["accords"]), rarity=facts.rarity),
        known=facts,
        projection=level,
        longevity=(longevity - 1) * 2.5 if longevity >= 1 else None,
        seasons=seasons if sum(seasons) >= 10 else None,
    )


def quantile(values) -> list[float]:
    table = np.maximum.accumulate(np.quantile(np.asarray(values), QUANTILES))
    return [round(float(value), 5) for value in table]


_FACTS: model.Knowledge
_STACKS: list[tuple[model.Scent, ...]]


def _start(document: dict, groups: list[list[dict[str, str]]]) -> None:
    global _FACTS, _STACKS
    _FACTS = model.parse_knowledge(document)
    _STACKS = [
        tuple(scent_from(row, _FACTS, f"{at}-{n}") for n, row in enumerate(group))
        for at, group in enumerate(groups)
    ]


def _score_table(setting: tuple[int, str, str | None]) -> tuple[str, list[float]]:
    size, mode, goal = setting
    values = [
        model.score_blend(stack, mode=mode, goal=goal, facts=_FACTS).raw
        for stack in _STACKS
        if len(stack) == size
    ]
    return model.score_table(size, mode, goal), quantile(values)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=TARGET)
    parser.add_argument("--samples", type=int, default=3000)
    options = parser.parse_args()
    rows = read_catalog()
    votes = number(rows, "vote_count")
    with multiprocessing.Pool(WORKERS) as pool:
        parts = pool.map(facts_of, chunked(rows))
    shares, present = (np.concatenate(items) for items in zip(*parts, strict=True))
    average = shares.mean(0)
    rarity = np.clip((np.median(average) / average) ** 0.35, 0.5, 1.6)
    shares = shares * rarity
    shares /= np.maximum(shares.sum(1, keepdims=True), 1e-9)

    lift = learn_affinity(present, votes)
    report: dict[str, float] = {}
    goals = {
        name: np.array([wanted.get(facet, 0.0) for facet in KEYS]) for name, wanted in GOALS.items()
    } | learn_votes(rows, shares, report)

    document = {
        "facets": KEYS,
        "formulas": int((present.sum(1) >= 3).sum()),
        "rarity": [round(float(value), 3) for value in rarity],
        "affinity": [[round(float(value), 2) for value in row] for row in np.round(lift, 2)],
        "goals": {name: [round(float(v), 3) for v in row] for name, row in goals.items()},
        "quantiles": {},
        "held_out_vote_correlation": report,
    }
    rng = np.random.default_rng(11)
    popular = votes / votes.sum()
    single = rng.choice(len(rows), 20000, p=popular)
    first, second = rng.choice(len(rows), (2, 40000), p=popular)
    apart = first != second
    first, second = shares[first[apart]], shares[second[apart]]
    tables = document["quantiles"]
    rounded = np.array(document["affinity"])
    tables["harmony"] = quantile(np.einsum("ij,ij->i", first @ rounded, second))
    tables["likeness"] = quantile(np.minimum(first, second).sum(1))
    for name in goals:
        tables[f"goal:{name}"] = quantile(shares[single] @ np.array(document["goals"][name]))

    groups = [
        [rows[position] for position in rng.choice(len(rows), size, replace=False, p=popular)]
        for size in (2, 3)
        for _ in range(options.samples)
    ]
    facts = model.parse_knowledge(document)
    pairs = [
        [scent_from(row, facts, str(n)) for n, row in enumerate(g)] for g in groups if len(g) == 2
    ]
    # Every sensible amount of spray, so both the bottles and the sprays decide how far one carries.
    tables["presence"] = quantile(
        [
            model.presence(pair, split)
            for pair in pairs
            for split in ((1, 1), (2, 1), (2, 2), (3, 3))
        ]
    )
    settings = [(s, m, g) for s in (2, 3) for m in model.MODES for g in (None, *model.GOALS)]
    with multiprocessing.Pool(WORKERS, _start, (document, groups)) as pool:
        tables.update(pool.map(_score_table, settings, chunksize=4))
    options.output.write_text(
        json.dumps(document, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n"
    )
    print("fragrances", len(rows), "formulas", document["formulas"])
    print("held-out correlation with wearers' votes", report)
    print("wrote", options.output, options.output.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
