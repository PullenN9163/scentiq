import "server-only";

import { ApiError, apiClient } from "@/lib/server/api-client";
import type { CalendarResult } from "@/lib/calendar";
import type { WeatherResult } from "@/lib/weather";
import type {
  CalendarConnection,
  CalendarEvent,
  CalendarProviderStatus,
  CollectionInsights,
  CollectionItem,
  DiscoveryResult,
  FragranceDetail,
  FragranceSummary,
  Me,
  LayeringMode,
  LayeringSuggestion,
  DashboardPageData,
  FragrancePageData,
  LayeringPageData,
  RecommendationBundle,
  WeekPageData,
  WearLogEntry,
  WeatherForecast,
} from "@/types/api";
import type { SavedLayeringStack } from "@/types/layering";

/**
 * Reads used by Server Components.
 *
 * None of these are cached: every response is specific to the signed-in member.
 * A Server Action revalidates the affected route, which re-runs the read.
 */

export function getMe(): Promise<Me> {
  return apiClient.get<Me>("/api/v1/me");
}

export function getDashboardPage(): Promise<DashboardPageData> {
  return apiClient.get<DashboardPageData>("/api/v1/page-data/dashboard");
}

/** Today needs only the headline counts, so it skips the full insights breakdown. */
export function getDashboardLite(): Promise<DashboardPageData> {
  return apiClient.get<DashboardPageData>("/api/v1/page-data/dashboard?lite=true");
}

export function getLayeringPage(): Promise<LayeringPageData> {
  return apiClient.get<LayeringPageData>("/api/v1/page-data/layering");
}

export function getWeekPage(): Promise<WeekPageData> {
  return apiClient.get<WeekPageData>("/api/v1/page-data/week");
}

export function getFragrancePage(fragranceId: string): Promise<FragrancePageData> {
  return apiClient.get<FragrancePageData>(`/api/v1/page-data/fragrances/${fragranceId}`);
}

export function getRecommendations(): Promise<RecommendationBundle> {
  return apiClient.get<RecommendationBundle>("/api/v1/recommendations");
}

export function getCollection(): Promise<CollectionItem[]> {
  return apiClient.get<CollectionItem[]>("/api/v1/collection");
}

export function getSavedBlends(): Promise<SavedLayeringStack[]> {
  return apiClient.get<SavedLayeringStack[]>("/api/v1/layering/stacks");
}

/** Totals and accord shares only: for pages that draw a summary rather than the full report. */
export function getInsightsSummary(): Promise<CollectionInsights> {
  return apiClient.get<CollectionInsights>("/api/v1/insights/collection?lite=true");
}

export function getInsights(): Promise<CollectionInsights> {
  return apiClient.get<CollectionInsights>("/api/v1/insights/collection");
}

export function getFragrance(fragranceId: string): Promise<FragranceDetail> {
  return apiClient.get<FragranceDetail>(`/api/v1/fragrances/${fragranceId}`);
}

export function searchFragrances(
  query?: string,
  limit = 25,
  offset = 0,
): Promise<FragranceSummary[]> {
  const parameters = new URLSearchParams();
  if (query && query.trim()) {
    parameters.set("q", query.trim());
  }
  parameters.set("limit", String(limit));
  parameters.set("offset", String(offset));
  parameters.set("sort", query?.trim() ? "relevance" : "popular");
  return apiClient.get<FragranceSummary[]>(`/api/v1/fragrances?${parameters.toString()}`);
}

export function getDiscover(options: {
  gender?: string;
  family?: string;
  season?: string;
  minimumValue?: string;
} = {}): Promise<DiscoveryResult[]> {
  const parameters = new URLSearchParams();
  if (options.gender) parameters.set("gender", options.gender);
  if (options.family) parameters.set("family", options.family);
  if (options.season) parameters.set("season", options.season);
  if (options.minimumValue) parameters.set("minimum_value", options.minimumValue);
  return apiClient.get<DiscoveryResult[]>(`/api/v1/discover?${parameters.toString()}`);
}

export function getLayeringSuggestions(
  mode: LayeringMode = "safe",
): Promise<LayeringSuggestion[]> {
  return apiClient.get<LayeringSuggestion[]>(
    `/api/v1/layering/suggestions?mode=${encodeURIComponent(mode)}`,
  );
}

export function getWearLogs(
  options: { collectionItemId?: string; fragranceId?: string; limit?: number } = {},
): Promise<WearLogEntry[]> {
  const parameters = new URLSearchParams();
  if (options.collectionItemId) {
    parameters.set("collection_item_id", options.collectionItemId);
  }
  if (options.fragranceId) {
    parameters.set("fragrance_id", options.fragranceId);
  }
  parameters.set("limit", String(options.limit ?? 50));
  return apiClient.get<WearLogEntry[]>(`/api/v1/wear-logs?${parameters.toString()}`);
}

/**
 * The forecast, or why there isn't one.
 *
 * Weather is supplementary: a missing location or an unreachable provider is
 * reported as a state for the page to show, never thrown, so it cannot take
 * down the screen it sits on. Only an authentication failure propagates.
 */
export async function getWeather(location?: string | null): Promise<WeatherResult> {
  // A known missing location always produces a 409. Undefined means the caller
  // has no profile snapshot and must still ask the service.
  if (location === null) return { status: "location_required" };
  try {
    const forecast = await apiClient.get<WeatherForecast>("/api/v1/weather/forecast");
    return { status: "ok", forecast };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.kind === "unauthorized") throw error;
      if (error.code === "location_required") return { status: "location_required" };
      if (error.code === "location_unresolved") return { status: "location_unresolved" };
    }
    return { status: "unavailable" };
  }
}

// --- calendar ------------------------------------------------------------

export function getCalendarProviders(): Promise<CalendarProviderStatus[]> {
  return apiClient.get<CalendarProviderStatus[]>("/api/v1/calendar/providers");
}

export function getCalendarConnections(): Promise<CalendarConnection[]> {
  return apiClient.get<CalendarConnection[]>("/api/v1/calendar/connections");
}

export function getCalendarEvents(start: Date, end: Date): Promise<CalendarEvent[]> {
  const parameters = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() });
  return apiClient.get<CalendarEvent[]>(`/api/v1/calendar/events?${parameters.toString()}`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Events overlapping [start, end), or why there are none to show.
 *
 * Like the forecast, calendar trouble is a state for the page rather than an
 * error, so a provider outage cannot take down the screen.
 */
export async function getCalendarForSpan(
  span: Promise<{ start: Date; end: Date }>,
): Promise<CalendarResult> {
  try {
    // The connection check needs no dates. Start it while Week resolves its timezone.
    const [connections, { start, end }] = await Promise.all([getCalendarConnections(), span]);
    if (connections.length === 0) return { status: "not_connected" };
    const events = await getCalendarEvents(start, end);
    return {
      status: "ok",
      events,
      needsReconnect: connections.some((connection) => connection.status === "reauth_required"),
    };
  } catch (error) {
    if (error instanceof ApiError && error.kind === "unauthorized") throw error;
    return { status: "unavailable" };
  }
}

/**
 * Events from a day before to two days after `now`.
 *
 * The window covers "today" in every timezone, so this can run alongside the
 * profile read that supplies the member's zone; `eventsOn` then narrows it.
 */
export function getCalendarAround(now = new Date()): Promise<CalendarResult> {
  return getCalendarForSpan(Promise.resolve({
    start: new Date(now.getTime() - DAY_MS),
    end: new Date(now.getTime() + 2 * DAY_MS),
  }));
}
