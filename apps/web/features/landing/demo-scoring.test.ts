import { describe, expect, it } from "vitest";

import { list, rankShelf, readBlend, scoreFragrance, seasonFor, toFahrenheit } from "./demo-scoring";
import { DEMO_SHELF, demoFragrance } from "./demo-shelf";
import { scentinelAnswers } from "./scentinel-demo";

describe("rankShelf", () => {
  it("reaches for something light on a hot day off", () => {
    const [best] = rankShelf(DEMO_SHELF, { celsius: 33, occasion: "casual", daypart: "day" });
    expect(best.fragrance.seasons.summer).toBeGreaterThanOrEqual(0.75);
    expect(best.fragrance.projection).not.toBe("strong");
  });

  it("reaches for something warm on a cold evening", () => {
    const [best] = rankShelf(DEMO_SHELF, { celsius: 0, occasion: "dinner", daypart: "night" });
    expect(best.fragrance.seasons.winter).toBeGreaterThanOrEqual(0.75);
    expect(best.fragrance.votes.night).toBeGreaterThan(best.fragrance.votes.day);
  });

  it("keeps loud fragrances out of the office", () => {
    const [best] = rankShelf(DEMO_SHELF, { celsius: 18, occasion: "work", daypart: "day" });
    expect(best.fragrance.projection).not.toBe("strong");
    expect(best.reasons.length).toBeGreaterThan(0);
  });

  it("keeps every score between 0 and 100 and every pick between 1 and 8 sprays", () => {
    for (const occasion of ["work", "casual", "dinner", "date", "formal"] as const) {
      for (const celsius of [-7, 5, 20, 36]) {
        for (const pick of rankShelf(DEMO_SHELF, { celsius, occasion, daypart: "day" })) {
          expect(pick.score).toBeGreaterThanOrEqual(0);
          expect(pick.score).toBeLessThanOrEqual(100);
          expect(pick.sprays).toBeGreaterThanOrEqual(1);
          expect(pick.sprays).toBeLessThanOrEqual(8);
        }
      }
    }
  });
});

it("warns about strong fragrances in the heat and takes a spray off", () => {
  const strong = DEMO_SHELF.find((fragrance) => fragrance.projection === "strong")!;
  const hot = scoreFragrance(strong, { celsius: 34, occasion: "casual", daypart: "day" });
  const cool = scoreFragrance(strong, { celsius: 10, occasion: "casual", daypart: "day" });
  expect(hot.reasons).toContain("Strong in this heat, so go light.");
  expect(hot.sprays).toBe(cool.sprays - 1);
});

it("reads the season and the temperature", () => {
  expect([0, 10, 20, 30].map(seasonFor)).toEqual(["winter", "fall", "spring", "summer"]);
  expect(toFahrenheit(5)).toBe(41);
});

it("describes a blend only from recorded notes and accords", () => {
  const anchor = demoFragrance("tobacco-vanille");
  const accent = demoFragrance("terre-dhermes");
  const reading = readBlend(anchor, accent);
  expect(reading.adds.every((accord) => accent.accords.includes(accord) && !anchor.accords.includes(accord))).toBe(true);
  expect(readBlend({ ...anchor, accords: [], notes: { top: [], middle: [], base: [] } }, accent).summary).toMatch(/no recorded notes/);
  expect(list(["a", "b", "c"])).toBe("a, b and c");
});

it("answers the Scentinel examples from the same shelf, without inventing prices", () => {
  const [tonight, neglected, , buy] = scentinelAnswers(DEMO_SHELF);
  const [best] = rankShelf(DEMO_SHELF, { celsius: 5, occasion: "dinner", daypart: "night" });
  const longest = Math.max(...DEMO_SHELF.map((fragrance) => fragrance.sample.daysSinceWear));
  expect(tonight.text).toContain(best.fragrance.name);
  expect(neglected.text).toContain(`${longest} days`);
  expect(buy.text).toContain("I can't see live prices");
  expect(buy.text).not.toMatch(/\$\d/);
});
