import type { FragranceDetail, Season } from "@/types/api";

type Community = NonNullable<FragranceDetail["community"]>;

/** Fewer votes than this say more about the voters than the fragrance. */
const ENOUGH = 5;

const LONGEVITY = ["Very brief", "Brief", "Lasts a few hours", "Long lasting", "Lasts all day"];
const SILLAGE = ["Stays on the skin", "Within arm's reach", "Leaves a trail", "Fills the room"];
const VALUE = ["Very overpriced", "Overpriced", "Fairly priced", "Good value", "Great value"];
const LEANS = ["Feminine", "Mostly feminine", "Unisex", "Mostly masculine", "Masculine"];

export type Scale = { key: string; label: string; word: string; /** 0 to 1 along the scale. */ at: number; steps: number; low: string; high: string; votes: number };

function scale(key: string, label: string, words: string[], ends: [string, string], average: number | null, votes: number | null): Scale | null {
  if (average === null || average === undefined || (votes ?? 0) < ENOUGH) return null;
  const last = words.length - 1;
  const at = Math.min(1, Math.max(0, (average - 1) / last));
  return { key, label, word: words[Math.round(at * last)], at, steps: words.length, low: ends[0], high: ends[1], votes: votes ?? 0 };
}

/** Where its wearers put it on each scale they voted on. */
export function performanceScales(community: Community | null): Scale[] {
  if (!community) return [];
  const leans = [community.perceived_female, community.perceived_female_leaning, community.perceived_unisex, community.perceived_male_leaning, community.perceived_male].map((votes) => votes ?? 0);
  const voters = leans.reduce((sum, votes) => sum + votes, 0);
  return [
    scale("longevity", "Longevity", LONGEVITY, ["Brief", "All day"], community.longevity_average, community.longevity_votes),
    scale("sillage", "Trail", SILLAGE, ["Close", "Far"], community.sillage_average, community.sillage_votes),
    scale("value", "Value", VALUE, ["Overpriced", "Great value"], community.price_value_average, community.price_value_votes),
    scale("leans", "Leans", LEANS, ["Feminine", "Masculine"], voters ? leans.reduce((sum, votes, index) => sum + votes * (index + 1), 0) / voters : null, voters),
  ].filter((entry) => entry !== null);
}

const SEASONS: Season[] = ["spring", "summer", "fall", "winter"];
const title = (word: string) => word[0].toUpperCase() + word.slice(1);

export type SeasonBar = { season: Season; label: string; /** Beside its strongest season, 0 to 1. */ share: number; /** Within a tenth of the strongest. */ strong: boolean };

/** All four seasons in calendar order, each measured against the strongest. */
export function seasonBars(seasons: FragranceDetail["seasons"]): SeasonBar[] {
  const weights = SEASONS.map((season) => seasons.find((entry) => entry.season === season)?.weight ?? 0);
  const peak = Math.max(...weights);
  if (peak <= 0) return [];
  return SEASONS.map((season, index) => ({ season, label: title(season), share: weights[index] / peak, strong: weights[index] >= peak * 0.9 }));
}

/** "Best in fall and winter" */
export function seasonLine(bars: readonly SeasonBar[]): string {
  const strong = bars.filter((bar) => bar.strong);
  if (strong.length === 4) return "Good all year";
  return `Best in ${new Intl.ListFormat("en-GB").format(strong.map((bar) => bar.season))}`;
}

/** The share of votes for daytime, 0 to 1, or null when too few people voted. */
export function dayShare(community: Community | null): number | null {
  const day = community?.day_votes ?? 0;
  const total = day + (community?.night_votes ?? 0);
  return total >= ENOUGH ? day / total : null;
}
