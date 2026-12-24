from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

import pytest
from domain_fixtures import make_brand, make_fragrance, make_user
from sqlalchemy.orm import Session

from scentiq_api.errors import ApiError
from scentiq_api.models import (
    Brand,
    CatalogImportRun,
    Fragrance,
    FragranceSource,
    UserCollectionItem,
)
from scentiq_api.services.cutouts import (
    CATALOG_PHOTO,
    STORED_CATALOG,
    CutoutCatalog,
    CutoutService,
    load_stored,
    picture_path,
    read_picture,
)
from scentiq_api.services.fragrances import to_fragrance_summary
from scentiq_api.storage.images import LocalImageStorage


def listed(
    session: Session, *, brand: Brand, name: str, owner_user_id: UUID | None = None
) -> Fragrance:
    """A fragrance whose catalog record carries its own name."""
    item = make_fragrance(session, brand=brand, name=name, owner_user_id=owner_user_id)
    item.image_url = CATALOG_PHOTO.format(name)
    run = CatalogImportRun(started_at=datetime.now(UTC), status="succeeded", inputs={}, counts={})
    session.add(run)
    session.flush()
    session.add(
        FragranceSource(
            fragrance_id=item.id,
            source="fragrantica",
            source_record_id=name,
            field_origins={},
            import_run_id=run.id,
        )
    )
    session.flush()
    return item


def catalog(feet: dict[str, float] | None = None, **stored: str) -> CutoutCatalog:
    """Where bottles stand by record, and stored pictures as record=code."""
    return CutoutCatalog.model_validate(
        {
            "feet": feet or {},
            "stored": [
                {
                    "code": code,
                    "source": "fragrantica",
                    "record": record,
                    "page_url": "https://shop.example/scent",
                    "image_url": "https://shop.example/scent.jpg",
                }
                for record, code in stored.items()
            ],
        }
    )


def test_feet_and_stored_pictures_reach_the_summary_and_a_second_load_changes_nothing(
    session: Session,
) -> None:
    brand = make_brand(session, name="House")
    wide, found, usual = (listed(session, brand=brand, name=name) for name in "ABC")
    service = CutoutService(session)
    before = wide.updated_at

    wanted = catalog({"A": 0.892}, B="scent-1a2b")
    assert service.load(wanted) == {"changed": 2, "feet": 1, "shared": 0, "stored": 1}
    for item in (wide, found, usual):
        session.refresh(item)
    assert (wide.cutout_code, wide.cutout_foot) == (None, 0.892)
    assert (found.cutout_code, found.cutout_foot) == ("scent-1a2b", None)
    assert (usual.cutout_code, usual.cutout_foot) == (None, None)
    # Recommendation caches key on this.
    assert wide.updated_at == before
    assert to_fragrance_summary(wide).cutout_foot == 0.892
    assert to_fragrance_summary(found).cutout_code == "scent-1a2b"
    assert service.load(wanted)["changed"] == 0


def test_a_fragrance_listed_twice_uses_its_other_entrys_picture(session: Session) -> None:
    brand = make_brand(session, name="House")
    usual, wide = (listed(session, brand=brand, name=name) for name in "AB")
    usual.image_url = wide.image_url = None
    session.flush()
    service = CutoutService(session)
    result = service.load(
        CutoutCatalog.model_validate(
            {
                "feet": {"77": 0.88},
                "shared": [
                    {"source": "fragrantica", "record": "A", "like": "76"},
                    {"source": "fragrantica", "record": "B", "like": "77"},
                ],
            }
        )
    )
    assert result == {"changed": 2, "feet": 1, "shared": 2, "stored": 0}
    session.refresh(usual)
    session.refresh(wide)
    assert (usual.cutout_code, usual.cutout_foot) == ("catalog-76", None)
    assert (wide.cutout_code, wide.cutout_foot) == ("catalog-77", 0.88)


def test_a_stored_picture_cannot_pass_for_the_catalog_sites() -> None:
    with pytest.raises(ValueError, match="catalog site"):
        catalog(A="catalog-77")


def test_what_a_new_catalog_leaves_out_is_taken_off(session: Session) -> None:
    brand = make_brand(session, name="House")
    first, second = (listed(session, brand=brand, name=name) for name in "AB")
    service = CutoutService(session)
    service.load(catalog({"A": 0.8}, B="scent-1a2b"))

    service.load(catalog(A="scent-3c4d"))

    session.refresh(first)
    session.refresh(second)
    assert (first.cutout_code, first.cutout_foot) == ("scent-3c4d", None)
    assert (second.cutout_code, second.cutout_foot) == (None, None)


def test_a_foot_counts_only_for_the_record_that_is_pictured(session: Session) -> None:
    item = listed(session, brand=make_brand(session, name="House"), name="A")
    item.image_url = CATALOG_PHOTO.format("another")
    session.flush()
    assert CutoutService(session).load(catalog({"A": 0.8}))["feet"] == 0


def test_a_members_own_entry_is_never_given_a_picture(session: Session) -> None:
    owner = make_user(session, email="owner@cutouts.test")
    private = listed(
        session,
        brand=make_brand(session, name="Private", owner_user_id=owner.id),
        name="Mine",
        owner_user_id=owner.id,
    )
    result = CutoutService(session).load(catalog({"Mine": 0.8}, Mine="scent-1a2b"))
    session.refresh(private)
    assert private.cutout_code is None
    assert result == {"changed": 0, "feet": 0, "shared": 0, "stored": 0}


def test_one_fragrance_cannot_have_two_stored_pictures(session: Session) -> None:
    both = catalog(A="scent-1a2b")
    both.stored += catalog(A="other-1a2b").stored
    with pytest.raises(ValueError, match="two cut-outs"):
        CutoutService(session).load(both)


def test_owned_without_picture_lists_shared_fragrances_once(session: Session) -> None:
    brand = make_brand(session, name="House")
    pictured, stored, missing, unowned = (listed(session, brand=brand, name=n) for n in "ABCD")
    stored.image_url = missing.image_url = unowned.image_url = None
    for email, status in (("one@cutouts.test", "owned"), ("two@cutouts.test", "wishlist")):
        user = make_user(session, email=email)
        for item in (pictured, stored, missing):
            session.add(
                UserCollectionItem(
                    user_id=user.id, fragrance_id=item.id, status=status, ownership_type="bottle"
                )
            )
    session.flush()
    service = CutoutService(session)
    service.load(catalog(B="scent-1a2b"))
    assert service.owned_without_picture() == [missing.id]


def test_pictures_are_read_by_code_and_missing_ones_are_not_found(tmp_path: Path) -> None:
    storage = LocalImageStorage(tmp_path)
    storage.write(picture_path("scent-1a2b", "750"), b"picture")
    assert read_picture(storage, "scent-1a2b", "750") == b"picture"
    with pytest.raises(ApiError) as error:
        read_picture(storage, "scent-1a2b", "375")
    assert error.value.status_code == 404


def test_the_stored_catalog_is_loaded_and_nothing_changes_without_one(
    session: Session, tmp_path: Path
) -> None:
    item = listed(session, brand=make_brand(session, name="House"), name="A")
    storage = LocalImageStorage(tmp_path)
    assert load_stored(session, storage) is None

    storage.write(STORED_CATALOG, catalog({"A": 0.8}).model_dump_json().encode())
    summary = load_stored(session, storage)
    assert summary is not None and summary["feet"] == 1
    session.refresh(item)
    assert item.cutout_foot == 0.8


@pytest.mark.parametrize("damaged", [b"{}", b'{"feet": {"A": 0.8', b'{"feet": {"A": 7}}', b"[]"])
def test_a_damaged_catalog_leaves_the_pictures_alone(
    session: Session, tmp_path: Path, damaged: bytes
) -> None:
    item = listed(session, brand=make_brand(session, name="House"), name="A")
    CutoutService(session).load(catalog({"A": 0.8}))
    storage = LocalImageStorage(tmp_path)
    storage.write(STORED_CATALOG, damaged)
    with pytest.raises(ValueError):
        load_stored(session, storage)
    session.refresh(item)
    assert item.cutout_foot == 0.8
