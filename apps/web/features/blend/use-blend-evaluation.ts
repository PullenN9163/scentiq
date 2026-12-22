"use client";

import { useEffect, useRef, type Dispatch } from "react";

import { evaluateLayerStack } from "@/lib/server/layering-actions";

import type { BlendAction, BlendState } from "./blend-state";

export const EVALUATE_DELAY_MS = 250;

/**
 * Re-evaluates the flask 250ms after the last change, with two or more
 * bottles. Responses for an older request are ignored by the reducer.
 */
export function useBlendEvaluation(state: BlendState, dispatch: Dispatch<BlendAction>, skipFirst = false) {
  const { ids, mode, goal } = state;
  // Above every number used before, so an answer can only ever match the newest question.
  const counter = useRef(state.request);
  const skip = useRef(skipFirst);
  const key = `${ids.join(",")}|${mode}|${goal ?? ""}`;

  function evaluate() {
    const request = (counter.current = Math.max(counter.current, state.request) + 1);
    dispatch({ type: "evaluating", request });
    evaluateLayerStack(ids, mode, goal)
      .then((suggestion) => dispatch({ type: "evaluated", request, suggestion, readFor: { ids, mode, goal } }))
      .catch(() => dispatch({ type: "failed", request }));
  }

  useEffect(() => {
    if (skip.current) { skip.current = false; return; }
    if (ids.length < 2) return;
    const timer = window.setTimeout(evaluate, EVALUATE_DELAY_MS);
    return () => window.clearTimeout(timer);
    // `key` captures ids, mode and goal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dispatch]);
  return { retry: () => { if (ids.length >= 2) evaluate(); } };
}
