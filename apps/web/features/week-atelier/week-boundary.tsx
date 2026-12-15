import { AtelierError, AtelierUnavailable } from "@/components/atelier/states";
import { RetryButton } from "@/features/fragrance/retry-button";
import { ApiError, apiClient } from "@/lib/server/api-client";
import { safeTimeZone } from "@/lib/calendar";
import { getCalendarForSpan, getDashboardLite, getMe, getWeather } from "@/lib/server/queries";
import { spanOf } from "@/lib/week";
import type { CalendarResult } from "@/lib/calendar";
import type { WeatherResult } from "@/lib/weather";
import type { Me } from "@/types/api";
import type { WearPlan } from "@/types/wear-intelligence";

import { addDays } from "./week-copy";
import { WeekView } from "./week-view";

async function weekProfile() {
  try {
    const { me, insights, has_calendar_connections } = await getDashboardLite();
    return { me, checkCalendar: has_calendar_connections !== false, emptyCollection: insights.total_items === 0 };
  } catch (error) {
    // The profile is required, but unavailable collection totals should not hide the plan.
    if (error instanceof ApiError && error.kind === "unauthorized") throw error;
    return { me: await getMe(), checkCalendar: true, emptyCollection: false };
  }
}

/** Loads the week plan, forecast and events for the Atelier Week. */
export async function WeekBoundary() {
  let plan: WearPlan;
  let me: Me;
  let weather: WeatherResult;
  let emptyCollection: boolean;
  let calendar: CalendarResult;
  try {
    const profile = await weekProfile();
    ({ me, emptyCollection } = profile);
    const planRequest = apiClient.get<WearPlan>("/api/v1/recommendations/week");
    const calendarRequest = profile.checkCalendar
      ? getCalendarForSpan(planRequest.then((week) => {
          const dates = Array.from({ length: 7 }, (_, index) => addDays(week.local_date, index));
          return spanOf(dates, safeTimeZone(week.timezone || me.preferences.timezone));
        }))
      : { status: "not_connected" } as const;
    [plan, weather, calendar] = await Promise.all([
      planRequest,
      getWeather(me.preferences.location),
      calendarRequest,
    ]);
  } catch (error) {
    if (error instanceof ApiError && error.kind === "unauthorized") throw error;
    if (error instanceof ApiError && error.kind === "unavailable") return <AtelierUnavailable retry={<RetryButton />} />;
    if (error instanceof ApiError) return <div className="at-page"><AtelierError title="Your week did not load" message={error.message} retry={<RetryButton />} /></div>;
    throw error;
  }
  const timeZone = safeTimeZone(plan.timezone || me.preferences.timezone);
  const forecast = weather.status === "ok" ? weather.forecast.days : [];
  const unit = weather.status === "ok" ? weather.forecast.temperature_unit : me.preferences.temperature_unit;
  return (
    <WeekView
      plan={plan}
      calendar={calendar}
      forecast={forecast}
      location={me.preferences.location_label ?? me.preferences.location}
      timeZone={timeZone}
      unit={unit}
      emptyCollection={emptyCollection}
    />
  );
}
