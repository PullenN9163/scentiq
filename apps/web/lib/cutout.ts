export type Cutout = {
  src: string;
  srcSet: string;
  /** How far down the picture the bottle stands, 0 to 1. */
  foot: number;
};

/** Where most bottles stand. A wide one floats in the middle of its picture, and says so itself. */
const USUAL_FOOT = 0.968;
/** A fragrance listed twice, whose picture is under its other entry on the catalog site. */
const SHARED_CODE = /^catalog-(\d+)$/;
const CATALOG_PHOTO = /^https:\/\/fimgs\.net\/mdimg\/perfume\/375x500\.(\d+)\.jpg$/;

/**
 * The bottle on its own, with no background, in a 3:4 frame. The catalog site keeps one beside each
 * of its photos; for some other fragrances ScentIQ cut one out itself. Null when there is neither.
 */
export function cutoutOf({ imageUrl, cutoutCode, cutoutFoot }: { imageUrl: string | null; cutoutCode?: string | null; cutoutFoot?: number | null }): Cutout | null {
  const shared = cutoutCode?.match(SHARED_CODE)?.[1];
  if (cutoutCode && !shared) {
    const base = `/api/cutouts/${cutoutCode}`;
    return { src: `${base}/375`, srcSet: `${base}/375 375w, ${base}/750 750w`, foot: USUAL_FOOT };
  }
  const record = shared ?? imageUrl?.match(CATALOG_PHOTO)?.[1];
  if (!record) return null;
  const base = `https://fimgs.net/mdimg/perfume-thumbs/dark-375x500.${record}`;
  return { src: `${base}.avif`, srcSet: `${base}.avif 375w, ${base}.2x.avif 750w`, foot: cutoutFoot ?? USUAL_FOOT };
}
