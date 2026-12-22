import { accordFor, type AccordKey } from "@/lib/accord";
import type { Occasion } from "@/types/api";

import { DEMO_SHELF } from "./demo-shelf-data";

export type Season = "winter" | "spring" | "summer" | "fall";

/**
 * One bottle on the public page. Names, notes, accords, ratings and votes come
 * from the shared catalog; `sample` is an invented member history.
 */
export type DemoFragrance = {
  slug: string;
  name: string;
  house: string;
  year: number | null;
  accords: string[];
  notes: { top: string[]; middle: string[]; base: string[] };
  communityRating: number;
  projection: "intimate" | "moderate" | "strong";
  longevity: number;
  seasons: Record<Season, number>;
  votes: { day: number; night: number };
  sample: {
    rating: number;
    daysSinceWear: number;
    wearsLast30Days: number;
    occasions: Partial<Record<Occasion, number>>;
  };
};

export { DEMO_SHELF };

export function demoFragrance(slug: string): DemoFragrance {
  const found = DEMO_SHELF.find((fragrance) => fragrance.slug === slug);
  if (!found) throw new Error(`No demo fragrance called ${slug}`);
  return found;
}

export function demoAccord(fragrance: DemoFragrance): AccordKey {
  return accordFor({ top_accords: fragrance.accords });
}

/** Rendered bottle photography in public/landing. See scripts/renders. */
export function setImage(slug: string, width: 600 | 1200 = 1200): string {
  return `/landing/set-${slug}-${width}.webp`;
}

export function setImageSet(slug: string): string {
  return `${setImage(slug, 600)} 600w, ${setImage(slug, 1200)} 1200w`;
}

export function packImage(slug: string): string {
  return `/landing/pack-${slug}.webp`;
}

/** Liquid colors, matching the renders. Used where two bottles are poured together. */
const LIQUIDS: Record<string, string> = {
  "terre-dhermes": "#eea62f",
  "acqua-di-gio-profondo": "#3f8fc4",
  "tobacco-vanille": "#b8691a",
  "by-the-fireplace": "#cf8c2f",
  "baccarat-rouge-540": "#e2603c",
  philosykos: "#a9c96f",
  chloe: "#f3b7a0",
  "another-13": "#f3e3bd",
  "grand-soir": "#e5a31f",
  blanche: "#cfe4e4",
  spicebomb: "#c4551f",
  aventus: "#f0cf72",
};

export function liquidColor(slug: string): string {
  return LIQUIDS[slug] ?? "#e5a31f";
}
