"""Body-zone placement for a blend.

Placement guidance follows published layering advice: spray the heavier, longer-lasting
scent first on warm, broad areas; put lighter scents on different pulse points so they
layer rather than stack; do not rub; keep to two or three scents. Starting points only.
"""

from __future__ import annotations

from typing import get_args

from scentiq_api.schemas.layering import SprayZone, SprayZoneApplication

ZONES: tuple[str, ...] = get_args(SprayZone)
# Zones ordered by suitability for a heavy/base-led scent, then lighter ones.
BASE_ZONES: tuple[SprayZone, ...] = ("chest", "back_of_neck", "inner_elbows")
LIGHT_ZONES: tuple[SprayZone, ...] = ("neck", "wrists", "behind_ears", "behind_knees")


def assign_zones(sprays: list[int], heaviness: list[float]) -> list[list[SprayZoneApplication]]:
    """Give each scent its own zones. The heaviest takes the broad base zones first."""
    order = sorted(range(len(sprays)), key=lambda index: (-heaviness[index], index))
    result: list[list[SprayZoneApplication]] = [[] for _ in sprays]
    base_pool = list(BASE_ZONES)
    light_pool = list(LIGHT_ZONES)
    for rank, index in enumerate(order):
        pool = base_pool if rank == 0 else light_pool
        remaining = sprays[index]
        # Prefer one spray per zone; stack two only when out of distinct zones.
        zones: list[SprayZone] = []
        while remaining > 0:
            if pool:
                zones.append(pool.pop(0))
            elif light_pool:
                zones.append(light_pool.pop(0))
            elif base_pool:
                zones.append(base_pool.pop(0))
            else:
                zones.append(zones[-1] if zones else "chest")
            remaining -= 1
        counts: dict[SprayZone, int] = {}
        for zone in zones:
            counts[zone] = counts.get(zone, 0) + 1
        result[index] = [
            SprayZoneApplication(zone=zone, sprays=min(3, count)) for zone, count in counts.items()
        ]
    return result
