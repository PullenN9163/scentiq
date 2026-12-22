import type { DemoFragrance, Season } from "./demo-shelf";

export type DemoOccasion = "work" | "casual" | "dinner" | "date" | "formal";
export type DemoContext = { celsius: number; occasion: DemoOccasion; daypart: "day" | "night" };
export type DemoPick = { fragrance: DemoFragrance; score: number; sprays: number; reasons: string[] };

/** The demo has no calendar date, so the season follows the temperature. */
export function seasonFor(celsius: number): Season {
  if (celsius < 7) return "winter";
  if (celsius < 15) return "fall";
  if (celsius < 24) return "spring";
  return "summer";
}

export function toFahrenheit(celsius: number): number {
  return Math.round((celsius * 9) / 5 + 32);
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * A browser port of the wear-v2 rules in apps/api services/wear_scoring.py,
 * without member preferences, indoor or outdoor settings, or past rejections.
 * Keep the weights in step with that file.
 */
export function scoreFragrance(fragrance: DemoFragrance, context: DemoContext): DemoPick {
  const { celsius, occasion, daypart } = context;
  const { sample, projection, longevity, votes } = fragrance;
  const season = seasonFor(celsius);
  const strong = projection === "strong";
  const hot = celsius >= 28;
  const conservative = occasion === "work" || occasion === "formal";
  const heavyInHeat = hot && (strong || longevity >= 8);

  const history = sample.occasions[occasion];
  const occasionScore = history === undefined ? 12.5 : 12.5 + 2.5 * (history - 3);
  const weather = heavyInHeat ? 6 : 15;
  const seasonScore = 15 * fragrance.seasons[season];
  const setting = strong && conservative ? 3 : 9;
  const share = (daypart === "day" ? votes.day : votes.night) / (votes.day + votes.night);
  const preference = clamp(5 + sample.rating - 3, 0, 10);
  const days = sample.daysSinceWear;
  const rotation = days >= 7 ? 10 : days >= 3 ? 8 : days >= 1 ? 5 : 2;
  let penalties = days < 1 ? -8 : days < 3 ? -4 : 0;
  penalties -= Math.min(6, sample.wearsLast30Days);
  if (strong && conservative) penalties -= 4;
  if (heavyInHeat) penalties -= 4;

  const score = clamp(occasionScore + weather + seasonScore + setting + 10 * share + preference + rotation + penalties, 0, 100);
  const base = { intimate: 5, moderate: 4, strong: 3 }[projection];
  const sprays = clamp(base - Number(hot) - Number(conservative), 1, 8);

  const reasons: [number, string][] = [];
  const fit = fragrance.seasons[season];
  if (fit >= 0.75) reasons.push([fit, fit === 1 ? `Wearers vote it highest in ${season}.` : `Wearers rate it strongly for ${season}.`]);
  if (share >= 0.6) reasons.push([share, `${Math.round(share * 100)}% of day or night votes say ${daypart === "day" ? "daytime" : "evening"}.`]);
  if (history !== undefined && history >= 4) reasons.push([history / 5, OCCASION_REASON[occasion]]);
  if (conservative && !strong) reasons.push([0.7, "It stays close enough for a shared room."]);
  if (days >= 7) reasons.push([0.6, `Not worn in ${days} days.`]);
  if (heavyInHeat) reasons.push([1, "Strong in this heat, so go light."]);

  return {
    fragrance,
    score: Math.round(score),
    sprays,
    reasons: reasons.sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, text]) => text),
  };
}

const OCCASION_REASON: Record<DemoOccasion, string> = {
  work: "It has done well at the office before.",
  casual: "A favorite for days off.",
  dinner: "It has suited dinner before.",
  date: "Rated highly on past dates.",
  formal: "It holds its own at formal events.",
};

/** The whole shelf, best pick first. Ties keep shelf order. */
export function rankShelf(shelf: readonly DemoFragrance[], context: DemoContext): DemoPick[] {
  return shelf.map((fragrance) => scoreFragrance(fragrance, context)).sort((a, b) => b.score - a.score);
}

export type BlendReading = { shared: string[]; adds: string[]; summary: string };

const allNotes = (fragrance: DemoFragrance) => [...fragrance.notes.top, ...fragrance.notes.middle, ...fragrance.notes.base];

/** What two bottles have in common and what the second one brings. */
export function readBlend(anchor: DemoFragrance, accent: DemoFragrance): BlendReading {
  const anchorNotes = new Set(allNotes(anchor).map(lower));
  const notes = [...new Set(allNotes(accent).map(lower))].filter((note) => anchorNotes.has(note)).slice(0, 2);
  const accords = accent.accords.filter((accord) => anchor.accords.includes(accord)).slice(0, 2);
  const adds = accent.accords.filter((accord) => !anchor.accords.includes(accord)).slice(0, 3);
  const summary = notes.length > 0
    ? `They meet at ${list(notes)}.`
    : accords.length > 0
      ? `No notes in common, but both lean ${list(accords)}.`
      : "They share no recorded notes, so treat this one as an experiment.";
  return { shared: [...new Set([...notes, ...accords])], adds, summary };
}

const lower = (text: string) => text.toLowerCase();

export function list(words: readonly string[]): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
