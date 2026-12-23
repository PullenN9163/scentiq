import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { evaluateLayerStack, tuneLayerStack } from "@/lib/server/layering-actions";
import type { LayeringStackSuggestion, LayeringTuneResponse } from "@/types/layering";

import { blendReducer, initialBlend, type BlendAction, type BlendState } from "./blend-state";
import { EVALUATE_DELAY_MS, useBlendEvaluation } from "./use-blend-evaluation";

vi.mock("@/lib/server/layering-actions", () => ({ evaluateLayerStack: vi.fn(), tuneLayerStack: vi.fn() }));
const evaluate = vi.mocked(evaluateLayerStack);
const tune = vi.mocked(tuneLayerStack);

function reply(verdict: string, ids: string[] = []): LayeringStackSuggestion {
  return { items: ids.map((id, index) => ({ fragrance: { id }, application_order: index + 1 })), verdict, score: 0.5 } as unknown as LayeringStackSuggestion;
}

function setup(initial: Partial<BlendState> & { ids: string[] }) {
  const dispatched: BlendAction[] = [];
  let state: BlendState = { ...initialBlend({ ids: initial.ids }), ...initial };
  const dispatch = (action: BlendAction) => {
    dispatched.push(action);
    state = blendReducer(state, action);
  };
  const hook = renderHook(({ current }: { current: BlendState }) => useBlendEvaluation(current, dispatch), { initialProps: { current: state } });
  return { hook, dispatched, current: () => state, rerender: (next: BlendState) => { state = next; hook.rerender({ current: next }); } };
}

beforeEach(() => { vi.useFakeTimers(); evaluate.mockReset(); tune.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

describe("useBlendEvaluation", () => {
  it("waits 250ms after the last change, then reads the blend once", async () => {
    const env = setup({ ids: ["a", "b"] });
    evaluate.mockResolvedValue(reply("Strong fit"));
    await act(async () => { vi.advanceTimersByTime(EVALUATE_DELAY_MS - 1); });
    expect(evaluate).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(evaluate).toHaveBeenCalledWith(["a", "b"], "balanced", null);
    expect(env.current().suggestion?.verdict).toBe("Strong fit");
  });

  it("does not read a blend with fewer than two bottles", async () => {
    setup({ ids: ["a"] });
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("does not ask about a blend that already has its reading", async () => {
    const dispatch = vi.fn();
    const base = initialBlend({ ids: ["a", "b"], suggestion: reply("Strong fit", ["a", "b"]) });
    renderHook(() => useBlendEvaluation(base, dispatch));
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("re-reads when the blend changes, and ignores the older reply", async () => {
    let resolveFirst: (value: LayeringStackSuggestion) => void = () => {};
    evaluate.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    evaluate.mockResolvedValueOnce(reply("Promising blend"));
    const env = setup({ ids: ["a", "b"] });
    await act(async () => { vi.advanceTimersByTime(EVALUATE_DELAY_MS); });
    env.rerender({ ...env.current(), goal: "warmer" });
    await act(async () => { vi.advanceTimersByTime(EVALUATE_DELAY_MS); });
    expect(evaluate).toHaveBeenLastCalledWith(["a", "b"], "balanced", "warmer");
    await act(async () => { resolveFirst(reply("Tricky balance")); });
    expect(env.current().suggestion?.verdict).toBe("Promising blend");
  });

  it("re-makes the blend for a preset with the locks, once, and asks again when a lock changes meanwhile", async () => {
    const env = setup({ ids: ["a", "b"] });
    const answers: ((value: LayeringTuneResponse) => void)[] = [];
    tune.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    env.rerender(blendReducer(env.current(), { type: "goal", goal: "warmer" }));
    await act(async () => { vi.advanceTimersByTime(EVALUATE_DELAY_MS); });
    expect(tune).toHaveBeenLastCalledWith(["a", "b"], "balanced", "warmer", []);
    env.rerender(blendReducer(env.current(), { type: "lock", id: "b" }));
    await act(async () => { vi.advanceTimersByTime(EVALUATE_DELAY_MS); });
    expect(tune).toHaveBeenLastCalledWith(["a", "b"], "balanced", "warmer", ["b"]);

    const answer = (ids: string[]) => ({ suggestion: reply("Strong fit", ids), swaps: [], alternatives: [], best_swap: null });
    await act(async () => { answers[0](answer(["a", "x"])); });
    expect(env.current().ids).toEqual(["a", "b"]);
    await act(async () => { answers[1](answer(["y", "b"])); });
    expect(env.current().ids).toEqual(["y", "b"]);
    env.rerender(env.current());
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(tune).toHaveBeenCalledTimes(2);
    expect(evaluate).not.toHaveBeenCalled();
  });
});
