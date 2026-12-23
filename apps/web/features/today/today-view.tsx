"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { X } from "lucide-react";
import { useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/atelier/button";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { PageScene } from "@/components/atmosphere/page-scene";
import { BlendBottle } from "@/features/blend/blend-bottle";
import { accordFor, accordVars } from "@/lib/accord";
import { localDate, occasionLabel, type CalendarResult } from "@/lib/calendar";
import { cn } from "@/lib/utils";
import type { WeatherResult } from "@/lib/weather";
import { decideRecommendation } from "@/lib/server/recommendation-actions";
import type { CollectionInsights, Me, WearLogEntry } from "@/types/api";
import type { WearCandidate, WearPlan, WearRecommendation } from "@/types/wear-intelligence";

import { blendHref, blendSummary } from "./blend-idea";
import { HeroSkeleton, RecommendationHero, type ContextChip } from "./recommendation-hero";
import { formatLongDate, latelyLine, recommendationCaption, selectedCandidate, weatherChip } from "./today-copy";
import { WeekGlanceSkeleton } from "./week-glance";
import styles from "./today-view.module.css";

const CALENDAR_NOTE_KEY = "scentiq-today-calendar-note";

function readDismissed(): boolean {
  try { return window.localStorage.getItem(CALENDAR_NOTE_KEY) === "dismissed"; } catch { return false; }
}
const noSubscription = () => () => {};

/** The Atelier Today page: one hero pick, later today, the week ahead, a blend idea. */
export function TodayView({
  plan,
  planFailed = false,
  me,
  insights,
  recentWears,
  weather,
  calendar,
  timeZone,
  week,
}: {
  plan?: WearPlan;
  /** The pick could not be loaded; the rest of the page still renders. */
  planFailed?: boolean;
  me: Me;
  insights: CollectionInsights;
  recentWears: WearLogEntry[];
  weather: WeatherResult;
  /** Already narrowed to today in `timeZone`. */
  calendar: CalendarResult;
  timeZone: string;
  /** The "This week" section, streamed separately so it never delays the hero. */
  week?: ReactNode;
}) {
  const router = useRouter();
  const recommendations = (plan?.recommendations ?? []) as WearRecommendation[];
  const [first, ...later] = recommendations;
  const [pick, setPick] = useState<WearCandidate | null>(first ? selectedCandidate(first) : null);
  const storedDismissal = useSyncExternalStore(noSubscription, readDismissed, () => false);
  const [noteDismissed, setNoteDismissed] = useState(false);
  const today = plan?.local_date ?? localDate(new Date(), timeZone);
  const location = me.preferences.location_label ?? me.preferences.location;
  const caption = [formatLongDate(today), location].filter(Boolean).join(" · ");

  if (insights.total_items === 0) {
    return (
      <div className="at-page">
        <section className={styles.empty}>
          <h1 className="at-title">Your shelf starts here</h1>
          <p className="at-body">Add a bottle, decant or sample and ScentIQ can start planning around it.</p>
          <Button asChild variant="outline"><Link href="/collection">Add fragrance</Link></Button>
        </section>
      </div>
    );
  }

  const chips: ContextChip[] = [];
  const weatherLabel = weatherChip(weather, today);
  if (weatherLabel) chips.push({ label: weatherLabel });
  else if (weather.status === "location_required" || weather.status === "location_unresolved") chips.push({ label: "Add your location", href: "/settings" });
  if (first?.context.occasion && calendar.status !== "not_connected") chips.push({ label: occasionLabel(first.context.occasion) });

  const events = calendar.status === "ok" ? calendar.events : [];
  const showCalendarNote = calendar.status === "not_connected" && !storedDismissal && !noteDismissed;
  const reconnect = calendar.status === "ok" && calendar.needsReconnect;
  const partner = later[0] ? selectedCandidate(later[0]).fragrance : null;
  // The researched blend belongs to the original pick; it is hidden once another is chosen.
  const blend = first?.blend && pick && pick.fragrance.id === first.fragrance.id ? first.blend : null;
  const blendLink = blend ? blendHref(blend) : null;
  const lately = latelyLine(recentWears, timeZone);

  function dismissNote() {
    setNoteDismissed(true);
    try { window.localStorage.setItem(CALENDAR_NOTE_KEY, "dismissed"); } catch { /* private mode: dismiss for this visit only */ }
  }

  const night = later[0]?.context.daypart === "night";
  return (
    <PageScene accord={pick ? accordFor(pick.fragrance) : undefined} tall>
    <div className="at-page">
      <p className={cn("at-caption", styles.dateline)}>{caption}</p>
      <div className={styles.layout}>
        <div className={styles.heroSlot}>
          {first && pick ? (
            <RecommendationHero recommendation={first} chips={chips} onPickChange={setPick} bloom />
          ) : planFailed ? (
            <section className={styles.empty}>
              <h1 className="at-title">We could not load today&apos;s pick.</h1>
              <p className="at-caption">Your weather and calendar are still here. This is usually a short delay.</p>
              <Button variant="outline" onClick={() => router.refresh()}>Try again</Button>
            </section>
          ) : (
            <section className={styles.empty}>
              <h1 className="at-title">Add an owned fragrance to receive recommendations.</h1>
              <Button asChild variant="outline"><Link href="/collection">Open collection</Link></Button>
            </section>
          )}
          {plan && plan.gaps.length > 0 ? <p className={cn("at-caption", styles.note)}>{plan.gaps.join(" ")}</p> : null}
          {showCalendarNote ? (
            <p className={cn("at-caption", styles.note, styles.dismissible)}>
              <span><Link className="at-link" href="/settings#calendar">Connect a calendar</Link> to plan around your day.</span>
              <button type="button" className={styles.dismiss} onClick={dismissNote} aria-label="Dismiss calendar suggestion"><X aria-hidden="true" /></button>
            </p>
          ) : null}
          {reconnect ? (
            <p className={cn("at-caption", styles.note, styles.warning)}>
              Your calendar needs attention. <Link href="/settings#calendar">Reconnect</Link>
            </p>
          ) : null}
        </div>

        {later.length > 0 || pick ? (
          <div className={styles.next}>
            {later.length > 0 ? (
              <section className={styles.later} aria-labelledby="later-today">
                <h2 id="later-today" className={styles.sectionTitle}>Later today</h2>
                <div className={styles.laterList}>
                  {later.map((recommendation) => <LaterCard key={recommendation.id} recommendation={recommendation} events={events} timeZone={timeZone} />)}
                </div>
              </section>
            ) : null}
            {pick ? (
              <section className={styles.later} aria-labelledby="blend-idea">
                <h2 id="blend-idea" className={styles.sectionTitle}>Try a blend</h2>
                <Link className={cn(styles.card, styles.blend)} href={blendLink ?? `/layering?a=${pick.fragrance.id}`} style={accordVars(accordFor(partner ?? pick.fragrance))}>
                  <span className={styles.blendStage} aria-hidden="true">
                    <BlendBottle className={styles.blendBottle} layers={blend ? blend.items.map((item) => ({ id: item.fragrance.id, accord: accordFor(item.fragrance), sprays: item.suggested_sprays })) : [pick.fragrance, ...(partner ? [partner] : [])].map((fragrance) => ({ id: fragrance.id, accord: accordFor(fragrance), sprays: 1 }))} />
                  </span>
                  <span className={styles.cardText}>
                    {blend ? (
                      <>
                        <span className={styles.cardName}>{`Blend ${blend.items.map((item) => item.fragrance.name).join(" + ")}`}</span>
                        <span className="at-caption">{blendSummary(blend)}</span>
                      </>
                    ) : (
                      <>
                        <span className={styles.cardName}>{partner ? `Blend ${pick.fragrance.name} with ${partner.name}` : `Start a blend with ${pick.fragrance.name}`}</span>
                        {partner ? <span className="at-caption">{night ? "For tonight" : "For later today"}</span> : null}
                      </>
                    )}
                    <span className={styles.blendGo} aria-hidden="true">Open in Blend →</span>
                  </span>
                </Link>
              </section>
            ) : null}
          </div>
        ) : null}

        {week}
        {lately ? <p className={styles.lately}><b>Lately</b> <span>{lately}</span></p> : null}
      </div>
    </div>
    </PageScene>
  );
}

function LaterCard({ recommendation, events, timeZone }: { recommendation: WearRecommendation; events: Parameters<typeof recommendationCaption>[1]; timeZone: string }) {
  const { fragrance } = selectedCandidate(recommendation);
  const [planned, setPlanned] = useState(recommendation.decision?.action === "accepted" || recommendation.decision?.action === "replaced");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  function plan() {
    startTransition(async () => {
      const result = await decideRecommendation(recommendation.id, "accepted", fragrance.id);
      if (!result.ok) { setError(result.error); toast.error(result.error); return; }
      setError(null);
      setPlanned(true);
      toast.success("Planned");
    });
  }
  return (
    <article className={styles.card}>
      <Plate fragrance={plateFragrance(fragrance)} accord={accordFor(fragrance)} className={styles.cardPlate} decorative sizes="148px" />
      <div className={styles.cardText}>
        <p className="at-caption">{recommendationCaption(recommendation, events, timeZone)}</p>
        <Link href={`/collection/${fragrance.id}`} className={styles.cardName}>{fragrance.name}</Link>
        <p className="at-caption">{fragrance.brand.name}</p>
        <Button size="sm" variant="soft" disabled={pending || planned} onClick={plan}>{planned ? "Planned" : pending ? "Planning…" : "Plan it"}</Button>
        {error ? <p className="at-error" role="alert">{error}</p> : null}
      </div>
    </article>
  );
}

/** Route-level loading shape: the pick in its alcove, then the week's shelf. */
export function TodaySkeleton() {
  return (
    <PageScene tall>
    <div className="at-page" aria-busy="true">
      <span className="sr-only" role="status">Loading your day</span>
      <span className={cn("at-skeleton", styles.dateline)} style={{ width: 220, height: 14 }} />
      <div className={styles.layout}>
        <HeroSkeleton />
        <WeekGlanceSkeleton />
      </div>
    </div>
    </PageScene>
  );
}
