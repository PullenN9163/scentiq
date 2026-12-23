import { useCallback, useMemo, useSyncExternalStore } from "react";

import { GROUP_LABELS, SORT_LABELS, type GroupKey, type SortKey } from "./collection-filters";

export type ShelfView = "shelf" | "grid" | "list";
export type ShelfPrefs = { view: ShelfView; group: GroupKey; sort: SortKey };

const KEY = "scentiq-shelf";
const DEFAULTS: ShelfPrefs = { view: "shelf", group: "none", sort: "rating" };
const listeners = new Set<() => void>();
/** Holds the choice when the browser will not store it. */
let held = "";

function read(): string {
  try {
    return window.localStorage.getItem(KEY) ?? held;
  } catch {
    return held;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function parse(text: string): ShelfPrefs {
  try {
    const { view, group, sort } = JSON.parse(text || "{}") as Partial<Record<keyof ShelfPrefs, string>>;
    return {
      view: view === "grid" || view === "list" ? view : DEFAULTS.view,
      group: group && group in GROUP_LABELS ? (group as GroupKey) : DEFAULTS.group,
      sort: sort && sort in SORT_LABELS ? (sort as SortKey) : DEFAULTS.sort,
    };
  } catch {
    return DEFAULTS;
  }
}

/** How this browser last looked at the shelf: its view, groups and order. */
export function useShelfPrefs(): [ShelfPrefs, (change: Partial<ShelfPrefs>) => void] {
  const stored = useSyncExternalStore(subscribe, read, () => "");
  const prefs = useMemo(() => parse(stored), [stored]);
  const change = useCallback((next: Partial<ShelfPrefs>) => {
    held = JSON.stringify({ ...parse(read()), ...next });
    try { window.localStorage.setItem(KEY, held); } catch { /* Kept for this visit only. */ }
    listeners.forEach((listener) => listener());
  }, []);
  return [prefs, change];
}
