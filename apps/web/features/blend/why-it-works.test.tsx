import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { fragranceSummary } from "@/test/catalog-fixtures";
import type { BlendAnalysis, LayeringStackSuggestion } from "@/types/layering";

import { WhyItWorks } from "./why-it-works";

const cedar = fragranceSummary({ id: "00000000-0000-4000-8000-000000000001", name: "Cedar Drift" });
const silver = fragranceSummary({ id: "00000000-0000-4000-8000-000000000002", name: "Silver Mist" });
const pair = { first_name: "Cedar Drift", second_name: "Silver Mist" };
const analysis: BlendAnalysis = {
  formulas: 127748,
  character: [],
  shares: [
    { fragrance_id: cedar.id, name: "Cedar Drift", percent: 34, brings: ["oud", "woods"], only_here: ["oud"] },
    { fragrance_id: silver.id, name: "Silver Mist", percent: 66, brings: ["sea salt"], only_here: [] },
  ],
  timeline: [{ phase: "opening", traits: [{ label: "citrus", percent: 31 }] }, { phase: "heart", traits: [] }, { phase: "drydown", traits: [{ label: "woods", percent: 40 }] }],
  connections: [{ kind: "shared", first: "herbs", second: "herbs", ...pair, ratio: null }, { kind: "paired", first: "bright spice", second: "herbs", ...pair, ratio: 1.3 }],
  clashes: [{ kind: "clash", first: "oud", second: "water notes", ...pair, ratio: 3.4 }],
  goal_effect: { goal: "fresher", before_percent: 13, after_percent: 84, changes: ["Silver Mist replaces Amber Hour, with 3 sprays."] },
  measures: [{ key: "harmony", label: "Fits together", percent: 62, detail: "Ranked against random pairs." }],
  sources: [{ title: "A layering guide", url: "https://example.com/guide", kind: "editorial" }],
  confidence: { label: "Medium", percent: 70, missing: ["Silver Mist has no recorded longevity."], own_ratings: 2 },
};

function suggestion(over: Partial<LayeringStackSuggestion> = {}): LayeringStackSuggestion {
  return {
    items: [cedar, silver].map((fragrance, index) => ({ fragrance, role: "anchor", application_order: index + 1, suggested_sprays: 1, zones: [] })),
    score: 0.7, verdict: "Promising blend", warnings: ["Oud and water notes are rarer together than chance.", "Several strong scents may compete, so start with fewer sprays."],
    explanation: { why_they_fit: ["A layering guide recommends Cedar Drift with Silver Mist.", "Second reason.", "Third reason."], what_changes: ["It opens on citrus."], watch_out_for: ["Start light."] },
    evidence_summary: "Some information missing", analysis, ...over,
  } as unknown as LayeringStackSuggestion;
}
const section = (name: string) => screen.getByRole("heading", { name }).closest("section")!;

describe("WhyItWorks", () => {
  it("shows the numbers the score used, with confidence kept apart from the score", () => {
    render(<WhyItWorks suggestion={suggestion()} />);
    expect(screen.getByRole("region", { name: "Score" })).toHaveTextContent(/^70out of 100Promising blend/);
    expect(screen.getByRole("region", { name: "Score" })).toHaveTextContent("MediumSilver Mist has no recorded longevity.Includes your 2 ratings of this blend.");
    expect(section("What Fresher changed")).toHaveTextContent("Before 13After 84Silver Mist replaces Amber Hour, with 3 sprays.");
    expect(section("What each one brings")).toHaveTextContent("Cedar Drift34% of what you smellOud and woodsOnly here: oud");
    expect(section("From opening to drydown")).toHaveTextContent("Citrus31%");
    expect(section("From opening to drydown")).toHaveTextContent("No notes recorded");
    expect(section("How the score adds up")).toHaveTextContent("Fits together62");
  });

  it("words shared scents, pairings and clashes, and does not repeat a clash as a warning", () => {
    render(<WhyItWorks suggestion={suggestion()} />);
    const connects = section("What connects them");
    expect(connects).toHaveTextContent("A layering guide recommends Cedar Drift with Silver Mist.");
    expect(connects).not.toHaveTextContent("Second reason.");
    expect(connects).toHaveTextContent("In both Cedar Drift and Silver Mist");
    expect(connects).toHaveTextContent("Combined 1.3 times as often as chance");
    const clash = section("What might clash");
    expect(clash).toHaveTextContent("Combined 3.4 times less often than chance");
    expect(clash).not.toHaveTextContent("rarer together");
    expect(clash).toHaveTextContent("start with fewer sprays");
    const link = within(section("Sources")).getByRole("link", { name: /A layering guide/ });
    expect(link).toHaveAttribute("href", "https://example.com/guide");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("says so when nothing connects or clashes and no preset is on", () => {
    render(<WhyItWorks suggestion={suggestion({ warnings: [], analysis: { ...analysis, connections: [], clashes: [], sources: [], goal_effect: null }, explanation: { why_they_fit: ["Nothing recorded connects them."], what_changes: [], watch_out_for: [] } })} />);
    expect(section("What connects them")).toHaveTextContent("Nothing recorded connects them.");
    expect(section("What might clash")).toHaveTextContent("Nothing here is unusual to combine.");
    expect(screen.queryByRole("heading", { name: /changed/ })).toBeNull();
    expect(within(section("Sources")).queryByRole("link")).toBeNull();
  });

  it("falls back to the saved reasons for a blend from before scores were explained", () => {
    render(<WhyItWorks suggestion={suggestion({ analysis: null, warnings: ["Start light."] })} />);
    expect(section("Why they fit")).toHaveTextContent("Second reason.");
    expect(within(section("Watch out for")).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Score" })).toBeNull();
  });
});
