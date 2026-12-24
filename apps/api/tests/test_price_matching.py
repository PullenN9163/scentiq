from dataclasses import replace
from decimal import Decimal

import pytest

from scentiq_api.services.price_matching import Listing, Wanted, best_offers, match, size_of

SAUVAGE = Wanted("Dior", "Sauvage", "Eau de Parfum", gender="male", release_year=2018)


def listing(title: str, price: str = "120", shop: str = "FragranceNet", **more: str) -> Listing:
    return Listing(
        title=title, shop=shop, price=Decimal(price), currency=more.pop("currency", "USD"), **more
    )


@pytest.mark.parametrize(
    ("title", "size"),
    [
        ("Sauvage 100ml", 100),
        ("Sauvage 3.4 oz", 100),
        ("Sauvage 3.3 FL. OZ.", 100),
        ("Sauvage 1.6oz", 50),
        ("Sauvage 1.7 fl oz / 50 ml", 50),
        ("Sauvage 6.8 Ounces", 200),
        ("Sauvage .33 oz", 10),
        ("Sauvage 7,5 ml", 7.5),
        ("Sauvage 95ml", 95),
        ("Sauvage 105ml", 105),
        ("Sauvage 240 ml", 240),
        ("Sauvage 3.2 oz / 95 ml", 95),
        ("Sauvage 98 ml", 100),
        ("Sauvage 29.6 ml", 30),
        ("Sauvage", None),
        ("Sauvage 100 ml and 10 ml", None),
        ("Sauvage 50ml + 50ml", None),
        ("Sauvage 1.7 oz and 1.7 oz", None),
        ("Sauvage 100 ml 1.7 oz", None),
        ("Sauvage 100000 ml 3.4 oz", None),
    ],
)
def test_a_title_states_one_bottle_size_or_none(title: str, size: float | None) -> None:
    assert size_of(title) == (None if size is None else Decimal(str(size)))


@pytest.mark.parametrize(
    "title",
    [
        "Dior Sauvage Eau de Parfum 100ml",
        "Christian Dior Men's Sauvage EDP Spray 3.4 oz",
        "Sauvage by Christian Dior for Men 3.4 oz Eau de Parfum Spray New in Box",
        "Dior Sauvage 2018 Eau De Parfum, 100 mL",
        "DIOR Sauvage Eau de Parfum Cologne for Him 3.4 fl. oz.",
        "Dior Sauvage Cologne EDP Spray 100ml",
    ],
)
def test_the_same_bottle_is_recognized_however_shops_write_it(title: str) -> None:
    offer = match(SAUVAGE, listing(title))
    assert offer is not None and offer.size_ml == 100


@pytest.mark.parametrize(
    "title",
    [
        # Another fragrance from the same house, or another strength.
        "Dior Sauvage Elixir 100ml Eau de Parfum",
        "Dior Sauvage Eau de Toilette 100ml",
        "Dior Sauvage Parfum 100ml",
        "Dior Eau Sauvage Eau de Parfum Extreme 100ml",
        "Dior Homme Eau de Parfum 100ml",
        # Another house.
        "Lattafa Sauvage Eau de Parfum 100ml",
        "Inspired by Dior Sauvage Eau de Parfum 100ml",
        # Not one new full bottle.
        "Dior Sauvage Eau de Parfum 100ml Tester",
        "Dior Sauvage Eau de Parfum Gift Set 100ml",
        "Dior Sauvage Eau de Parfum Sample 1ml",
        "Dior Sauvage Eau de Parfum 2 x 50ml",
        "Dior Sauvage Eau de Parfum Refill 300ml",
        "Dior Sauvage Eau de Parfum 100ml no box",
        "Dior Sauvage Eau de Parfum 100ml pre-owned",
        "Dior Sauvage Eau de Parfum 100ml After Shave Lotion",
        "Dior Sauvage Eau de Parfum for Women 100ml",
        "Dior Sauvage Eau de Parfum 2ml",
        "Dior Sauvage Eau de Parfum",
    ],
)
def test_anything_uncertain_is_left_out(title: str) -> None:
    assert match(SAUVAGE, listing(title)) is None


def test_resellers_other_currencies_and_used_bottles_are_left_out() -> None:
    title = "Dior Sauvage Eau de Parfum 100ml"
    assert match(SAUVAGE, listing(title, shop="eBay - perfumeseller")) is None
    assert match(SAUVAGE, listing(title, shop="Poshmark")) is None
    assert match(SAUVAGE, listing(title, currency="EUR")) is None
    assert match(SAUVAGE, listing(title, price="0")) is None
    assert match(SAUVAGE, listing(title, price="999999999")) is None
    assert match(SAUVAGE, listing(title, remarks="Used · Free delivery")) is None


@pytest.mark.parametrize("size", ["100000", "9" * 60])
def test_an_impossible_size_is_left_out(size: str) -> None:
    assert match(SAUVAGE, listing(f"Dior Sauvage Eau de Parfum {size}ml")) is None


def test_a_house_or_name_may_hold_a_word_that_is_otherwise_a_warning() -> None:
    musk = Wanted("The Body Shop", "White Musk", "Eau de Toilette")
    assert match(musk, listing("The Body Shop White Musk Eau de Toilette 60ml"))
    assert match(musk, listing("The Body Shop White Musk Body Lotion 60ml")) is None
    works = Wanted("Bath & Body Works", "Champagne Toast", "Eau de Parfum")
    assert match(works, listing("Bath & Body Works Champagne Toast Eau de Parfum 50ml"))


def test_the_eau_of_a_strength_is_no_part_of_a_name() -> None:
    sauvage = replace(SAUVAGE, other_names=frozenset({"eau sauvage", "sauvage elixir"}))
    assert match(sauvage, listing("Dior Sauvage Eau de Parfum 100ml"))
    assert match(sauvage, listing("Dior Men's Sauvage Eau de Parfum Spray, 3.4 oz."))
    assert match(sauvage, listing("Dior Eau Sauvage Eau de Parfum 100ml")) is None
    toilette = "Eau de Toilette"
    eau = Wanted("Dior", "Eau Sauvage", toilette, "male", other_names=frozenset({"sauvage"}))
    assert match(eau, listing("Dior Eau Sauvage Eau de Toilette 100ml"))
    assert match(eau, listing("Dior Sauvage Eau de Toilette 100ml")) is None
    rochas = Wanted("Rochas", "Eau de Rochas", toilette)
    assert match(rochas, listing("Rochas Eau de Rochas Eau de Toilette 100ml"))
    assert match(rochas, listing("Rochas Femme Eau de Toilette 100ml")) is None
    hermes = Wanted("Hermès", "Eau d'Hermes", toilette)
    assert match(hermes, listing("Hermes Eau de Toilette 100ml")) is None
    # Called by nothing but its strength.
    assert match(Wanted("Chloé", "Chloé Eau de Parfum"), listing("Chloe Eau de Parfum 75ml"))


def test_names_made_of_the_same_words_are_told_apart() -> None:
    house = "Jean Paul Gaultier"
    male = Wanted(house, "Le Male", other_names=frozenset({"le male le"}))
    parfum = Wanted(house, "Le Male Le Parfum", "Parfum", other_names=frozenset({"le male"}))
    assert match(male, listing(f"{house} Le Male Eau de Toilette 125ml"))
    assert match(male, listing(f"{house} Le Male Le Parfum 125ml")) is None
    assert match(parfum, listing(f"{house} Le Male Le Parfum 125ml"))
    assert match(parfum, listing(f"{house} Le Male 125ml")) is None
    assert match(Wanted("Tom Ford", "Noir de Noir"), listing("Tom Ford Noir 100ml")) is None
    noir = Wanted("Tom Ford", "Noir", other_names=frozenset({"noir de noir"}))
    assert match(noir, listing("Tom Ford Noir de Noir 100ml")) is None
    ginza = Wanted("Shiseido", "Ginza", other_names=frozenset({"the ginza"}))
    assert match(ginza, listing("Shiseido Ginza 50ml"))
    assert match(ginza, listing("Shiseido The Ginza 50ml")) is None
    hilton = Wanted("Paris Hilton", "Paris Hilton for Men", other_genders=frozenset({"female"}))
    assert match(hilton, listing("Paris Hilton for Men 100ml"))
    assert match(hilton, listing("Paris Hilton for Women 100ml")) is None
    laura = Wanted("Laura Biagiotti", "Laura")
    assert match(laura, listing("Laura by Laura Biagiotti 75ml"))
    assert match(laura, listing("Laura Biagiotti 75ml")) is None
    tommy = Wanted("Tommy Hilfiger", "Tommy Girl", other_names=frozenset({"the girl"}))
    the = Wanted("Tommy Hilfiger", "The Girl", other_names=frozenset({"tommy girl"}))
    for title, one, other in (
        ("Tommy Girl by Tommy Hilfiger 100ml", tommy, the),
        ("Tommy Hilfiger The Girl 100ml", the, tommy),
    ):
        assert match(one, listing(title))
        assert match(other, listing(title)) is None


def test_a_name_in_another_alphabet_is_never_guessed() -> None:
    oud = Wanted("Ajmal", "عود", "Eau de Parfum")
    assert match(oud, listing("Ajmal Eau de Parfum 100ml")) is None
    assert not oud.recognizable
    assert match(Wanted("Новая Заря", "Only You"), listing("Only You 100ml")) is None


@pytest.mark.parametrize("name", ["No 5", "N°5", "Nº 5", "No.5"])
def test_a_number_is_the_same_however_it_is_written(name: str) -> None:
    chanel = Wanted("Chanel", name, "Eau de Parfum", other_names=frozenset({"no 5 l eau", "n 19"}))
    for written in ("N°5", "No. 5", "Nº5", "No 5"):
        assert match(chanel, listing(f"CHANEL {written} Eau de Parfum 100ml")), written
    assert match(chanel, listing("CHANEL N°19 Eau de Parfum 100ml")) is None


def test_a_house_may_leave_off_what_it_trades_in() -> None:
    title = "Jo Malone Peony & Blush Suede Cologne 100ml"
    assert match(Wanted("Jo Malone London", "Peony & Blush Suede", "Cologne"), listing(title))
    assert match(Wanted("Lattafa Perfumes", "Khamrah"), listing("Lattafa Khamrah EDP 100ml"))


def test_an_oil_or_body_spray_must_be_called_one() -> None:
    oil = Wanted("Nemat", "Amber", "Perfume Oil", other_strengths=frozenset({"Eau de Parfum"}))
    assert match(oil, listing("Nemat Amber Perfume Oil 10ml"))
    assert match(oil, listing("Nemat Amber 50ml")) is None
    assert match(oil, listing("Nemat Amber Eau de Parfum 50ml")) is None
    spray = Wanted("Adidas", "Dynamic Pulse", "Body Spray")
    assert match(spray, listing("Adidas Dynamic Pulse Body Spray 150ml"))
    assert match(spray, listing("Adidas Dynamic Pulse 100ml")) is None
    toilette = Wanted("Adidas", "Dynamic Pulse", "Eau de Toilette")
    assert match(toilette, listing("Adidas Dynamic Pulse Body Spray 150ml")) is None


def test_a_year_in_a_name_must_be_in_the_title() -> None:
    sade = Wanted("Histoires de Parfums", "1740 Marquis de Sade", "Eau de Parfum")
    assert match(sade, listing("Histoires de Parfums 1740 Marquis de Sade Eau de Parfum 120ml"))
    dated = Wanted("Dior", "Dior Homme 2020", "Eau de Toilette", release_year=2020)
    plain = Wanted("Dior", "Dior Homme", "Eau de Toilette", release_year=2011)
    for title, edition, other in (
        ("Dior Homme Eau de Toilette 100ml", plain, dated),
        ("Dior Homme 2020 Eau de Toilette 100ml", dated, plain),
    ):
        assert match(edition, listing(title))
        assert match(other, listing(title)) is None


@pytest.mark.parametrize(
    ("remark", "new"),
    [("Never used", True), ("Not used", True), ("Used", False), ("Pre-owned · Never used", False)],
)
def test_never_used_is_new(remark: str, new: bool) -> None:
    title = "Dior Sauvage Eau de Parfum 100ml"
    assert (match(SAUVAGE, listing(title, remarks=remark)) is not None) is new


def test_an_unstated_strength_counts_only_when_the_house_sells_just_one() -> None:
    title = "Creed Aventus 3.3 oz for Men"
    alone = Wanted("Creed", "Aventus", "Eau de Parfum", gender="male")
    assert match(alone, listing(title)) is not None
    with_cologne = Wanted(
        "Creed", "Aventus", "Eau de Parfum", other_strengths=frozenset({"Cologne"})
    )
    assert match(with_cologne, listing(title)) is None


def test_another_entry_of_unknown_strength_means_a_title_must_say() -> None:
    eros = Wanted("Versace", "Eros", "Eau de Toilette", other_strengths=frozenset({None}))
    assert match(eros, listing("Versace Eros 100ml Spray for Men")) is None
    eros = replace(eros, gender="male")
    assert match(eros, listing("Versace Eros 100ml Spray for Men")) is None
    assert match(eros, listing("Versace Eros Eau de Toilette 100ml Spray for Men")) is not None
    # Listed twice with nothing known of either, it is one fragrance as far as anyone can tell.
    unknown = replace(eros, concentration=None)
    assert match(unknown, listing("Versace Eros 100ml Spray for Men")) is not None


def test_a_missing_apostrophe_changes_nothing() -> None:
    jadore = Wanted("Dior", "J'adore", "Eau de Parfum", gender="female")
    for title in ("Dior Jadore", "Dior J'adore", "Dior J\u2019adore"):
        assert match(jadore, listing(f"{title} Eau de Parfum 3.4 oz")) is not None
    bombshell = Wanted("Victoria's Secret", "Bombshell", "Eau de Parfum", gender="female")
    assert match(bombshell, listing("Victorias Secret Bombshell Eau de Parfum 100ml")) is not None


def test_a_title_may_name_the_line() -> None:
    jazz = Wanted("Maison Margiela", "Jazz Club", "Eau de Toilette", line="Replica")
    title = "Maison Margiela REPLICA Jazz Club Eau de Toilette 100 ml"
    assert match(jazz, listing(title)) is not None
    assert match(replace(jazz, line=None), listing(title)) is None


def test_an_entry_without_a_strength_leaves_the_others_to_their_own_entries() -> None:
    sauvage = Wanted("Dior", "Sauvage", other_strengths=frozenset({"Eau de Parfum", "Parfum"}))
    assert match(sauvage, listing("Dior Sauvage Eau de Toilette 100ml")) is not None
    assert match(sauvage, listing("Dior Sauvage Eau de Parfum 100ml")) is None
    assert match(sauvage, listing("Dior Sauvage 100ml")) is None


def test_the_strength_is_the_one_the_title_states_outright() -> None:
    others = frozenset({"Eau de Toilette", "Eau de Parfum"})
    parfum = Wanted("Dior", "Sauvage", "Parfum", gender="male", other_strengths=others)
    assert match(parfum, listing("Dior Sauvage Parfum 100ml")) is not None
    assert match(parfum, listing("Christian Dior Parfum Sauvage EDT 100ml")) is None
    eros = Wanted("Versace", "Eros", "Eau de Parfum", gender="male")
    assert match(eros, listing("Versace Eros Cologne EDT 3.4 oz for men")) is None
    assert match(eros, listing("Versace Eros Eau de Toilette Eau de Parfum 100ml")) is None
    # The house's or the fragrance's own name says nothing about strength.
    russe = Wanted("Parfum d'Empire", "Ambre Russe", "Eau de Parfum")
    assert match(russe, listing("Parfum d'Empire Ambre Russe 100ml")) is not None
    sacre = Wanted("Caron", "Parfum Sacre", "Eau de Parfum", gender="female")
    assert match(sacre, listing("Caron Parfum Sacre 100ml")) is not None


def test_a_strength_inside_a_name_tells_it_apart() -> None:
    sport = Wanted(
        "Chanel",
        "Allure Homme Sport",
        "Eau de Toilette",
        gender="male",
        other_strengths=frozenset({"Eau de Toilette"}),
        other_words=frozenset({"cologne"}),
    )
    cologne = replace(sport, name="Allure Homme Sport Cologne", other_words=frozenset())
    plain = listing("Chanel Allure Homme Sport Eau de Toilette 100ml")
    named = listing("Chanel Allure Homme Sport Cologne Eau de Toilette 100ml")
    assert match(sport, plain) is not None and match(sport, named) is None
    assert match(cologne, named) is not None and match(cologne, plain) is None
    # One named after its strength is not whatever has only the rest of its name.
    sauvage = Wanted("Dior", "Sauvage Eau de Parfum", gender="male")
    assert match(sauvage, listing("Dior Sauvage 100ml")) is None
    assert match(sauvage, listing("Dior Sauvage EDP 100ml")) is not None


def test_eau_de_cologne_is_a_strength_but_cologne_is_not() -> None:
    homme = Wanted("Dior", "Dior Homme", "Eau de Toilette", gender="male")
    assert match(homme, listing("Dior Homme Eau de Cologne 125ml")) is None
    assert match(homme, listing("Dior Homme Cologne 125ml")) is not None
    aventus = Wanted(
        "Creed",
        "Aventus",
        "Eau de Cologne",
        gender="male",
        other_strengths=frozenset({"Eau de Parfum"}),
    )
    assert match(aventus, listing("Creed Aventus Cologne for Men 100ml")) is None
    assert match(aventus, listing("Creed Aventus Eau de Cologne 100ml")) is not None


def test_mens_and_womens_versions_keep_their_own_prices() -> None:
    for gender in (None, "unisex"):
        guilty = Wanted("Gucci", "Guilty", "Eau de Parfum", gender=gender)
        assert match(guilty, listing("Gucci Guilty Pour Homme Eau de Parfum 90ml")) is None
        assert match(guilty, listing("Gucci Guilty Eau de Parfum for Men and Women 90ml"))
        assert match(guilty, listing("Gucci Guilty Eau de Parfum 90ml"))
    men = Wanted(
        "Calvin Klein", "Eternity for Men", "Eau de Parfum", other_genders=frozenset({"female"})
    )
    assert match(men, listing("Calvin Klein Eternity Eau de Parfum 100ml")) is None
    assert match(men, listing("Calvin Klein Eternity for Women Eau de Parfum 100ml")) is None
    assert match(men, listing("Calvin Klein Eternity for Men Eau de Parfum 100ml")) is not None


def test_another_fragrance_made_of_everyday_words_is_not_taken_for_this_one() -> None:
    hugo = Wanted(
        "Hugo Boss",
        "Hugo",
        "Eau de Toilette",
        gender="male",
        other_names=frozenset({"the scent", "boss", "boss bottled"}),
    )
    assert match(hugo, listing("Hugo Boss The Scent Eau de Toilette 100ml")) is None
    assert match(hugo, listing("Hugo Boss Hugo Eau de Toilette 100ml for Men")) is not None
    women = Wanted(
        "Burberry", "Burberry for Women", "Eau de Parfum", other_names=frozenset({"her"})
    )
    assert match(women, listing("Burberry Her Eau de Parfum 100ml for Women")) is None
    # A name of its own is enough, whatever else the house sells.
    eros = Wanted(
        "Versace",
        "Eros",
        "Eau de Toilette",
        gender="male",
        other_names=frozenset({"pour homme", "eros flame"}),
    )
    assert match(eros, listing("Versace Eros Pour Homme Eau de Toilette 100ml")) is not None


def test_houses_are_found_by_their_short_names_and_accents_do_not_matter() -> None:
    libre = Wanted("Yves Saint Laurent", "Libre", "Eau de Parfum", gender="female")
    assert match(libre, listing("YSL Libre Eau de Parfum 1.6 oz")) is not None
    belle = Wanted("Lancome", "La Vie Est Belle", "Eau de Parfum", gender="female")
    assert match(belle, listing("Lancôme La Vie est Belle Eau de Parfum 50ml")) is not None
    one = Wanted("Dolce&Gabbana", "The One", "Eau de Parfum")
    assert match(one, listing("Dolce & Gabbana The One EDP 100ml")) is not None


def test_offers_keep_each_shops_lowest_price_and_drop_the_implausible() -> None:
    title = "Dior Sauvage Eau de Parfum {}ml"
    offers = best_offers(
        SAUVAGE,
        [
            listing(title.format(100), "130", "Sephora"),
            listing(title.format(100), "118", "sephora"),
            listing(title.format(100), "125", "Macy's"),
            listing(title.format(100), "19.99", "Too Good"),
            listing(title.format(60), "95", "Sephora"),
        ],
    )
    assert [(offer.shop, int(offer.size_ml), str(offer.price)) for offer in offers] == [
        ("Sephora", 60, "95"),
        ("sephora", 100, "118"),
        ("Macy's", 100, "125"),
    ]


def test_every_size_keeps_its_own_cheapest_shops() -> None:
    offers = best_offers(
        SAUVAGE,
        [
            listing(f"Dior Sauvage Eau de Parfum {size}ml", str(size + shop), f"Shop {shop:02}")
            for size in (10, 30, 60, 100, 200)
            for shop in range(12)
        ],
    )
    sizes = [int(offer.size_ml) for offer in offers]
    assert {size: sizes.count(size) for size in set(sizes)} == dict.fromkeys(
        (10, 30, 60, 100, 200), 10
    )
    assert offers == sorted(offers, key=lambda offer: (offer.price, offer.shop))


def test_an_unknown_strength_has_no_price_when_shops_sell_several() -> None:
    unknown = Wanted("Dior", "Sauvage")
    toilette = listing("Dior Sauvage EDT 100ml", "90", "One")
    unstated = listing("Dior Sauvage 100ml", "95", "Two")
    parfum = listing("Dior Sauvage Parfum 100ml", "150", "Three")
    assert len(best_offers(unknown, [toilette, unstated])) == 2
    assert best_offers(unknown, [toilette, unstated, parfum]) == []


def test_the_search_names_the_house_and_strength_once() -> None:
    assert SAUVAGE.query == "Dior Sauvage Eau de Parfum"
    assert Wanted("Dior", "Dior Homme Parfum", "Parfum").query == "Dior Homme Parfum"
    assert Wanted("Avon", "Savon Blanc").query == "Avon Savon Blanc"
    assert Wanted("Avon", "Avon Blanc").query == "Avon Blanc"
