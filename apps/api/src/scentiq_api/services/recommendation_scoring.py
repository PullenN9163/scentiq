"""Portable formulas shared by interactive and background recommendation paths."""


def discovery_score(
    taste: float,
    expansion: float,
    risk: float,
    *,
    mode: str = "balance",
    season_fit: float | None = None,
    affinity: float = 0,
) -> float:
    if mode == "taste":
        score = 0.80 * taste + 0.15 * expansion - 0.10 * risk
    elif mode == "explore":
        score = 0.15 * taste + 0.70 * expansion - 0.35 * risk
    elif mode == "seasonal":
        score = 0.35 * taste + 0.25 * expansion + 0.40 * (season_fit or 0) - 0.20 * risk
    else:
        score = 0.55 * taste + 0.35 * expansion - 0.25 * risk
    return score + 0.3 * affinity


def discover_interest(
    features: dict[str, float],
    *,
    accords: set[str],
    notes: set[str],
    family: str | None,
    market: str | None,
    affinity: float,
    taste: float,
    mode: str,
    evidence: float,
) -> tuple[float, str | None]:
    """A soft preference, never a gender inference or a hard catalog filter."""
    if mode not in {"balance", "taste"}:
        return 0, None
    market_fit = features.get(f"market:{market}", 0)
    if affinity < 0:
        return 0, "Some traits differ from your recorded preferences."
    # Family-only records have no accord/note overlap score. Give strong
    # positive preferences enough weight to compete with pure novelty.
    preference = 0.10 * affinity if not accords and not notes else 0.0
    category = 0.04 * market_fit
    keys = _trait_keys(accords, notes, family)
    # A single common note is weaker evidence than a close profile match.
    if keys:
        browse = sum(features.get("browse:" + key, 0) for key in keys) / len(keys)
        saved = sum(features.get("wishlist:" + key, 0) for key in keys) / len(keys)
        if saved and 0.16 * saved >= 0.22 * browse:
            return preference + category + 0.16 * saved, "Shares scent traits with your wishlist."
        if browse:
            return (
                preference + 0.22 * browse + category,
                "Shares scent traits with a recent search result you opened.",
            )
    if affinity > 0 or taste > 0:
        return preference + category, "Shares scent traits with your collection or preferences."
    return preference + category, (
        "A familiar catalog category to explore."
        if market_fit
        else "A catalog pick to explore."
        if evidence >= 0.5
        else "An exploratory pick with limited catalog details."
    )


def pair_score(
    shared: float, contrast: float, season: float, mode: str, affinity: float = 0
) -> float:
    if mode == "safe":
        score = 0.5 * shared + 0.35 * season + 0.15 * (1 - contrast)
    elif mode == "contrast":
        score = 0.65 * contrast + 0.25 * season + 0.1 * shared
    else:
        score = 0.75 * contrast + 0.25 * (1 - shared)
    return max(0, min(1, score + 0.15 * affinity))


def _trait_keys(accords: set[str], notes: set[str], family: str | None) -> set[str]:
    keys = {f"accord:{key}" for key in accords} | {f"note:{key}" for key in notes}
    if family:
        keys.add("family:" + family.casefold().replace(" ", "-"))
    return keys


def feature_affinity(
    features: dict[str, float],
    *,
    accords: set[str],
    notes: set[str],
    family: str | None,
) -> float:
    keys = _trait_keys(accords, notes, family)
    values = [features[key] for key in keys if key in features]
    return sum(values) / len(values) if values else 0


def positive_taste_overlap(
    accords: dict[str, float],
    notes: set[str],
    owned_accords: set[str],
    owned_notes: set[str],
    features: dict[str, float],
) -> float:
    """Dislikes never become positive matches; unrated ownership is weak evidence."""
    accord_overlap = sum(
        weight * max(0, features.get(f"accord:{key}", 0.5 if key in owned_accords else 0))
        for key, weight in accords.items()
    ) / (sum(accords.values()) or 1)
    note_overlap = sum(
        max(0, features.get(f"note:{key}", 0.5 if key in owned_notes else 0)) for key in notes
    ) / (len(notes) or 1)
    observed_channels = int(bool(accords)) + int(bool(notes))
    return (accord_overlap + note_overlap) / observed_channels if observed_channels else 0
