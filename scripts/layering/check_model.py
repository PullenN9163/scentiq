"""Check the blend engine against things it was not built from, and time it.

    uv run --project apps/api --with numpy python scripts/layering/check_model.py

1. Published pairs (``layering_pairs.csv``, never used for learning) against random pairs.
2. Fresh random pairs, whose scores should spread evenly from 0 to 100.
3. Presets on random 12-bottle shelves: does each one move the blend its way?
"""

from __future__ import annotations

import csv
import random
import time
from collections import defaultdict
from statistics import mean, median

import numpy as np
from learn_model import ROOT, number, read_catalog, scent_from

from scentiq_api.services import blend_model as model
from scentiq_api.services.layering_pairings import name_key

SHELVES, SHELF = 60, 12


def ranking(good: list[float], other: list[float]) -> float:
    """Chance that a published pair outranks a random one. 0.5 is a coin toss."""
    return mean((a > b) + 0.5 * (a == b) for a in good for b in other)


def main() -> None:
    rows, facts = read_catalog(), model.knowledge()
    votes = number(rows, "vote_count")
    chosen: dict[tuple, int] = {}
    for position, row in enumerate(rows):
        key = name_key(row["brand"], row["name"])
        if key not in chosen or votes[position] > votes[chosen[key]]:
            chosen[key] = position
    scents: dict[int, model.Scent] = {}

    def scent(position: int) -> model.Scent:
        if position not in scents:
            scents[position] = scent_from(rows[position], facts, str(position))
        return scents[position]

    source = ROOT / "apps/api/src/scentiq_api/data/layering_pairs.csv"
    pairs = []
    with source.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            found = [
                chosen.get(name_key(row[f"{side}_brand"], row[f"{side}_name"]))
                for side in ("first", "second")
            ]
            if None in found:
                print("not in this dataset:", row["first_name"], "+", row["second_name"])
            else:
                pairs.append(tuple(found))
    rng = np.random.default_rng(29)
    popular = votes / votes.sum()
    random_pairs = [tuple(p) for p in rng.choice(len(rows), (3000, 2), p=popular) if p[0] != p[1]]
    bottles = sorted({position for pair in pairs for position in pair})
    known = {frozenset(pair) for pair in pairs}
    shuffled = [
        pair
        for pair in (tuple(random.Random(n).sample(bottles, 2)) for n in range(3000))
        if frozenset(pair) not in known
    ]
    for mode in model.MODES:

        def score(pair, mode=mode):
            return model.score_blend([scent(p) for p in pair], mode=mode).score

        good = [score(pair) for pair in pairs]
        other, mixed = [score(p) for p in random_pairs], [score(p) for p in shuffled]
        spread = np.quantile(other, [0.1, 0.25, 0.5, 0.75, 0.9]).round(2).tolist()
        print(
            f"{mode:13s} {len(pairs)} published pairs: vs popular {ranking(good, other):.2f},"
            f" vs same bottles shuffled {ranking(good, mixed):.2f}; fresh pairs spread {spread}"
        )

    kept, moved, swapped, timing = defaultdict(list), defaultdict(list), defaultdict(int), []
    reached = defaultdict(list)
    modes: dict[str, set] = defaultdict(set)
    for number_ in range(SHELVES):
        shelf = [scent(int(p)) for p in rng.choice(len(rows), SHELF, replace=False, p=popular)]
        start = model.search(shelf[:1], shelf, 2, mode="balanced", goal=None)[0]
        for mode in model.MODES:
            best = model.search(shelf[:1], shelf, 2, mode=mode, goal=None)[0]
            modes[str(number_)].add(best.scents[1].key)
        for goal in model.GOALS:
            before = model.goal_fit(start.scents, start.sprays, start.shares, goal, facts)
            began = time.perf_counter()
            best = model.search(shelf[:1], shelf, 2, mode="balanced", goal=goal)[0]
            timing.append(time.perf_counter() - began)
            fixed = model.score_blend(start.scents, goal=goal)
            moved[goal].append((best.goal_fit or 0) - before)
            kept[goal].append((fixed.goal_fit or 0) - before)
            reached[goal].append(best.goal_fit or 0)
            swapped[goal] += best.scents[1].key != start.scents[1].key
    print(f"presets on {SHELVES} random {SHELF}-bottle shelves, points out of 100:")
    for goal in model.GOALS:
        print(
            f"  {goal:16s} moved {100 * mean(moved[goal]):+5.0f} (sprays only"
            f" {100 * mean(kept[goal]):+4.0f}), never worse"
            f" {100 * mean(v >= -0.01 for v in moved[goal]):.0f}%, ends at"
            f" {100 * mean(reached[goal]):.0f}, swaps a bottle {100 * swapped[goal] / SHELVES:.0f}%"
        )
    print("different top pairs across the four modes:", mean(len(v) for v in modes.values()))
    print(f"one search of {SHELF} bottles: {1000 * median(timing):.1f} ms")
    shelf = [scent(int(p)) for p in rng.choice(len(rows), 200, replace=False, p=popular)]
    began = time.perf_counter()
    model.search(shelf[:1], shelf, 3, mode="balanced", goal="warmer")
    print(f"threes from 200 bottles: {1000 * (time.perf_counter() - began):.0f} ms")


if __name__ == "__main__":
    main()
