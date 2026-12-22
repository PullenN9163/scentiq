from __future__ import annotations

from decimal import Decimal

from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user
from sqlalchemy import event, inspect
from sqlalchemy.orm import Session

from scentiq_api.models import Accord, Fragrance, FragranceAccord
from scentiq_api.repositories import DiscoveryRepository, FragranceRepository, LayeringRepository
from scentiq_api.schemas import FragranceCreateRequest
from scentiq_api.services import DiscoveryService, FragranceService, LayeringService


def test_catalog_summary_exposes_live_fields_and_top_three_accords(session: Session) -> None:
    user = make_user(session, email="summary@example.test")
    brand = make_brand(session, name="Source House")
    fragrance = make_fragrance(
        session,
        brand=brand,
        name="Source Scent",
        accords=("woody", "amber", "floral", "citrus"),
    )
    fragrance.gender = "unisex"
    fragrance.olfactory_family = "Woody"
    fragrance.image_url = "https://example.test/scent.jpg"
    fragrance.rating_average = Decimal("4.25")
    fragrance.rating_count = 42
    for index, link in enumerate(fragrance.accord_links):
        link.weight = Decimal("1.0") - Decimal(index) / Decimal("10")
    session.flush()

    result = FragranceService(FragranceRepository(session)).search(user.id)[0]

    assert result.gender == "unisex"
    assert result.olfactory_family == "Woody"
    assert result.image_url == "https://example.test/scent.jpg"
    assert result.rating_average == 4.25
    assert result.rating_count == 42
    assert len(result.top_accords) == 3


def test_catalog_search_filters_sorts_and_offsets(session: Session) -> None:
    user = make_user(session, email="filter@example.test")
    brand = make_brand(session, name="Filter House")
    low = make_fragrance(session, brand=brand, name="Low", seasons=("fall",))
    high = make_fragrance(session, brand=brand, name="High", seasons=("fall",))
    woody = Accord(name="Woody", slug="woody")
    session.add(woody)
    session.flush()
    for item in (low, high):
        session.add(FragranceAccord(fragrance_id=item.id, accord_id=woody.id, weight=Decimal("1")))
    for item, popularity in ((low, 10), (high, 100)):
        item.gender = "unisex"
        item.olfactory_family = "Woody"
        item.popularity_score = popularity
        item.search_text = f"filter house {item.name.lower()}"
    session.flush()

    result = FragranceService(FragranceRepository(session)).search(
        user.id,
        gender="unisex",
        family="Woody",
        season="fall",
        accord="woody",
        sort="popular",
        offset=1,
    )

    assert [item.name for item in result] == ["Low"]


def test_custom_fragrance_populates_folded_search_text(session: Session) -> None:
    user = make_user(session, email="custom-search@example.test")
    service = FragranceService(FragranceRepository(session))

    created = service.create_custom(
        user.id,
        FragranceCreateRequest(
            brand_name="Maison Élan", name="Crème & Cedar", concentration="Eau de Parfum"
        ),
    )

    stored = session.get(Fragrance, created.id)
    assert stored is not None
    assert stored.search_text == "maison elan creme and cedar eau de parfum"


def test_search_reuses_sort_join_for_brand(session: Session) -> None:
    user = make_user(session, email="brand-join@example.test")
    brand = make_brand(session, name="Test House")
    make_fragrance(session, brand=brand, name="Example", accords=("amber", "rose", "musk"))
    make_fragrance(session, brand=brand, name="Second")
    session.flush()
    user_id = user.id
    session.expunge_all()
    sql: list[str] = []

    def capture(statement: str, **_: object) -> None:
        sql.append(statement.lower())

    connection = session.connection()
    event.listen(connection, "before_cursor_execute", capture, named=True)
    try:
        result = FragranceRepository(session).search(user_id, limit=2, sort="name")
        assert [item.name for item in result] == ["Example", "Second"]
        assert len(result[0].accord_links) == 3
        assert result[0].brand.name == "Test House"
    finally:
        event.remove(connection, "before_cursor_execute", capture)
    assert sql[0].count("join brands") == 1
    assert len(sql) == 1  # Bounded summaries include brand and accords.


def test_catalog_search_uses_the_indexed_folded_document_only(session: Session) -> None:
    user = make_user(session, email="indexed-search@example.test")
    brand = make_brand(session, name="Search House")
    fragrance = make_fragrance(session, brand=brand, name="Visible Name")
    fragrance.search_text = "canonical document"
    session.flush()

    results = FragranceService(FragranceRepository(session)).search(user.id, query="Visible Name")

    assert results == []


def test_discovery_excludes_owned_and_returns_deterministic_scores(session: Session) -> None:
    user = make_user(session, email="discover@example.test")
    brand = make_brand(session, name="Discovery House")
    owned = make_fragrance(
        session,
        brand=brand,
        name="Owned",
        seasons=("fall",),
    )
    candidate = make_fragrance(
        session,
        brand=brand,
        name="Candidate",
        seasons=("fall",),
    )
    woody = Accord(name="Woody", slug="woody")
    amber = Accord(name="Amber", slug="amber")
    session.add_all((woody, amber))
    session.flush()
    session.add_all(
        (
            FragranceAccord(fragrance_id=owned.id, accord_id=woody.id, weight=Decimal("1")),
            FragranceAccord(fragrance_id=candidate.id, accord_id=woody.id, weight=Decimal("1")),
            FragranceAccord(fragrance_id=candidate.id, accord_id=amber.id, weight=Decimal("0.5")),
        )
    )
    candidate.popularity_score = 50
    make_collection_item(session, user=user, fragrance=owned)
    session.flush()

    results = DiscoveryService(DiscoveryRepository(session)).discover(user.id)

    assert [item.fragrance.id for item in results] == [candidate.id]
    assert results[0].taste_match > 0
    assert results[0].collection_expansion > 0
    assert 0 <= results[0].redundancy_risk <= 1


def test_discovery_paginates_after_catalog_wide_scoring(session: Session) -> None:
    user = make_user(session, email="discover-page@example.test")
    brand = make_brand(session, name="Discovery Page House")
    owned = make_fragrance(session, brand=brand, name="Owned")
    popular = make_fragrance(session, brand=brand, name="Popular")
    best = make_fragrance(session, brand=brand, name="Best")
    woody = Accord(name="Woody", slug="woody")
    amber = Accord(name="Amber", slug="amber")
    session.add_all((woody, amber))
    session.flush()
    session.add_all(
        (
            FragranceAccord(fragrance_id=owned.id, accord_id=woody.id, weight=Decimal("1")),
            FragranceAccord(fragrance_id=popular.id, accord_id=woody.id, weight=Decimal("1")),
            FragranceAccord(fragrance_id=best.id, accord_id=woody.id, weight=Decimal("0.5")),
            FragranceAccord(fragrance_id=best.id, accord_id=amber.id, weight=Decimal("1")),
        )
    )
    popular.popularity_score = 100
    best.popularity_score = 1
    make_collection_item(session, user=user, fragrance=owned)
    session.flush()

    results = DiscoveryService(DiscoveryRepository(session)).discover(user.id, limit=1)

    assert [item.fragrance.id for item in results] == [best.id]


def test_filtered_discovery_can_return_a_candidate_beyond_unfiltered_page(session: Session) -> None:
    user = make_user(session, email="filtered-outside-page@example.test")
    brand = make_brand(session, name="Filtered Page House")
    target = None
    for index in range(30):
        candidate = make_fragrance(session, brand=brand, name=f"Candidate {index}")
        candidate.popularity_score = 100 - index
        candidate.olfactory_family = "Citrus" if index == 29 else "Woody"
        if index == 29:
            target = candidate
    session.flush()

    results = DiscoveryService(DiscoveryRepository(session)).discover(
        user.id, family="Citrus", limit=1, rank_with_ai=False
    )

    assert target is not None
    assert len(results) == 1
    assert results[0].fragrance.id == target.id


def test_discovery_loads_only_relationships_and_columns_used_for_scoring(
    session: Session,
) -> None:
    user = make_user(session, email="discover-loading@example.test")
    brand = make_brand(session, name="Discovery Loading House")
    candidate = make_fragrance(
        session,
        brand=brand,
        name="Lean Candidate",
        accords=("woody",),
        seasons=("fall",),
    )
    candidate.description = "Large source-backed description that discovery does not use."
    candidate.search_text = "discovery loading house lean candidate"
    session.flush()
    session.expire_all()

    result = DiscoveryRepository(session).candidates(user.id)

    state = inspect(result[0])
    assert result[0].id == candidate.id
    assert "brand" not in state.unloaded
    assert "note_links" not in state.unloaded
    assert "accord_links" not in state.unloaded
    assert "seasons" not in state.unloaded
    assert {
        "community",
        "description",
        "occasions",
        "perfumer_links",
        "search_text",
        "source_links",
    }.issubset(state.unloaded)


def test_layering_uses_owned_collection_and_is_deterministic(session: Session) -> None:
    user = make_user(session, email="layering@example.test")
    brand = make_brand(session, name="Layer House")
    first = make_fragrance(
        session,
        brand=brand,
        name="First",
        accords=("woody",),
        seasons=("fall",),
    )
    second = make_fragrance(
        session, brand=brand, name="Second", accords=("amber",), seasons=("fall",)
    )
    make_collection_item(session, user=user, fragrance=first)
    make_collection_item(session, user=user, fragrance=second)
    session.flush()

    results = LayeringService(LayeringRepository(session)).suggest(user.id, mode="safe")

    assert len(results) == 1
    assert {results[0].first.id, results[0].second.id} == {first.id, second.id}
    assert results[0].mode == "safe"
    assert results[0].season_overlap > 0


def test_layering_can_score_an_explicit_owned_pair_outside_top_results(session: Session) -> None:
    user = make_user(session, email="layering-pair@example.test")
    brand = make_brand(session, name="Pair House")
    fragrances = [
        make_fragrance(session, brand=brand, name=f"Scent {index}", seasons=("fall",))
        for index in range(3)
    ]
    for fragrance in fragrances:
        make_collection_item(session, user=user, fragrance=fragrance)
    session.flush()

    results = LayeringService(LayeringRepository(session)).suggest(
        user.id,
        mode="safe",
        limit=1,
        first_id=fragrances[1].id,
        second_id=fragrances[2].id,
    )

    assert len(results) == 1
    assert {results[0].first.id, results[0].second.id} == {
        fragrances[1].id,
        fragrances[2].id,
    }


def test_shared_search_cache_rechecks_private_ownership(session: Session) -> None:
    from scentiq_api.schemas import FragranceSummary
    from scentiq_api.services.ttl_cache import TtlLruCache

    cache = TtlLruCache[list[FragranceSummary]](max_entries=10, ttl_seconds=60)
    service = FragranceService(FragranceRepository(session))
    first = make_user(session, email="first@example.test", subject="first")
    second = make_user(session, email="second@example.test", subject="second")
    brand = make_brand(session, name="House")
    shared = make_fragrance(session, brand=brand, name="Rose")
    page = service.search(first.id, query="rose", cache=cache)
    assert service.search(second.id, query="rose", cache=cache) is page
    private = make_fragrance(session, brand=brand, name="Rose Oil", owner_user_id=first.id)
    assert {r.id for r in service.search(first.id, query="rose", cache=cache)} == {
        shared.id,
        private.id,
    }
    assert [r.id for r in service.search(second.id, query="rose", cache=cache)] == [shared.id]
    assert not service.search(second.id, query="rose", offset=1, cache=cache)
    assert not service.search(second.id, query="rose", family="different", cache=cache)
    assert not service.search(second.id, query="oil", cache=cache)
    assert len(cache) == 1


def test_catalog_member_lookup_checks_custom_rows_in_one_statement(session: Session) -> None:
    from scentiq_api.auth.provisioning import resolve_authenticated_user
    from scentiq_api.auth.tokens import VerifiedIdentity

    member = make_user(session, email="catalog@example.test", subject="catalog")
    identity = VerifiedIdentity(subject="catalog", email=member.email, display_name=None)
    assert resolve_authenticated_user(session, identity).has_custom_entries is None
    assert (
        resolve_authenticated_user(session, identity, include_catalog=True).has_custom_entries
        is False
    )
    brand = make_brand(session, name="Brand")
    make_fragrance(session, brand=brand, name="Private", owner_user_id=member.id)
    calls: list[str] = []

    def record(statement: str, **_: object) -> None:
        calls.append(statement)

    connection = session.connection()
    event.listen(connection, "before_cursor_execute", record, named=True)
    try:
        resolved = resolve_authenticated_user(session, identity, include_catalog=True)
        assert resolved.has_custom_entries is True
        assert len(calls) == 1
    finally:
        event.remove(connection, "before_cursor_execute", record)


def test_search_matches_fragments_in_any_order_and_prioritizes_names(session: Session) -> None:
    user = make_user(session, email="search@example.test")
    other = make_user(session, email="other-search@example.test")
    brand = make_brand(session, name="Maison Élan")
    exact = make_fragrance(session, brand=brand, name="Bleu de Nuit", concentration="Eau de Parfum")
    variant = make_fragrance(session, brand=brand, name="Bleu de Nuit Intense")
    variant.popularity_score = 100
    make_fragrance(session, brand=brand, name="Bleu de Jour")
    make_fragrance(session, brand=brand, name="Bleu Nuit Secret", owner_user_id=other.id)
    repo = FragranceRepository(session)
    assert repo.search(user.id, query="NUIt elan bl", limit=1) == [variant]
    assert repo.search(user.id, query="bleu de nuit", limit=1) == [exact]
    assert repo.search(user.id, query="nui-bl edp", offset=1) == [exact]
    assert repo.search(user.id, query="bleu missing") == []
    assert repo.search(user.id, query="%_") == []
