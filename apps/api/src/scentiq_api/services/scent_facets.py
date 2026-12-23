"""What a fragrance smells of, as shares of about 45 scent facets.

A recorded note ("Calabrian bergamot") or accord ("fresh spicy") is mapped to one or more
facets. Notes also say when a facet is smelled: in the opening, the heart or the drydown.
Everything here describes recorded catalog data. It is not a measurement of a liquid.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from functools import lru_cache

PHASES = ("opening", "heart", "drydown")
Shares = dict[str, float]


@dataclass(frozen=True)
class Facet:
    """``phases`` is how a facet usually spreads over the opening, heart and drydown."""

    label: str
    phases: tuple[float, float, float]


_FRESH = (0.70, 0.22, 0.08)
_LIGHT = (0.48, 0.38, 0.14)
_HEART = (0.18, 0.60, 0.22)
_WARM = (0.14, 0.42, 0.44)
_BASE = (0.06, 0.29, 0.65)

FACETS: dict[str, Facet] = {
    "citrus": Facet("citrus", _FRESH),
    "green": Facet("green leaves", _LIGHT),
    "herbal": Facet("herbs", _LIGHT),
    "lavender": Facet("lavender", _LIGHT),
    "cool": Facet("minty coolness", _FRESH),
    "aquatic": Facet("water notes", _LIGHT),
    "mineral": Facet("sea salt", _WARM),
    "clean": Facet("clean soap", _LIGHT),
    "orchard": Facet("crisp fruit", _LIGHT),
    "berry": Facet("berries", _LIGHT),
    "stonefruit": Facet("ripe fruit", _LIGHT),
    "tropical": Facet("tropical fruit", _LIGHT),
    "coconut": Facet("creamy notes", _WARM),
    "rose": Facet("rose", _HEART),
    "white_floral": Facet("white flowers", _HEART),
    "yellow_floral": Facet("golden flowers", _HEART),
    "soft_floral": Facet("soft flowers", _HEART),
    "powder": Facet("soft powder", _WARM),
    "fresh_spice": Facet("bright spice", _FRESH),
    "warm_spice": Facet("warm spice", (0.25, 0.48, 0.27)),
    "anise": Facet("anise", _LIGHT),
    "tea": Facet("tea", _LIGHT),
    "vanilla": Facet("vanilla", _BASE),
    "sugar": Facet("burnt sugar", _WARM),
    "roasted": Facet("roasted cocoa", _WARM),
    "honey": Facet("honey", _WARM),
    "nuts": Facet("toasted nuts", _WARM),
    "booze": Facet("spirits", _LIGHT),
    "tobacco": Facet("tobacco", _WARM),
    "incense": Facet("incense", _WARM),
    "resin": Facet("warm resin", _BASE),
    "amber": Facet("amber", _BASE),
    "ambergris": Facet("ambergris", _BASE),
    "musk": Facet("musk", _BASE),
    "animalic": Facet("animalic warmth", _BASE),
    "leather": Facet("leather", _WARM),
    "smoke": Facet("smoke", _WARM),
    "oud": Facet("oud", _BASE),
    "patchouli": Facet("patchouli", _BASE),
    "woods": Facet("woods", _BASE),
    "dry_wood": Facet("dry cedar", _BASE),
    "creamy_wood": Facet("sandalwood", _BASE),
    "earth": Facet("earthy vetiver", _BASE),
    "moss": Facet("moss", _BASE),
    "conifer": Facet("pine", _LIGHT),
}

# Accords are how wearers describe the whole scent, so each one is mapped by hand.
ACCORDS: dict[str, Shares] = {
    "woody": {"woods": 1},
    "powdery": {"powder": 1},
    "sweet": {"sugar": 0.7, "vanilla": 0.3},
    "citrus": {"citrus": 1},
    "aromatic": {"herbal": 1},
    "fresh-spicy": {"fresh_spice": 1},
    "warm-spicy": {"warm_spice": 1},
    "spicy": {"warm_spice": 0.6, "fresh_spice": 0.4},
    "soft-spicy": {"warm_spice": 0.5, "fresh_spice": 0.5},
    "floral": {"soft_floral": 1},
    "amber": {"amber": 1},
    "fruity": {"orchard": 0.4, "stonefruit": 0.3, "berry": 0.3},
    "musky": {"musk": 1},
    "white-floral": {"white_floral": 1},
    "yellow-floral": {"yellow_floral": 1},
    "vanilla": {"vanilla": 1},
    "fresh": {"clean": 0.4, "aquatic": 0.3, "citrus": 0.3},
    "green": {"green": 1},
    "rose": {"rose": 1},
    "earthy": {"earth": 1},
    "balsamic": {"resin": 1},
    "animalic": {"animalic": 1},
    "patchouli": {"patchouli": 1},
    "leather": {"leather": 1},
    "oud": {"oud": 1},
    "herbal": {"herbal": 1},
    "aquatic": {"aquatic": 1},
    "lavender": {"lavender": 1},
    "violet": {"powder": 0.7, "soft_floral": 0.3},
    "smoky": {"smoke": 1},
    "lactonic": {"coconut": 1},
    "milky": {"coconut": 1},
    "iris": {"powder": 1},
    "tropical": {"tropical": 1},
    "mossy": {"moss": 1},
    "ozonic": {"aquatic": 0.7, "clean": 0.3},
    "marine": {"aquatic": 0.7, "mineral": 0.3},
    "tobacco": {"tobacco": 1},
    "tuberose": {"white_floral": 1},
    "cinnamon": {"warm_spice": 1},
    "caramel": {"sugar": 1},
    "gourmand": {"sugar": 0.6, "vanilla": 0.4},
    "nutty": {"nuts": 1},
    "almond": {"nuts": 1},
    "honey": {"honey": 1},
    "beeswax": {"honey": 1},
    "coconut": {"coconut": 0.6, "tropical": 0.4},
    "aldehydic": {"clean": 1},
    "soapy": {"clean": 1},
    "salty": {"mineral": 1},
    "mineral": {"mineral": 1},
    "metallic": {"mineral": 0.6, "clean": 0.4},
    "sand": {"mineral": 1},
    "clay": {"mineral": 0.5, "earth": 0.5},
    "cacao": {"roasted": 1},
    "chocolate": {"roasted": 1},
    "coffee": {"roasted": 1},
    "cherry": {"berry": 1},
    "pear": {"orchard": 1},
    "sour": {"berry": 0.5, "citrus": 0.5},
    "conifer": {"conifer": 1},
    "terpenic": {"conifer": 1},
    "foresty": {"conifer": 0.5, "moss": 0.5},
    "anis": {"anise": 1},
    "camphor": {"cool": 1},
    "savory": {"herbal": 1},
    "bitter": {"green": 0.6, "herbal": 0.4},
    "cannabis": {"green": 0.5, "herbal": 0.5},
    "rum": {"booze": 1},
    "whiskey": {"booze": 1},
    "wine": {"booze": 1},
    "champagne": {"booze": 1},
    "vodka": {"booze": 1},
    "sake": {"booze": 1},
    "alcohol": {"booze": 1},
}

# Notes are matched on whole words, in order, so "orange blossom" is a flower and not a fruit.
# Each entry: words that must all appear (alternatives separated by "|"), then the facets.
_NOTE_RULES: tuple[tuple[str, Shares], ...] = (
    # Phrases whose words mean something else on their own.
    ("orange+blossom|orange+flower|neroli|petitgrain", {"white_floral": 0.7, "citrus": 0.3}),
    ("lemon+blossom|lime+blossom|linden", {"soft_floral": 0.7, "citrus": 0.3}),
    ("cherry+blossom|apple+blossom|peach+blossom|almond+blossom", {"soft_floral": 1}),
    ("lily+valley|water+lily|lotus|cotton+flower", {"soft_floral": 0.7, "aquatic": 0.3}),
    ("cotton+candy", {"sugar": 1}),
    ("rose+water", {"rose": 1}),
    ("patchouli+leaf", {"patchouli": 1}),
    ("tropical+fruits|exotic+fruits|tropical+fruit", {"tropical": 1}),
    ("violet+leaf|violet+leaves|fig+leaf|tomato+leaf|green+leaves", {"green": 1}),
    ("bay+leaf|laurel|laurels", {"herbal": 0.6, "warm_spice": 0.4}),
    ("coconut+water|sea|marine|aquatic|water|watery|ozonic|calone", {"aquatic": 1}),
    ("coconut|milk|cream|lactonic|rice|butter|custard", {"coconut": 1}),
    ("vanilla+orchid", {"vanilla": 0.5, "soft_floral": 0.5}),
    ("white+amber|black+amber", {"amber": 1}),
    ("cashmere+musk|white+musk|natural+musk|black+musk", {"musk": 1}),
    ("musk+mallow|ambrette", {"musk": 0.7, "powder": 0.3}),
    ("tonka|coumarin|hay|immortelle", {"vanilla": 0.5, "tobacco": 0.25, "nuts": 0.25}),
    ("birch|cade|smoke|smoky|campfire|gunpowder", {"smoke": 0.7, "leather": 0.3}),
    ("guaiac|palo+santo|cypriol|nagarmotha|papyrus", {"dry_wood": 0.5, "smoke": 0.5}),
    ("juniper", {"conifer": 0.6, "fresh_spice": 0.4}),
    ("gurjan|fir|pine|spruce|cypress|hinoki|conifer|mastic|lentisque", {"conifer": 1}),
    ("oakmoss|moss|fern", {"moss": 1}),
    ("bitter+almond|almond|hazelnut|pistachio|chestnut|nut|sesame|walnut", {"nuts": 1}),
    ("green+tea|black+tea|white+tea|tea|mate|rooibos", {"tea": 1}),
    ("lemon+verbena|verbena|lemongrass|citronella", {"citrus": 0.6, "herbal": 0.4}),
    ("rosewood", {"woods": 0.7, "rose": 0.3}),
    ("cassis|currant|blackcurrant", {"berry": 0.7, "green": 0.3}),
    ("star+anise|anise|licorice|fennel|absinthe", {"anise": 1}),
    ("carrot", {"powder": 0.6, "earth": 0.4}),
    ("sweet+pea|passion+flower", {"soft_floral": 1}),
    ("tobacco", {"tobacco": 1}),
    # Citrus and fresh.
    (
        "bergamot|lemon|orange|mandarin|tangerine|grapefruit|lime|citrus|citruses|citron|yuzu"
        "|pomelo|clementine|kumquat|calamansi",
        {"citrus": 1},
    ),
    ("aldehydes|aldehyde|soap|laundry|cotton|linen|hedione|clean|starch", {"clean": 1}),
    ("mint|peppermint|spearmint|eucalyptus|camphor|menthol|wintergreen", {"cool": 1}),
    ("lavender|lavandin", {"lavender": 1}),
    ("salt|salty|mineral|metallic|sand|seaweed|driftwood|ice|stone|flint", {"mineral": 1}),
    (
        "rosemary|sage|basil|thyme|artemisia|wormwood|davana|chamomile|tarragon|angelica|myrtle"
        "|oregano|herbal|aromatic|dill|parsley|lentil|hyssop|marjoram|cannabis",
        {"herbal": 1},
    ),
    (
        "green|grass|galbanum|ivy|bamboo|leaves|clover|cucumber|hemp|leaf|dew|aloe",
        {"green": 1},
    ),
    # Fruit.
    ("rhubarb", {"berry": 0.5, "green": 0.5}),
    ("fig", {"stonefruit": 0.4, "green": 0.3, "coconut": 0.3}),
    ("apple|pear|melon|watermelon|quince|grapes|grape|litchi|lychee", {"orchard": 1}),
    (
        "raspberry|strawberry|cherry|blackberry|blueberry|cranberry|berries|pomegranate|berry",
        {"berry": 1},
    ),
    ("dates|raisin|dried|prune|date", {"stonefruit": 0.6, "honey": 0.4}),
    ("peach|plum|apricot|nectarine|mirabelle|fruity|fruits|fruit", {"stonefruit": 1}),
    (
        "pineapple|mango|passionfruit|guava|papaya|banana|kiwi|tropical|exotic|solar",
        {"tropical": 1},
    ),
    # Flowers.
    ("rose|geranium|roses", {"rose": 1}),
    (
        "jasmine|tuberose|gardenia|frangipani|tiare|champaca|sambac|stephanotis|white+flowers",
        {"white_floral": 1},
    ),
    (
        "ylang|mimosa|osmanthus|honeysuckle|narcissus|broom|marigold|cassie|jonquil|tagetes",
        {"yellow_floral": 1},
    ),
    ("iris|orris|violet|heliotrope|powdery|powder|lipstick|makeup", {"powder": 1}),
    ("carnation", {"warm_spice": 0.5, "soft_floral": 0.5}),
    (
        "freesia|peony|magnolia|lily|orchid|floral|flowers|cyclamen|lilac|hyacinth|hibiscus"
        "|wisteria|tulip|hawthorn|petals|flower|blossom|wildflowers|dahlia|acacia|petalia",
        {"soft_floral": 1},
    ),
    # Spice.
    ("saffron", {"warm_spice": 0.6, "leather": 0.4}),
    (
        "cardamom|pepper|ginger|coriander|elemi|caraway|pimento|sichuan|akigalawood|peppercorn",
        {"fresh_spice": 1},
    ),
    (
        "cinnamon|clove|cloves|nutmeg|cumin|spices|spicy|cassia|turmeric|mace|allspice|chili",
        {"warm_spice": 1},
    ),
    # Sweet.
    ("vanilla|vanille|vanila|vanillin", {"vanilla": 1}),
    (
        "caramel|sugar|praline|toffee|marshmallow|candy|sweet|gourmand|whipped|cake|syrup|meringue"
        "|waffle|dessert|brulee|nougat|cookie",
        {"sugar": 1},
    ),
    ("chocolate|cacao|cocoa|coffee|espresso", {"roasted": 1}),
    ("honey|beeswax|propolis", {"honey": 1}),
    (
        "rum|cognac|whiskey|whisky|champagne|wine|gin|liquor|brandy|bourbon|vodka|tequila|sake"
        "|liqueur|prosecco|amaretto",
        {"booze": 1},
    ),
    # Base.
    ("incense|olibanum|frankincense", {"incense": 1}),
    (
        "labdanum|benzoin|myrrh|myrhh|styrax|storax|opoponax|balsam|resin|resins|balsamic|copal"
        "|tolu|peru|cistus|copaiba",
        {"resin": 1},
    ),
    ("ambergris|ambroxan|ambrox|cetalox|ambrofix", {"ambergris": 1}),
    ("amberwood|ambermax", {"amber": 0.5, "dry_wood": 0.5}),
    ("amber|oriental", {"amber": 1}),
    ("suede", {"leather": 0.7, "powder": 0.3}),
    ("leather", {"leather": 1}),
    ("civet|castoreum|animal|animalic|skin|hyrax|hyraceum", {"animalic": 1}),
    ("oud|agarwood", {"oud": 1}),
    ("patchouli", {"patchouli": 1}),
    ("vetiver|vetyver|earthy|soil|truffle|mushroom|beetroot|roots", {"earth": 1}),
    ("cashmeran|cashmere|velvet", {"musk": 0.5, "woods": 0.5}),
    ("sandalwood|sandal|sandalowood|amyris|massoia", {"creamy_wood": 1}),
    ("cedar|cedarwood|iso", {"dry_wood": 1}),
    (
        "wood|woods|woody|woodsy|oak|teak|mahogany|ebony|birchwood|maple|sycamore|walnutwood",
        {"woods": 1},
    ),
    ("musk|musks|musky", {"musk": 1}),
)
_COMPILED = tuple(
    (tuple(frozenset(option.split("+")) for option in words.split("|")), shares)
    for words, shares in _NOTE_RULES
)

# Wearers' accords describe the whole scent; notes add detail and timing.
ACCORD_SHARE = 0.55
STAGE = {"top": "opening", "middle": "heart", "base": "drydown"}
# A listed note always counts for something, even when few people voted for it.
NOTE_FLOOR = 0.12
NOTE_DEFAULT = 0.5


@lru_cache(maxsize=8192)
def note_facets(slug: str) -> tuple[tuple[str, float], ...]:
    """The facets of one note slug, or nothing when the note is not recognized."""
    words = frozenset(slug.lower().replace("_", "-").split("-"))
    for options, shares in _COMPILED:
        if any(option <= words for option in options):
            return tuple(shares.items())
    return tuple(ACCORDS.get(slug, {}).items())


@dataclass(frozen=True)
class ScentProfile:
    """Facet shares that sum to one, for the whole scent and for each phase of wear."""

    overall: Shares
    phases: tuple[Shares, Shares, Shares]

    @property
    def known(self) -> bool:
        return bool(self.overall)


def _normalized(values: Shares) -> Shares:
    total = sum(values.values())
    return {key: value / total for key, value in values.items()} if total > 0 else {}


def build_profile(
    notes: Iterable[tuple[str, str, float | None]],
    accords: Iterable[tuple[str, float]],
    *,
    rarity: Shares | None = None,
    family: str | None = None,
) -> ScentProfile:
    """Combine ``(slug, stage, weight)`` notes with ``(slug, strength)`` accords.

    ``rarity`` scales each facet by how telling it is: musk and woods are in most fragrances and
    say less about one than smoke or anise do.
    """
    from_notes: Shares = {}
    timing: list[Shares] = [{}, {}, {}]
    for slug, stage, weight in notes:
        amount = NOTE_DEFAULT if weight is None else max(NOTE_FLOOR, min(1.0, weight))
        for facet, share in note_facets(slug):
            mass = amount * share
            from_notes[facet] = from_notes.get(facet, 0.0) + mass
            usual = FACETS[facet].phases
            fixed = STAGE.get(stage)
            for index, phase in enumerate(PHASES):
                # The stage a house lists is the better guide; the rest is the facet's habit.
                here = (
                    usual[index] if fixed is None else 0.7 * (phase == fixed) + 0.3 * usual[index]
                )
                timing[index][facet] = timing[index].get(facet, 0.0) + mass * here
    from_accords: Shares = {}
    for slug, strength in accords:
        for facet, share in ACCORDS.get(slug, {}).items():
            from_accords[facet] = from_accords.get(facet, 0.0) + max(0.0, strength) * share
    if not from_notes and not from_accords and family:
        for word in family.lower().split():
            for facet, share in ACCORDS.get(word, {}).items():
                from_accords[facet] = from_accords.get(facet, 0.0) + share

    note_total, accord_total = sum(from_notes.values()), sum(from_accords.values())
    accord_share = 0.0 if not accord_total else 1.0 if not note_total else ACCORD_SHARE
    overall: Shares = {}
    phases: list[Shares] = [{}, {}, {}]
    for facet in from_notes.keys() | from_accords.keys():
        scale = (rarity or {}).get(facet, 1.0)
        note_mass = from_notes.get(facet, 0.0) / note_total if note_total else 0.0
        accord_mass = from_accords.get(facet, 0.0) / accord_total if accord_total else 0.0
        overall[facet] = scale * ((1 - accord_share) * note_mass + accord_share * accord_mass)
        for index in range(3):
            # Accords have no stage of their own: they follow this scent's notes, or the habit.
            placed = (
                timing[index][facet] / from_notes[facet]
                if from_notes.get(facet)
                else FACETS[facet].phases[index]
            )
            phases[index][facet] = overall[facet] * placed
    return ScentProfile(
        _normalized(overall),
        (_normalized(phases[0]), _normalized(phases[1]), _normalized(phases[2])),
    )
