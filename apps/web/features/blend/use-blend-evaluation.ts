"use client";

import { useEffect, useRef, type Dispatch } from "react";

import { evaluateLayerStack, tuneLayerStack } from "@/lib/server/layering-actions";

import { lockedIn, suggestionMatches, type BlendAction, type BlendState } from "./blend-state";

export const EVALUATE_DELAY_MS = 250;

/**
 * Reads the flask 250ms after the last change, with two or more bottles: scores it, or re-makes
 * it when a preset was chosen. A blend that already has its reading (a saved one, an undone change,
 * an alternative) is not asked about again. The reducer ignores answers to older requests.
 */
export function useBlendEvaluation(state: BlendState, dispatch: Dispatch<BlendAction>) {
  const { ids, mode, goal, intent } = state;
  const locked = lockedIn(state);
  // Above every number used before, so an answer can only ever match the newest question.
  const counter = useRef(state.request);
  const wanted = ids.length >= 2 && !suggestionMatches(state);
  // Locks only matter to a preset that is being worked out.
  const key = wanted ? `${ids.join(",")}|${mode}|${goal ?? ""}|${intent}|${intent === "tune" ? locked.join(",") : ""}` : null;

  function evaluate() {
    const request = (counter.current = Math.max(counter.current, state.request) + 1);
    dispatch({ type: "evaluating", request });
    const readFor = { ids, mode, goal };
    const answer: Promise<BlendAction> = intent === "tune"
      ? tuneLayerStack(ids, mode, goal, locked).then((response) => ({ type: "tuned", request, response, readFor }))
      : evaluateLayerStack(ids, mode, goal).then((suggestion) => ({ type: "evaluated", request, suggestion, readFor }));
    answer
      .then(dispatch)
      .catch(() => dispatch({ type: "failed", request }));
  }

  useEffect(() => {
    if (key === null) return;
    const timer = window.setTimeout(evaluate, EVALUATE_DELAY_MS);
    return () => window.clearTimeout(timer);
    // `key` captures everything the question depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dispatch]);
  return { retry: () => { if (ids.length >= 2) evaluate(); } };
}
