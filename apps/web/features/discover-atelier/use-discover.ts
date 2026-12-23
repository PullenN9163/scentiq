"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import { searchCatalogPage } from "@/lib/server/actions";
import type { DiscoveryResult, FragranceSummary } from "@/types/api";

import { browsesCatalog, discoverHref, viewFromSearch, type DiscoverFilters, type DiscoverView } from "./discover-copy";
import { recallPage, rememberPage } from "./discover-memory";

const PAGE = 25;
class RequestError extends Error { constructor(readonly status: number) { super("Discover request failed"); } }
const unauthorized = (error: unknown) => error instanceof RequestError && error.status === 401;

async function read<T>(address: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(address, { signal, cache: "no-store" });
  if (!response.ok) throw new RequestError(response.status);
  return (await response.json()) as T;
}

/** The address of one page of a view, from the catalog or from the recommendations. */
function pageAddress(view: DiscoverView, offset: number, limit = PAGE): string {
  const { house, note, sort, ...feed } = view.filters;
  if (!browsesCatalog(view)) return `/api/discover/feed?${new URLSearchParams({ ...feed, limit: String(limit), offset: String(offset) })}`;
  const params = new URLSearchParams({ q: view.query.trim().slice(0, 120), limit: String(limit), offset: String(offset), ...feed });
  if (house) params.set("house", house);
  if (note) params.set("note", note);
  if (sort) params.set("sort", sort);
  return `/api/discover/search?${params}`;
}

/**
 * Everything Discover shows and how it changes: the live feed and catalog search (or the results
 * the server sent when fast discovery is off), the address bar, wishlist hearts and paging.
 */
export function useDiscover({ initial, results: initialResults, matches: initialMatches, wishlistIds, live, feedProblem }: {
  initial: DiscoverView;
  results: DiscoveryResult[];
  matches: FragranceSummary[];
  wishlistIds: string[];
  live: boolean;
  feedProblem?: string;
}) {
  const [view, setView] = useState(initial);
  const [start] = useState(() => (live ? recallPage(discoverHref(initial.query, initial.filters)) : null));
  const catalog = browsesCatalog(view);
  // Without the live endpoints the server's results stay until the member searches or browses.
  const [edited, setEdited] = useState(Boolean(initial.filters.house || initial.filters.note));
  const [results, setResults] = useState(start?.results ?? initialResults);
  const [matches, setMatches] = useState(start?.matches ?? initialMatches);
  const [more, setMore] = useState(start ? start.more : live || initialMatches.length === PAGE);
  const [feedError, setFeedError] = useState<string | undefined>(feedProblem);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [busy, setBusy] = useState((live || edited) && !start);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [wishlist, setWishlist] = useState<string[]>(wishlistIds);
  const [wishlistUnavailable, setWishlistUnavailable] = useState(live);
  const [loadingMore, startLoadingMore] = useTransition();
  const [attempt, setAttempt] = useState(0);
  const sequence = useRef(0);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    read<string[]>("/api/discover/wishlist", controller.signal)
      .then((ids) => { setWishlist(ids); setWishlistUnavailable(false); })
      .catch((error) => { if (controller.signal.aborted) return; setWishlistUnavailable(true); if (unauthorized(error)) setSessionExpired(true); });
    return () => controller.abort();
  }, [live]);

  useEffect(() => {
    if (!live && !edited) return;
    const searching = browsesCatalog(view);
    if (!searching && !live) return;
    const id = ++sequence.current;
    const controller = new AbortController();
    request.current = controller;
    const address = discoverHref(view.query, view.filters);
    const current = () => id === sequence.current && !controller.signal.aborted;
    const timer = window.setTimeout(() => {
      const kept = attempt === 0 ? recallPage(address) : null;
      if (kept) {
        setResults(kept.results);
        setMatches(kept.matches);
        setMore(kept.more);
        setFeedError(undefined);
        setSearchError(null);
        setBusy(false);
        return;
      }
      setBusy(true);
      setSearchError(null);
      const load = searching
        ? read<FragranceSummary[]>(pageAddress(view, 0), controller.signal).then((found) => ({ results: [], matches: found, more: found.length === PAGE }))
        : read<{ items: DiscoveryResult[] }>(pageAddress(view, 0), controller.signal).then(({ items }) => ({ results: items, matches: [], more: items.length === PAGE }));
      load.then((page) => {
        if (!current()) return;
        if (searching) setMatches(page.matches);
        else { setResults(page.results); setFeedError(undefined); }
        setMore(page.more);
        if (live) rememberPage(address, page);
      }).catch((error) => {
        if (!current()) return;
        if (unauthorized(error)) setSessionExpired(true);
        else if (searching) setSearchError("Search is temporarily unavailable. Your current results are still here. Try again.");
        else setFeedError("Your recommendations could not be loaded. You can still search the catalog or retry.");
      }).finally(() => { if (current()) setBusy(false); });
      // Typing waits for a pause; a choice does not.
    }, view.query.trim() ? 200 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [view, live, edited, attempt]);

  // Back and forward move between the views this page put in the history.
  useEffect(() => {
    const back = () => {
      if (window.location.pathname !== "/discover") return;
      setEdited(true);
      setView(viewFromSearch(window.location.search));
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  /** Show another view. Typing replaces the address; a choice adds one to go back from. */
  const show = useCallback((query: string, filters: DiscoverFilters, push = true) => {
    const next = { query: query.slice(0, 120), filters };
    request.current?.abort();
    sequence.current += 1;
    setEdited(true);
    setAttempt(0);
    setMoreError(null);
    if (browsesCatalog(next)) setBusy(true);
    else { setMatches([]); setSearchError(null); }
    setView(next);
    window.history[push ? "pushState" : "replaceState"]({}, "", discoverHref(next.query, filters));
  }, []);

  const retry = useCallback(() => { setBusy(true); setAttempt((value) => value + 1); }, []);

  const loadMore = useCallback(() => {
    const id = sequence.current;
    startLoadingMore(async () => {
      setMoreError(null);
      try {
        const address = discoverHref(view.query, view.filters);
        if (browsesCatalog(view)) {
          const found = live || view.filters.house || view.filters.note
            ? await read<FragranceSummary[]>(pageAddress(view, matches.length))
            : await searchCatalogPage(view.query, matches.length);
          if (id !== sequence.current) return;
          const known = new Set(matches.map((item) => item.id));
          const next = [...matches, ...found.filter((item) => !known.has(item.id))];
          setMatches(next);
          setMore(found.length === PAGE);
          if (live) rememberPage(address, { results: [], matches: next, more: found.length === PAGE });
        } else {
          const { items } = await read<{ items: DiscoveryResult[] }>(pageAddress(view, results.length));
          if (id !== sequence.current) return;
          const known = new Set(results.map((item) => item.fragrance.id));
          const next = [...results, ...items.filter((item) => !known.has(item.fragrance.id))];
          setResults(next);
          setMore(items.length === PAGE);
          if (live) rememberPage(address, { results: next, matches: [], more: items.length === PAGE });
        }
      } catch (error) {
        if (id !== sequence.current) return;
        if (unauthorized(error)) setSessionExpired(true);
        else setMoreError("Could not load more fragrances. Your results are still here. Try again.");
      }
    });
  }, [view, matches, results, live]);

  const markSaved = useCallback((id: string) => setWishlist((current) => (current.includes(id) ? current : [...current, id])), []);

  return { view, catalog, results, matches, more: more && (catalog || live), busy, loadingMore, feedError, searchError, moreError, sessionExpired, wishlist, wishlistUnavailable, show, retry, loadMore, markSaved };
}

/** One shelf of recommendations, read when it is about to be seen. */
export async function readShelf(filters: Pick<DiscoverFilters, "mode">, signal: AbortSignal): Promise<DiscoveryResult[]> {
  const view: DiscoverView = { query: "", filters: { mode: filters.mode, season: "", family: "", gender: "", minimum_value: "" } };
  return (await read<{ items: DiscoveryResult[] }>(pageAddress(view, 0, 12), signal)).items;
}
