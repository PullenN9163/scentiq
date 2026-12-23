import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from domain_fixtures import make_brand, make_fragrance, make_user
from sqlalchemy.orm import Session

from scentiq_api.errors import ApiError
from scentiq_api.models import (
    Brand,
    CatalogImportRun,
    Fragrance,
    FragranceBottle,
    FragranceSource,
    UserCollectionItem,
)
from scentiq_api.services.bottles import (
    STORED_CATALOG,
    BottleDesign,
    BottleService,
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


def design(code: str, *fragrances: Fragrance, **changes: Any) -> BottleDesign:
    values = {
        "code": code,
        "name": "House: Scent",
        "spec": {"body": {"w": 60, "h": 90}, "stack": []},
        "width_mm": 60,
        "height_mm": 120,
        "depth_mm": 30,
        "confidence": "estimated",
        "source_urls": ["https://shop.example/scent"],
        "records": [item.name for item in fragrances],
    }
    return BottleDesign.model_validate(values | changes)


def test_flankers_share_a_bottle_and_a_second_load_changes_nothing(session: Session) -> None:
    brand = make_brand(session, name="House")
    first, second, other = (listed(session, brand=brand, name=name) for name in "ABC")
    service = BottleService(session)
    before = first.updated_at

    assert service.load([design("scent-1a2b", first, second)]) == {
        "bottles": 1,
        "added": 1,
        "removed": 0,
        "linked": 2,
        "unknown_records": 0,
    }
    for item in (first, second, other):
        session.refresh(item)
    assert (first.bottle_code, second.bottle_code, other.bottle_code) == (
        "scent-1a2b",
        "scent-1a2b",
        None,
    )
    # Recommendation caches key on this.
    assert first.updated_at == before
    assert to_fragrance_summary(first).bottle_code == "scent-1a2b"
    assert service.load([design("scent-1a2b", first, second)])["added"] == 0


def test_a_changed_design_moves_its_fragrances_and_drops_the_old_one(session: Session) -> None:
    brand = make_brand(session, name="House")
    first, second = (listed(session, brand=brand, name=name) for name in "AB")
    service = BottleService(session)
    service.load([design("scent-1a2b", first, second)])

    result = service.load([design("scent-3c4d", first)])

    session.refresh(first)
    session.refresh(second)
    assert (first.bottle_code, second.bottle_code) == ("scent-3c4d", None)
    assert result["removed"] == 1
    session.expire_all()
    assert session.get(FragranceBottle, "scent-1a2b") is None


def test_a_members_own_entry_is_never_linked(session: Session) -> None:
    owner = make_user(session, email="owner@bottles.test")
    private = listed(
        session,
        brand=make_brand(session, name="Private", owner_user_id=owner.id),
        name="Mine",
        owner_user_id=owner.id,
    )
    result = BottleService(session).load([design("scent-1a2b", private)])
    session.refresh(private)
    assert private.bottle_code is None
    assert result["linked"] == 0


def test_one_fragrance_cannot_have_two_bottles(session: Session) -> None:
    item = listed(session, brand=make_brand(session, name="House"), name="A")
    with pytest.raises(ValueError, match="two bottles"):
        BottleService(session).load([design("scent-1a2b", item), design("other-1a2b", item)])


def test_owned_without_bottle_lists_shared_owned_fragrances_once(session: Session) -> None:
    brand = make_brand(session, name="House")
    covered, missing, unowned = (listed(session, brand=brand, name=n) for n in "ABC")
    for email in ("one@bottles.test", "two@bottles.test"):
        user = make_user(session, email=email)
        for item in (covered, missing):
            session.add(
                UserCollectionItem(
                    user_id=user.id, fragrance_id=item.id, status="owned", ownership_type="bottle"
                )
            )
    session.flush()
    service = BottleService(session)
    service.load([design("scent-1a2b", covered)])
    assert service.owned_without_bottle() == [missing.id]
    assert unowned.bottle_code is None


def test_pictures_are_read_by_code_and_missing_ones_are_not_found(tmp_path: Path) -> None:
    storage = LocalImageStorage(tmp_path)
    storage.write(picture_path("scent-1a2b", "480"), b"picture")
    assert read_picture(storage, "scent-1a2b", "480") == b"picture"
    with pytest.raises(ApiError) as error:
        read_picture(storage, "scent-1a2b", "ink")
    assert error.value.status_code == 404


def test_the_stored_catalog_is_loaded_and_nothing_changes_without_one(
    session: Session, tmp_path: Path
) -> None:
    item = listed(session, brand=make_brand(session, name="House"), name="A")
    storage = LocalImageStorage(tmp_path)
    assert load_stored(session, storage) is None

    catalog = [design("scent-1a2b", item).model_dump()]
    storage.write(STORED_CATALOG, json.dumps(catalog).encode())
    summary = load_stored(session, storage)
    assert summary is not None and summary["linked"] == 1
    session.refresh(item)
    assert item.bottle_code == "scent-1a2b"


@pytest.mark.parametrize("damaged", [b"[]", b'[{"code": "scent-1a2b"', b"[{}]"])
def test_a_damaged_catalog_leaves_the_bottles_alone(
    session: Session, tmp_path: Path, damaged: bytes
) -> None:
    item = listed(session, brand=make_brand(session, name="House"), name="A")
    BottleService(session).load([design("scent-1a2b", item)])
    storage = LocalImageStorage(tmp_path)
    storage.write(STORED_CATALOG, damaged)
    with pytest.raises(ValueError):
        load_stored(session, storage)
    session.refresh(item)
    assert item.bottle_code == "scent-1a2b"
