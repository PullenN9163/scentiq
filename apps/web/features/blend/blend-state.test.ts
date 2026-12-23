import { describe, expect, it } from "vitest";

import type { LayeringStackSuggestion } from "@/types/layering";

import { UNDO_STEPS, arrange, blendReducer, initialBlend, lockedIn, sameBlend, suggestionMatches, type BlendState } from "./blend-state";

function reading(ids: string[]): LayeringStackSuggestion {
  return {
    items: ids.map((id, index) => ({ fragrance: { id } as LayeringStackSuggestion["items"][number]["fragrance"], role: "anchor", application_order: index + 1, suggested_sprays: 1 })),
    mode: "balanced", score: 0.7, verdict: "Strong fit",
  } as unknown as LayeringStackSuggestion;
}

function start(ids: string[] = []): BlendState {
  return initialBlend({ ids });
}

describe("blendReducer", () => {
  it("adds bottles up to three, then asks what a fourth should replace", () => {
    let state = start();
    for (const id of ["a", "b", "c", "d"]) state = blendReducer(state, { type: "add", id });
    expect(state.ids).toEqual(["a", "b", "c"]);
    expect(state.waiting).toBe("d");

    const swapped = blendReducer(state, { type: "replace", id: "b" });
    expect(swapped.ids).toEqual(["a", "d", "c"]);
    expect(swapped).toMatchObject({ waiting: null, lastAdded: "d" });
    expect(blendReducer(swapped, { type: "undo" }).ids).toEqual(["a", "b", "c"]);
  });

  it("keeps the blend, and its undo, when the fourth is turned down", () => {
    const full = start(["a", "b", "c"]);
    const kept = blendReducer(blendReducer(full, { type: "toggle", id: "d" }), { type: "keep" });
    expect(kept).toEqual(full);
    expect(blendReducer(full, { type: "replace", id: "a" })).toBe(full);
  });

  it("stops listening for an answer as soon as the blend changes", () => {
    const asked = blendReducer(start(["a", "b"]), { type: "evaluating", request: 1 });
    const warmer = blendReducer(asked, { type: "goal", goal: "warmer" });
    expect(warmer.status).toBe("idle");
    // The old question's answer, or its failure, arrives before the new question is even asked.
    expect(blendReducer(warmer, { type: "evaluated", request: 1, suggestion: reading(["a", "b"]) }).suggestion).toBeNull();
    expect(blendReducer(warmer, { type: "failed", request: 1 }).status).toBe("idle");
  });

  it("ignores a duplicate add and removes on toggle", () => {
    const state = start(["a", "b"]);
    expect(blendReducer(state, { type: "add", id: "a" })).toBe(state);
    expect(blendReducer(state, { type: "toggle", id: "a" }).ids).toEqual(["b"]);
    expect(blendReducer(state, { type: "toggle", id: "z" }).ids).toEqual(["a", "b", "z"]);
  });

  it("tapping the selected preset clears it", () => {
    const warm = blendReducer(start(["a", "b"]), { type: "goal", goal: "warmer" });
    expect(warm.goal).toBe("warmer");
    expect(blendReducer(warm, { type: "goal", goal: "warmer" }).goal).toBeNull();
    expect(blendReducer(warm, { type: "goal", goal: "darker" }).goal).toBe("darker");
  });

  it("asks for a new blend when a preset is chosen, and only a reading when it is cleared", () => {
    const warm = blendReducer(start(["a", "b"]), { type: "goal", goal: "warmer" });
    expect(warm.intent).toBe("tune");
    expect(blendReducer(warm, { type: "goal", goal: "warmer" }).intent).toBe("read");
    expect(blendReducer(start(["a", "b"]), { type: "mode", mode: "safe" }).intent).toBe("tune");
    // One bottle has nothing to swap.
    expect(blendReducer(start(["a"]), { type: "goal", goal: "warmer" }).intent).toBe("read");
  });

  const tuned = (state: BlendState, ids: string[], alternatives: string[][] = []) => {
    const chosen = blendReducer(state, { type: "goal", goal: "warmer" });
    return blendReducer(chosen, { type: "tuned", request: chosen.request, readFor: { ids: chosen.ids, mode: chosen.mode, goal: chosen.goal }, response: { suggestion: reading(ids), swaps: [], best_swap: null, alternatives: alternatives.map(reading) } });
  };

  it("puts a preset's bottles in place, and one undo takes back the preset and its swaps", () => {
    const before = initialBlend({ ids: ["a", "b"], suggestion: reading(["a", "b"]), savedId: "saved" });
    // The server lists them in the order they go on; the first bottle is still the first.
    const after = tuned(before, ["x", "a"]);
    expect(after).toMatchObject({ ids: ["a", "x"], goal: "warmer", lastAdded: "x", intent: "read", tuning: { from: ["a", "b"] } });
    expect(suggestionMatches(after)).toBe(true);
    const undone = blendReducer(after, { type: "undo" });
    expect(undone).toMatchObject({ ids: ["a", "b"], goal: null, savedId: "saved", tuning: null, history: [] });
    // The saved blend's own score comes back with it.
    expect(undone.suggestion).toBe(before.suggestion);
    expect(suggestionMatches(undone)).toBe(true);
  });

  it("ignores a preset's answer once something else has changed", () => {
    const chosen = blendReducer(start(["a", "b"]), { type: "goal", goal: "warmer" });
    const moved = blendReducer(chosen, { type: "add", id: "c" });
    expect(blendReducer(moved, { type: "tuned", request: chosen.request, readFor: { ids: ["a", "b"], mode: "balanced", goal: "warmer" }, response: { suggestion: reading(["a", "x"]), swaps: [], best_swap: null, alternatives: [] } })).toBe(moved);
  });

  it("goes round the other blends for the preset", () => {
    const first = tuned(start(["a", "b"]), ["a", "x"], [["a", "y"], ["a", "z"]]);
    const seen = [first];
    for (let turn = 0; turn < 3; turn += 1) seen.push(blendReducer(seen[seen.length - 1], { type: "another" }));
    expect(seen.map((state) => state.ids)).toEqual([["a", "x"], ["a", "y"], ["a", "z"], ["a", "x"]]);
    expect(seen.every(suggestionMatches)).toBe(true);
    expect(blendReducer(seen[1], { type: "undo" }).ids).toEqual(["a", "x"]);
    expect(blendReducer(start(["a", "b"]), { type: "another" }).ids).toEqual(["a", "b"]);
  });

  it("locks bottles, moves a lock with a swap and drops it with its bottle", () => {
    const locked = blendReducer(blendReducer(start(["a", "b"]), { type: "lock", id: "b" }), { type: "lock", id: "z" });
    expect(lockedIn(locked)).toEqual(["b"]);
    expect(lockedIn(blendReducer(locked, { type: "lock", id: "b" }))).toEqual([]);
    const swapped = blendReducer(locked, { type: "swap", removed: "b", added: "c" });
    expect(swapped.ids).toEqual(["a", "c"]);
    expect(lockedIn(swapped)).toEqual(["c"]);
    const removed = blendReducer(locked, { type: "remove", id: "b" });
    expect(lockedIn(blendReducer(removed, { type: "add", id: "b" }))).toEqual([]);
    expect(lockedIn(blendReducer(removed, { type: "undo" }))).toEqual(["b"]);
  });

  it("keeps a bounded history and counts a pour as one step", () => {
    let state = start(["a", "b"]);
    for (let turn = 0; turn < UNDO_STEPS + 5; turn += 1) state = blendReducer(state, { type: "mode", mode: turn % 2 ? "safe" : "contrast" });
    expect(state.history).toHaveLength(UNDO_STEPS);
    let poured = blendReducer(start(["a", "b"]), { type: "load", ids: ["c"] });
    poured = blendReducer(poured, { type: "add", id: "d", quiet: true });
    expect(poured.ids).toEqual(["c", "d"]);
    expect(blendReducer(poured, { type: "undo" }).ids).toEqual(["a", "b"]);
  });

  it("keeps bottles in place when some change", () => {
    expect(arrange(["a", "b", "c"], ["c", "x", "a"])).toEqual(["a", "x", "c"]);
    expect(arrange(["a", "b"], ["y", "b"])).toEqual(["y", "b"]);
    expect(arrange(["a"], ["b", "a"])).toEqual(["a", "b"]);
  });

  it("undoes the last change in one step", () => {
    const before = start(["a", "b"]);
    const changed = blendReducer(before, { type: "mode", mode: "contrast" });
    expect(changed.mode).toBe("contrast");
    const undone = blendReducer(changed, { type: "undo" });
    expect(undone.mode).toBe("balanced");
    expect(undone.ids).toEqual(["a", "b"]);
    expect(blendReducer(undone, { type: "undo" })).toEqual(undone);
  });

  it("drops the reading when fewer than two bottles remain", () => {
    const read = { ...start(["a", "b"]), suggestion: reading(["a", "b"]), status: "idle" as const };
    expect(blendReducer(read, { type: "remove", id: "b" }).suggestion).toBeNull();
  });

  it("ignores stale evaluation responses", () => {
    let state = blendReducer(start(["a", "b"]), { type: "evaluating", request: 2 });
    const stale = blendReducer(state, { type: "evaluated", request: 1, suggestion: reading(["x"]) });
    expect(stale.suggestion).toBeNull();
    state = blendReducer(state, { type: "evaluated", request: 2, suggestion: reading(["a", "b"]) });
    expect(state.status).toBe("idle");
    expect(state.suggestion?.verdict).toBe("Strong fit");
  });

  it("marks only the current request as failed", () => {
    const state = blendReducer(start(["a", "b"]), { type: "evaluating", request: 3 });
    expect(blendReducer(state, { type: "failed", request: 2 }).status).toBe("evaluating");
    expect(blendReducer(state, { type: "failed", request: 3 }).status).toBe("error");
  });

  it("loads a snapshot and remembers the previous flask for undo", () => {
    const loaded = blendReducer(start(["a", "b"]), { type: "load", ids: ["c", "d"], mode: "safe", goal: "fresher" });
    expect(loaded.ids).toEqual(["c", "d"]);
    expect(loaded.mode).toBe("safe");
    expect(blendReducer(loaded, { type: "undo" }).ids).toEqual(["a", "b"]);
  });
});

describe("suggestionMatches and sameBlend", () => {
  it("matches a reading to the bottles in the flask regardless of order", () => {
    const state = initialBlend({ ids: ["b", "a"], suggestion: reading(["a", "b"]) });
    expect(suggestionMatches(state)).toBe(true);
    expect(suggestionMatches({ ...state, ids: ["a", "c"] })).toBe(false);
    // The same bottles read for another goal or mode are a different answer.
    expect(suggestionMatches({ ...state, goal: "warmer" })).toBe(false);
    expect(suggestionMatches({ ...state, mode: "safe" })).toBe(false);
  });

  it("compares saved blends without order, mode or goal sensitivity to nulls", () => {
    expect(sameBlend({ ids: ["a", "b"], mode: "balanced", goal: null }, { ids: ["b", "a"], mode: "balanced", goal: null })).toBe(true);
    expect(sameBlend({ ids: ["a", "b"], mode: "balanced", goal: null }, { ids: ["a", "b"], mode: "safe", goal: null })).toBe(false);
  });
});
