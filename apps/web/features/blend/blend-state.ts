import type { LayeringGoal, LayeringStackSuggestion, LayeringSwapIdea, LayeringTuneResponse, StackMode } from "@/types/layering";

export const MAX_BOTTLES = 3;
/** How many changes can be taken back. */
export const UNDO_STEPS = 20;

export type BlendSnapshot = { ids: string[]; mode: StackMode; goal: LayeringGoal | null };

/** What choosing a preset did, and what else it could have done. */
export type BlendTuning = {
  /** The bottles before the preset. */
  from: string[];
  /** With every bottle locked: the one swap that would help most. */
  bestSwap: LayeringSwapIdea | null;
  /** Other blends for the same preset, best first. */
  alternatives: LayeringStackSuggestion[];
};

/** Everything a change can alter, so taking it back restores the same blend and the same score. */
type BlendContents = BlendSnapshot & {
  /** Bottles that presets must keep. May name a bottle that is not in the flask yet; see `lockedIn`. */
  locked: string[];
  /** The latest evaluation for the current ids, mode and goal. */
  suggestion: LayeringStackSuggestion | null;
  /** Exactly what `suggestion` was read for, so a score is never shown for another goal or mode. */
  readFor: BlendSnapshot | null;
  /** What the next reading should do: score these bottles, or re-make the blend for the preset. */
  intent: "read" | "tune";
  tuning: BlendTuning | null;
  /** Set when the flask holds a saved blend unchanged. */
  savedId: string | null;
};

export type BlendState = BlendContents & {
  status: "idle" | "evaluating" | "error";
  /** Earlier contents, newest first. */
  history: BlendContents[];
  /** Evaluation request counter, for ignoring stale responses. */
  request: number;
  /** The id most recently added, for the pour and announcements. */
  lastAdded: string | null;
  /** A fourth bottle waiting for the member to choose which of the three it replaces. */
  waiting: string | null;
};

export type BlendAction =
  | { type: "toggle"; id: string }
  | { type: "add"; id: string; /** Part of a pour that is already one step in the history. */ quiet?: boolean }
  | { type: "remove"; id: string }
  | { type: "replace"; id: string }
  | { type: "keep" }
  | { type: "lock"; id: string }
  | { type: "swap"; removed: string; added: string }
  | { type: "another" }
  | { type: "mode"; mode: StackMode }
  | { type: "goal"; goal: LayeringGoal | null }
  | { type: "load"; ids: string[]; mode?: StackMode; goal?: LayeringGoal | null; savedId?: string | null; suggestion?: LayeringStackSuggestion | null }
  | { type: "evaluating"; request: number }
  | { type: "evaluated"; request: number; suggestion: LayeringStackSuggestion; readFor?: BlendSnapshot }
  | { type: "tuned"; request: number; response: LayeringTuneResponse; readFor: BlendSnapshot }
  | { type: "failed"; request: number }
  | { type: "saved"; savedId: string }
  | { type: "undo" };

export function initialBlend(snapshot: Partial<BlendSnapshot> & { savedId?: string | null; suggestion?: LayeringStackSuggestion | null } = {}): BlendState {
  const contents: BlendSnapshot = { ids: (snapshot.ids ?? []).slice(0, MAX_BOTTLES), mode: snapshot.mode ?? "balanced", goal: snapshot.goal ?? null };
  return {
    ...contents,
    suggestion: snapshot.suggestion ?? null,
    readFor: snapshot.suggestion ? contents : null,
    locked: [],
    intent: "read",
    tuning: null,
    status: "idle",
    savedId: snapshot.savedId ?? null,
    history: [],
    request: 0,
    lastAdded: null,
    waiting: null,
  };
}

function snapshot(state: BlendState): BlendSnapshot {
  return { ids: state.ids, mode: state.mode, goal: state.goal };
}

function contents({ ids, mode, goal, locked, suggestion, readFor, intent, tuning, savedId }: BlendState): BlendContents {
  return { ids, mode, goal, locked, suggestion, readFor, intent, tuning, savedId };
}

function remember(state: BlendState): BlendContents[] {
  return [contents(state), ...state.history].slice(0, UNDO_STEPS);
}

/** The locked bottles that are in the flask. */
export function lockedIn(state: Pick<BlendState, "ids" | "locked">): string[] {
  return state.ids.filter((id) => state.locked.includes(id));
}

function idsOf(suggestion: LayeringStackSuggestion): string[] {
  return [...suggestion.items].sort((a, b) => a.application_order - b.application_order).map((item) => item.fragrance.id);
}

/** New contents with every bottle that stays in its old place, so the first bottle remains the first. */
export function arrange(before: string[], after: string[]): string[] {
  const added = after.filter((id) => !before.includes(id));
  const kept = before.map((id) => (after.includes(id) ? id : added.shift())).filter((id): id is string => id !== undefined);
  return [...kept, ...added];
}

/** A change to what is in the flask: remember it for undo, forget the saved match. */
function change(state: BlendState, next: Partial<BlendSnapshot & Pick<BlendState, "locked" | "intent">>, lastAdded: string | null = null): BlendState {
  const ids = next.ids ?? state.ids;
  return {
    ...state,
    ...next,
    ids,
    intent: next.intent ?? "read",
    tuning: null,
    history: remember(state),
    savedId: null,
    lastAdded,
    waiting: null,
    suggestion: ids.length < 2 ? null : state.suggestion,
    // Any answer still on its way, good or bad, was for the old contents: stop listening for it.
    status: "idle",
    request: state.request + 1,
  };
}

export function blendReducer(state: BlendState, action: BlendAction): BlendState {
  switch (action.type) {
    case "add": {
      if (state.ids.includes(action.id)) return state;
      // A fourth bottle never pushes one out by itself: it waits for a choice.
      if (state.ids.length >= MAX_BOTTLES) return { ...state, waiting: action.id };
      const added = change(state, { ids: [...state.ids, action.id] }, action.id);
      return action.quiet ? { ...added, history: state.history } : added;
    }
    case "replace": {
      const { waiting } = state;
      if (!waiting || !state.ids.includes(action.id)) return state;
      return change(state, { ids: state.ids.map((id) => (id === action.id ? waiting : id)), locked: state.locked.filter((id) => id !== action.id) }, waiting);
    }
    case "swap":
      if (!state.ids.includes(action.removed) || state.ids.includes(action.added)) return state;
      return change(state, { ids: state.ids.map((id) => (id === action.removed ? action.added : id)), locked: state.locked.map((id) => (id === action.removed ? action.added : id)) }, action.added);
    case "lock": {
      if (!state.ids.includes(action.id)) return state;
      const locked = state.locked.includes(action.id) ? state.locked.filter((id) => id !== action.id) : [...state.locked, action.id];
      // A preset still being worked out was asked with the old locks: ask again with the new ones.
      if (state.intent === "tune") return { ...state, locked, status: "idle", request: state.request + 1 };
      return { ...state, locked };
    }
    case "another": {
      const next = state.tuning?.alternatives[0];
      if (!next || !state.tuning || !state.suggestion) return state;
      const { tuning, suggestion } = state;
      const ids = arrange(state.ids, idsOf(next));
      return {
        ...change(state, { ids }, ids.find((id) => !state.ids.includes(id)) ?? null),
        suggestion: next,
        readFor: { ids, mode: state.mode, goal: state.goal },
        // The blend being left goes to the back of the line, so it comes round again.
        tuning: { ...tuning, alternatives: [...tuning.alternatives.slice(1), suggestion] },
      };
    }
    case "keep":
      return state.waiting ? { ...state, waiting: null } : state;
    case "remove":
      if (!state.ids.includes(action.id)) return state;
      return change(state, { ids: state.ids.filter((id) => id !== action.id), locked: state.locked.filter((id) => id !== action.id) });
    case "toggle":
      return blendReducer(state, state.ids.includes(action.id) ? { type: "remove", id: action.id } : { type: "add", id: action.id });
    case "mode":
      return action.mode === state.mode ? state : change(state, { mode: action.mode, intent: state.ids.length >= 2 ? "tune" : "read" });
    case "goal":
      // Tapping the selected preset clears it and keeps the bottles; choosing one re-makes the blend.
      if (action.goal === null || action.goal === state.goal) return change(state, { goal: null });
      return change(state, { goal: action.goal, intent: state.ids.length >= 2 ? "tune" : "read" });
    case "load":
      return {
        ...initialBlend({ ids: action.ids, mode: action.mode ?? state.mode, goal: action.goal === undefined ? state.goal : action.goal, savedId: action.savedId ?? null, suggestion: action.suggestion ?? null }),
        locked: state.locked,
        history: remember(state),
        request: state.request + 1,
        lastAdded: action.ids[action.ids.length - 1] ?? null,
      };
    case "evaluating":
      return { ...state, status: "evaluating", request: action.request };
    case "evaluated":
      if (action.request !== state.request) return state;
      return { ...state, status: "idle", suggestion: action.suggestion, readFor: action.readFor ?? snapshot(state), intent: "read" };
    case "tuned": {
      if (action.request !== state.request) return state;
      const { suggestion, best_swap: bestSwap, alternatives } = action.response;
      const ids = arrange(state.ids, idsOf(suggestion));
      // Choosing the preset is already in the history, so one undo takes back the preset and its swaps.
      return {
        ...state,
        ids,
        status: "idle",
        suggestion,
        readFor: { ...action.readFor, ids },
        intent: "read",
        tuning: { from: state.ids, bestSwap: bestSwap ?? null, alternatives },
        lastAdded: ids.find((id) => !state.ids.includes(id)) ?? null,
      };
    }
    case "failed":
      if (action.request !== state.request) return state;
      return { ...state, status: "error" };
    case "saved":
      return { ...state, savedId: action.savedId };
    case "undo": {
      const [previous, ...history] = state.history;
      if (!previous) return state;
      return { ...state, ...previous, history, status: "idle", request: state.request + 1, lastAdded: null, waiting: null };
    }
    default:
      return state;
  }
}

/** Same bottles, mode and goal as a saved blend (order does not matter). */
export function sameBlend(a: BlendSnapshot, b: BlendSnapshot): boolean {
  return a.mode === b.mode && (a.goal ?? null) === (b.goal ?? null) && a.ids.length === b.ids.length && [...a.ids].sort().join() === [...b.ids].sort().join();
}

/** Whether the current suggestion describes exactly these bottles, read for this goal and mode. */
export function suggestionMatches(state: Pick<BlendState, "ids" | "mode" | "goal" | "suggestion" | "readFor">): boolean {
  const { suggestion, readFor } = state;
  if (!suggestion || !readFor || readFor.mode !== state.mode || readFor.goal !== state.goal) return false;
  const ids = suggestion.items.map((item) => item.fragrance.id);
  return ids.length === state.ids.length && ids.every((id) => state.ids.includes(id));
}

/** What the studio opens with: the query, a saved blend, or an empty flask. */
export type BlendStart = BlendSnapshot & { savedId?: string | null; suggestion?: LayeringStackSuggestion | null };
