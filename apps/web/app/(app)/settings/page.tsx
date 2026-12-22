import { Suspense } from "react";

import { ErrorState, LoadingState, UnavailableState } from "@/components/shared/states";
import { SettingsView } from "@/features/settings/settings-view";
import { SettingsAtelier, SettingsSkeleton } from "@/features/settings-atelier/settings-atelier";
import { sectionFrom } from "@/features/settings-atelier/sections";
import { AtelierError, AtelierUnavailable } from "@/components/atelier/states";
import { isAtelierEnabled } from "@/lib/atelier-flag";
import { ApiError, apiClient } from "@/lib/server/api-client";
import { getMe } from "@/lib/server/queries";
import type { CalendarConnection, CalendarProviderStatus, Me } from "@/types/api";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Calendar data is optional here: an outage shows in its card, not the page. */
type SettingsData = {
  me: Me;
  providers: CalendarProviderStatus[] | null;
  connections: CalendarConnection[] | null;
};

async function loadSettings(): Promise<SettingsData> {
  try {
    return await apiClient.get<SettingsData>("/api/v1/calendar/settings");
  } catch (error) {
    if (error instanceof ApiError && (error.kind === "unauthorized" || error.kind === "forbidden")) throw error;
    return { me: await getMe(), providers: null, connections: null };
  }
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

async function SettingsBoundary({ searchParams }: { searchParams: SearchParams }) {
  let settings: SettingsData;
  const parameters = await searchParams;
  const calendarNotice = single(parameters.calendar) ?? single(parameters.calendar_error);

  try {
    settings = await loadSettings();
  } catch (error) {
    if (error instanceof ApiError && error.kind === "unavailable") {
      return isAtelierEnabled() ? <AtelierUnavailable /> : <UnavailableState />;
    }
    if (error instanceof ApiError) {
      return isAtelierEnabled() ? <div className="at-page"><AtelierError message={error.message} /></div> : <ErrorState message={error.message} />;
    }
    throw error;
  }

  const { me, providers, connections } = settings;
  if (isAtelierEnabled()) {
    const sectionParameter = single(parameters.section);
    return <SettingsAtelier me={me} calendarProviders={providers} calendarConnections={connections} calendarNotice={calendarNotice} initialSection={sectionFrom(sectionParameter ? `?section=${sectionParameter}` : calendarNotice ? "?section=calendar" : null, null)} />;
  }
  return (
    <SettingsView
      me={me}
      calendarProviders={providers}
      calendarConnections={connections}
      calendarNotice={calendarNotice}
    />
  );
}

export default function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={isAtelierEnabled() ? <SettingsSkeleton /> : <LoadingState rows={4} label="Loading your settings" />}>
      <SettingsBoundary searchParams={searchParams} />
    </Suspense>
  );
}
