// Plain module on purpose: server components call plateFragrance, which they cannot do
// if it is exported from a "use client" file such as plate.tsx.

export type PlateFragrance = {
  id: string;
  name: string;
  brand: string;
  imageUrl: string | null;
  /** Set when ScentIQ cut its bottle out itself. */
  cutoutCode?: string | null;
  /** How far down its cut-out the bottle stands, when that is not the usual place. */
  cutoutFoot?: number | null;
};

/** Shape a catalog fragrance for a plate. */
export function plateFragrance(fragrance: {
  id: string;
  name: string;
  brand: { name: string };
  image_url?: string | null;
  cutout_code?: string | null;
  cutout_foot?: number | null;
}): PlateFragrance {
  return { id: fragrance.id, name: fragrance.name, brand: fragrance.brand.name, imageUrl: fragrance.image_url ?? null, cutoutCode: fragrance.cutout_code ?? null, cutoutFoot: fragrance.cutout_foot ?? null };
}
