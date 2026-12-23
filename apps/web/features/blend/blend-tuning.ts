import { GOAL_LABELS, MODES } from "./blend-copy";
import { lockedIn, type BlendState } from "./blend-state";

type Tuned = Pick<BlendState, "ids" | "locked" | "mode" | "goal" | "suggestion" | "tuning">;

function listed(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What the last preset did to the blend, in a sentence or two. Null when none has been applied. */
export function tuningText(state: Tuned, nameOf: (id: string) => string | undefined): string | null {
  const { ids, tuning, suggestion } = state;
  if (!tuning || !suggestion) return null;
  const names = (list: string[]) => listed(list.flatMap((id) => nameOf(id) ?? []));
  const added = names(ids.filter((id) => !tuning.from.includes(id)));
  const removed = names(tuning.from.filter((id) => !ids.includes(id)));
  const preset = state.goal ? GOAL_LABELS[state.goal] : (MODES.find((mode) => mode.value === state.mode)?.label ?? state.mode);
  const effect = suggestion.analysis?.goal_effect;
  const moved = effect && effect.after_percent !== effect.before_percent ? ` ${preset} went from ${effect.before_percent} to ${effect.after_percent}.` : "";
  if (added && removed) return `Swapped ${removed} for ${added}.${moved}`;
  if (lockedIn(state).length === ids.length) return `Every bottle is locked, so only the sprays and placement can change.${moved}`;
  return `Nothing else on your shelf suits ${preset} better, so your bottles stay.${moved}`;
}

/** What presets will do next, given the locks. */
export function lockText(state: Pick<BlendState, "ids" | "locked">, nameOf: (id: string) => string | undefined): string | null {
  if (state.ids.length < 2) return null;
  const locked = lockedIn(state);
  if (locked.length === state.ids.length) return "Everything is locked, so presets change only sprays and placement.";
  const kept = listed((locked.length ? locked : state.ids.slice(0, 1)).flatMap((id) => nameOf(id) ?? []));
  return `Presets keep ${kept} and swap the rest from your shelf.${locked.length ? "" : " Lock a bottle to keep it instead."}`;
}
