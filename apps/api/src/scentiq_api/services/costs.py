"""What a member's bottles cost, and what is left in them."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from decimal import Decimal

from scentiq_api.models import UserCollectionItem
from scentiq_api.schemas.insights import CostAnalysis, CostEntry, CostSlice, CostTotal

UNRECORDED = "Not recorded"


def money(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01")), "f")


def _total(amounts: Iterable[Decimal | None]) -> CostTotal:
    known = [amount for amount in amounts if amount is not None]
    return CostTotal(total=money(sum(known, Decimal(0))), bottles=len(known))


def _leading_accord(item: UserCollectionItem) -> str:
    links = sorted(
        item.fragrance.accord_links,
        key=lambda link: (-float(link.weight), link.accord.name.casefold()),
    )
    return links[0].accord.name if links else UNRECORDED


def _slices(
    costed: Sequence[tuple[UserCollectionItem, Decimal]],
    label: Callable[[UserCollectionItem], str],
) -> list[CostSlice]:
    totals: dict[str, tuple[Decimal, int]] = {}
    for item, cost in costed:
        amount, bottles = totals.get(label(item), (Decimal(0), 0))
        totals[label(item)] = (amount + cost, bottles + 1)
    return [
        CostSlice(label=name, total=money(amount), bottles=bottles)
        for name, (amount, bottles) in sorted(
            totals.items(), key=lambda entry: (-entry[1][0], entry[0])
        )
    ]


def analyze_costs(owned: Sequence[UserCollectionItem]) -> CostAnalysis:
    """Costs of the owned bottles, in US dollars, from the prices the member entered.

    A bottle without a price is listed without a cost and left out of the totals.
    """
    entries: list[CostEntry] = []
    costed: list[tuple[UserCollectionItem, Decimal]] = []
    left: list[Decimal] = []
    for item in owned:
        size, cost = item.bottle_size_ml or None, item.purchase_price
        remaining = None
        if cost is not None:
            costed.append((item, cost))
            # A gift cost nothing, which says nothing about what is left in it.
            if cost > 0 and size and item.remaining_ml is not None:
                remaining = cost * min(item.remaining_ml / size, Decimal(1))
                left.append(remaining)
        entries.append(
            CostEntry(
                collection_item_id=item.id,
                fragrance_id=item.fragrance_id,
                fragrance_name=item.fragrance.name,
                brand_name=item.fragrance.brand.name,
                size_ml=float(size) if size else None,
                cost=money(cost) if cost is not None else None,
                per_ml=money(cost / size) if cost and size else None,
                value_left=money(remaining) if remaining is not None else None,
            )
        )
    # A gift has a cost of nothing, which would only drag an average away from real prices.
    bought = [(item, cost) for item, cost in costed if cost > 0]
    sized = [(item.bottle_size_ml, cost) for item, cost in bought if item.bottle_size_ml]
    volume = sum((size for size, _ in sized), Decimal(0))
    return CostAnalysis(
        bottles=len(owned),
        paid=_total(cost for _, cost in costed),
        left=_total(left),
        average_per_bottle=(
            money(sum((cost for _, cost in bought), Decimal(0)) / len(bought)) if bought else None
        ),
        average_per_ml=(
            money(sum((cost for _, cost in sized), Decimal(0)) / volume) if volume else None
        ),
        by_house=_slices(bought, lambda item: item.fragrance.brand.name),
        by_accord=_slices(bought, _leading_accord),
        entries=sorted(
            entries,
            key=lambda entry: (
                entry.cost is None,
                -Decimal(entry.cost or 0),
                entry.fragrance_name,
            ),
        ),
    )
