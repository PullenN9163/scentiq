// Atelier fixture views. Rendered by main.tsx with deterministic stub data.
import {CUTOUTS} from "./cutouts";
import {useEffect, useState, type ReactNode} from "react";
import {Button, Chip, FragranceCard, FragranceRow, Plate, Sheet} from "@/components/atelier";
import {accordFor} from "@/lib/accord";
import {demoSummaries, demoView} from "./demo";
import {toast} from "sonner";
import type {CollectionItem, CostAnalysis, CostEntry, FragranceDetail, FragranceSummary, Me, NoteStage, Occasion, ShopOffer, WearLogEntry} from "@/types/api";
import type {LayeringStackSuggestion} from "@/types/layering";
import {FragranceContent, FragranceSkeleton} from "@/features/fragrance/fragrance-content";
import {FragranceSheetFrame} from "@/features/fragrance/fragrance-sheet-frame";
import {FragranceListProvider} from "@/features/fragrance/fragrance-list-context";
import {LayersWellWith} from "@/features/fragrance/layers-well-with";
import type {AgentCard} from "@/features/agent/stream";
import {AskPage} from "@/features/ask/ask-page";
import type {AgentMessage, AgentThreadDetail} from "@/types/agent";
import {useAsk} from "@/features/ask/ask-provider";
import {CollectionAtelier} from "@/features/collection-atelier/collection-atelier";
import {WeekView} from "@/features/week-atelier/week-view";
import {DiscoverAtelier, DiscoverSkeleton} from "@/features/discover-atelier/discover-atelier";
import {discoverFixture} from "./discover";
import {TasteView} from "@/features/taste/taste-view";
import {SettingsAtelier} from "@/features/settings-atelier/settings-atelier";
import {AtelierEmptyPage, AtelierUnavailable} from "@/components/atelier/states";
import type {SavedLayeringStack} from "@/types/layering";
import type {WearPlan, WearRecommendation} from "@/types/wear-intelligence";
import type {WeatherResult} from "@/lib/weather";
import type {CalendarResult} from "@/lib/calendar";
import {collectionInsights} from "@/test/catalog-fixtures";
import {TodaySkeleton, TodayView} from "@/features/today/today-view";
import {WeekGlance} from "@/features/today/week-glance";
import {BlendStudio} from "@/features/blend/blend-studio";
import {blendStartFromQuery, shelfOrder, type BlendQuery} from "@/features/blend/blend-start";
import type {BlendAnalysis, LayeringGoal, LayeringTuneResponse, StackMode} from "@/types/layering";

declare global {
  // Answers for the layering server actions the Blend studio calls; set by the blend fixture view.
  var __scentiqFixtures: Record<string, (...args: unknown[]) => Promise<unknown>> | undefined;
}

/** Views that render with the Atelier tokens (data-atelier on the root). */
export const ATELIER_VIEWS = new Set(["primitives", "blend", "landing-atelier", "sign-in-atelier", "sign-up-atelier"]);

/** Page views rendered inside the Atelier shell. */
export const ATELIER_PAGE_VIEWS = new Set<string>(["today-atelier", "today-loading", "sheet", "fragrance", "ask", "agent-atelier", "collection-atelier", "blends", "week-atelier", "discover-atelier", "discover-atelier-error", "discover-loading", "insights-atelier", "settings-atelier"]);

/** A stand-in product photo: a bottle on a white studio background. */
export function bottlePhoto(glass = "#e9e2d8", cap = "#2b2622") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 375 500"><rect width="375" height="500" fill="#ffffff"/><rect x="157" y="92" width="61" height="58" rx="6" fill="${cap}"/><rect x="171" y="146" width="33" height="22" fill="#b9b1a6"/><rect x="112" y="166" width="151" height="250" rx="18" fill="${glass}" stroke="#b9b1a6" stroke-width="3"/><rect x="134" y="250" width="107" height="70" rx="4" fill="#ffffff" opacity=".85"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}


/** A varied shelf for Atelier views: different accords, some without photos. */
export function atelierFragrances(base: FragranceSummary[]): FragranceSummary[] {
  const [first] = base;
  const make = (id: string, name: string, house: string, accords: string[], photo: string | null): FragranceSummary => ({...first, id, name, brand: {...first.brand, id: `${id}-house`, name: house}, top_accords: accords, olfactory_family: accords[0] ?? null, image_url: photo});
  return [
    {...base[0], top_accords: ["Musky", "Woody", "Fresh"], image_url: bottlePhoto()},
    make("44444444-4444-4444-8444-444444444444", "By the Fireplace", "Maison Margiela", ["Amber", "Smoky"], bottlePhoto("#c98a4b", "#3b2a1c")),
    make("55555555-5555-4555-8555-555555555555", "Silver Mountain Water", "Creed", ["Fresh", "Citrus"], bottlePhoto("#dfe7ea", "#9aa3a8")),
    make("66666666-6666-4666-8666-666666666666", "MYSLF Le Parfum", "Yves Saint Laurent", ["Floral", "Woody"], bottlePhoto("#f1ece6", "#1d1d1d")),
    {...base[1], top_accords: ["Woody", "Spicy"], image_url: null},
    make("77777777-7777-4777-8777-777777777777", "Dumont Nitro White", "Dumont", [], null),
    {...base[2], top_accords: ["Aquatic", "Woody"], image_url: bottlePhoto("#cfdbe4", "#2c3e50")},
  ].map(fragrance => ({...fragrance, olfactory_family: fragrance.top_accords[0] ?? null}));
}

/** Test machines draw 3D on the processor, which the app declines; `&software` keeps its answer. */
export function allowSoftware3d() {
  const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, options?: object) => unknown;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
    return real.call(this, kind, kind.startsWith("webgl") ? {...options, failIfMajorPerformanceCaveat: false} : options);
  } as typeof HTMLCanvasElement.prototype.getContext;
  const extension = WebGL2RenderingContext.prototype.getExtension as (this: WebGL2RenderingContext, name: string) => unknown;
  WebGL2RenderingContext.prototype.getExtension = function (this: WebGL2RenderingContext, name: string) {
    return name === "WEBGL_debug_renderer_info" ? null : extension.call(this, name);
  } as typeof WebGL2RenderingContext.prototype.getExtension;
}

/** Mirrors the root layout: tokens on, and the two type faces from Google Fonts. */
export function enableAtelier() {
  document.documentElement.dataset.atelier = "true";
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500&family=Figtree:wght@400;500;600&display=swap";
  document.head.append(link);
  document.documentElement.style.setProperty("--font-fraunces", "\"Fraunces\"");
  document.documentElement.style.setProperty("--font-figtree", "\"Figtree\"");
}

function PrimitivesView({fragrances}: {fragrances: FragranceSummary[]}) {
  const [sheet, setSheet] = useState(false);
  const [pressed, setPressed] = useState(["Woody"]);
  const plate = (fragrance: FragranceSummary) => ({id: fragrance.id, name: fragrance.name, brand: fragrance.brand.name, imageUrl: fragrance.image_url});
  return <main className="at-page" style={{display: "grid", gap: 32}}>
    <h1 className="at-display-lg">Primitives</h1>
    <div style={{display: "flex", gap: 8, flexWrap: "wrap"}}>
      <Button>Wear it</Button><Button variant="soft">Not today</Button><Button variant="text">Not for me</Button><Button variant="outline">Add fragrance</Button><Button variant="danger">Delete</Button><Button size="sm" variant="soft">Plan it</Button><Button disabled>Saving…</Button>
    </div>
    <div style={{display: "flex", gap: 8, flexWrap: "wrap"}}>
      <Chip>45°F cloudy</Chip><Chip variant="note">Cedar</Chip>
      {["Woody", "Fresh", "Amber"].map(label => <Chip key={label} variant="choice" pressed={pressed.includes(label)} onClick={() => setPressed(value => value.includes(label) ? value.filter(item => item !== label) : [...value, label])}>{label}</Chip>)}
    </div>
    <div style={{display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(168px, 1fr))", gap: 20}}>
      {fragrances.map((fragrance, index) => <FragranceCard key={fragrance.id} fragrance={plate(fragrance)} accord={accordFor(fragrance)} href={`/collection/${fragrance.id}`} status={index === 1 ? "Nearly empty" : null} actions={[{label: "Wear it", onSelect: () => toast.success("Wear logged")}, {label: "Layer it", href: `/layering?a=${fragrance.id}`}]}/>)}
    </div>
    <div style={{maxWidth: 480}}>
      {fragrances.map(fragrance => <FragranceRow key={fragrance.id} fragrance={plate(fragrance)} accord={accordFor(fragrance)} caption="Mon · office" href={`/collection/${fragrance.id}`} trailing={<span className="at-caption">41° rain</span>}/>)}
    </div>
    <div style={{display: "flex", gap: 12, flexWrap: "wrap"}}>{fragrances.map(fragrance => <Plate key={fragrance.id} fragrance={plate(fragrance)} accord={accordFor(fragrance)} style={{width: 120, height: 150}}/>)}</div>
    <div><Button variant="outline" onClick={() => setSheet(true)}>Open sheet</Button><Button variant="soft" onClick={() => toast.success("Saved: wore Another 13")}>Show toast</Button></div>
    <Sheet open={sheet} onOpenChange={setSheet} title="Why this" footer={<Button>Done</Button>}><p className="at-body">A clean musk that stays close for a cool, cloudy work day.</p></Sheet>
  </main>;
}

export function atelierView(view: string, fragrances: FragranceSummary[], params: URLSearchParams = new URLSearchParams()): ReactNode | null {
  if (params.has("demo") && !["blend", "agent-atelier", "ask"].includes(view)) return demoView(view, fragrances[0]);
  const known = params.has("demo") ? demoSummaries(fragrances[0]) : atelierFragrances(fragrances);
  // `cutouts` gives every fragrance a catalog photo, and so its cut-out; `nophoto` takes the first one's photo away.
  const shelf = known.map((fragrance, index) => ({...fragrance, ...(params.has("cutouts") && CUTOUTS[index % CUTOUTS.length]), ...(!index && params.has("nophoto") && {image_url: null, cutout_foot: null})}));
  if (params.has("unavailable")) return <AtelierUnavailable retry={<Button variant="outline">Try again</Button>}/>;
  if (params.has("nothing")) return <AtelierEmptyPage title="Your shelf starts here" action={<Button variant="outline">Add fragrance</Button>}>Add what you own and ScentIQ can describe your taste.</AtelierEmptyPage>;
  switch (view) {
    case "primitives": return <PrimitivesView fragrances={shelf}/>;
    case "today-atelier": return todayFixture(shelf, params);
    case "today-loading": return <TodaySkeleton/>;
    case "sheet": return <>{todayFixture(shelf, params)}<FragranceListProvider><FragranceSheetFrame id={shelf[0].id} title={shelf[0].name} fullHref={`/collection/${shelf[0].id}`}>{fragranceFixture(shelf, params, "sheet")}</FragranceSheetFrame></FragranceListProvider></>;
    case "fragrance": return fragranceFixture(shelf, params, "page");
    case "fragrance-loading": return <FragranceSkeleton variant="page"/>;
    case "ask": stubAdvisor(shelf); return <>{todayFixture(shelf, params)}<OpenAskOnMount/></>;
    case "agent-atelier": stubAdvisor(shelf); return <AskPage chatId={params.has("chat") ? "cccccccc-0000-4000-8000-000000000000" : null}/>;
    case "blend": return blendFixture(shelf, params);
    case "collection-atelier": return collectionFixture(shelf, params, "shelf");
    case "blends": return collectionFixture(shelf, params, "blends");
    case "week-atelier": return weekFixture(shelf, params);
    case "discover-atelier": return discoverFixture(shelf, params);
    case "discover-atelier-error": return <DiscoverAtelier results={[]} recommendationError="Your recommendations could not be loaded. You can still search the catalog or retry."/>;
    case "discover-loading": return <DiscoverSkeleton/>;
    case "insights-atelier": return tasteFixture(shelf, params);
    case "settings-atelier": return <SettingsAtelier me={{id: "fixture-member", display_name: "Alex", email: "alex@example.com", created_at: "2026-10-13T12:00:00Z", lifecycle_state: "active", preferences: {liked_notes: ["Cedar", "Bergamot"], disliked_notes: ["Oud"], liked_accords: ["Woody"], liked_families: ["Fresh"], variety_preference: "balanced", calendar_ai_titles_enabled: false, location: "Philadelphia", location_label: "Philadelphia, PA", maximum_sprays: 4, temperature_unit: "fahrenheit", timezone: "America/New_York", preferred_season: null, preferred_occasion: "work", preferred_projection: null, preferred_longevity: null}}} calendarProviders={[{provider: "google", available: true}, {provider: "microsoft", available: true}]} calendarConnections={[]} initialSection={(params.get("section") as "taste" | null) ?? null}/>;
    default: return null;
  }
}

const FIXTURE_DAY = "2026-11-14";
function addDays(date: string, days: number) { const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10); }

export function fixtureRecommendation(fragrance: FragranceSummary, overrides: Partial<WearRecommendation> & {date?: string; daypart?: "day" | "night"; occasion?: Occasion | null} = {}): WearRecommendation {
  const {date = FIXTURE_DAY, daypart = "day", occasion = "work", ...rest} = overrides;
  return {
    id: `rec-${fragrance.id}-${date}-${daypart}`, context_key: `${daypart}:${date}`, recommended_for: `${date}T12:00:00Z`, generation_mode: "baseline", options_exhausted: false, remaining_options: 3, algorithm_version: "wear-v2",
    context: {context_key: `${daypart}:${date}`, recommended_for: `${date}T12:00:00Z`, local_date: date, timezone: "America/New_York", daypart, season: "fall", occasion, high_celsius: 7, condition: "cloudy", source: "day", weather_resolution: "daily", weather_stale: false} as WearRecommendation["context"],
    fragrance, score: 80, evidence_coverage: .7, recommended_sprays: 3, score_components: {occasion: 12.5, weather: 10, season: 15, rotation: 10},
    reasons: ["Clean musk that stays close for a cool, cloudy work day", "Not worn in 12 days", "It fits what you rate highly"], warnings: [], alternatives: [], decision: null,
    ...rest,
  };
}

function todayFixture(shelf: FragranceSummary[], params: URLSearchParams) {
  const me: Me = {id: "fixture-member", display_name: "Alex", email: "alex@example.com", created_at: "2026-10-13T12:00:00Z", lifecycle_state: "active", preferences: {location: "Philadelphia", location_label: "Philadelphia", maximum_sprays: 4, temperature_unit: "fahrenheit", timezone: "America/New_York", preferred_season: null, preferred_occasion: null, preferred_projection: null, preferred_longevity: null}};
  const recs = [fixtureRecommendation(shelf[0], {options_exhausted: params.has("exhausted")})];
  if (!params.has("single")) recs.push(fixtureRecommendation(shelf[1], {daypart: "night", occasion: "dinner", reasons: ["A warmer choice for dinner"]}));
  const plan: WearPlan = {local_date: FIXTURE_DAY, timezone: "America/New_York", gaps: params.has("gaps") ? ["Nothing in your collection suits a formal dinner tonight."] : [], recommendations: params.has("norecs") ? [] : recs};
  const week: WearPlan = {local_date: FIXTURE_DAY, timezone: "America/New_York", gaps: [], recommendations: Array.from({length: 6}, (_, index) => fixtureRecommendation(shelf[(index + 2) % shelf.length], {date: addDays(FIXTURE_DAY, index + 1), occasion: index % 2 ? "work" : null}))};
  const weather: WeatherResult = params.has("nolocation") ? {status: "location_required"} : {status: "ok", forecast: {location_label: "Philadelphia", timezone: "America/New_York", temperature_unit: "fahrenheit", fetched_at: "2026-11-14T08:00:00Z", stale: false, days: [{date: FIXTURE_DAY, condition: "cloudy", high_celsius: 7.2, low_celsius: 2, precipitation_probability: .1, humidity: null}]}};
  const calendar: CalendarResult = params.has("nocal") ? {status: "not_connected"} : {status: "ok", events: [], needsReconnect: params.has("reconnect")};
  const wears: WearLogEntry[] = shelf.slice(3, 6).map((fragrance, index) => ({id: `w${index}`, collection_item_id: `c${index}`, fragrance_id: fragrance.id, fragrance_name: fragrance.name, brand_name: fragrance.brand.name, worn_at: `2026-10-2${2 - index}T14:00:00Z`, sprays: 3, occasion: null, setting: null, notes: null}));
  return <TodayView plan={plan} me={me} insights={collectionInsights({total_items: params.has("empty") ? 0 : 26})} recentWears={wears} weather={weather} calendar={calendar} timeZone="America/New_York" week={<WeekGlance plan={params.has("noweek") ? null : week} today={FIXTURE_DAY} unit="fahrenheit"/>}/>;
}

const SHOP_OFFERS: ShopOffer[] = ([["Jomashop", 50, 142], ["FragranceNet", 100, 198.99], ["Neiman Marcus", 100, 240], ["Saks Fifth Avenue", 100, 240], ["Bloomingdale's", 100, 245], ["Nordstrom", 100, 245], ["Bergdorf Goodman", 100, 252], ["Le Labo", 100, 310], ["Sephora", 15, 92]] as const)
  .map(([shop, size_ml, price], index) => ({shop, size_ml, price: price.toFixed(2), price_per_ml: (price / size_ml).toFixed(2), url: index % 3 ? "https://shop.example/bottle" : null, seen_at: "2026-12-20T07:20:00Z"}));

function fragranceFixture(shelf: FragranceSummary[], params: URLSearchParams, variant: "sheet" | "page") {
  const base = shelf[0] as FragranceDetail;
  const fragrance: FragranceDetail = {
    ...base,
    description: params.has("sparse") ? null : "Clean musk and ambroxan. Close, long-lasting, easy to wear.",
    concentration: "Eau de Parfum",
    notes: params.has("sparse") ? [] : [["Pear", "top"], ["Citrus", "top"], ["Jasmine", "middle"], ["Moss", "middle"], ["Ambroxan", "base"], ["Musk", "base"], ["Cedar", "base"]].map(([name, stage]) => ({id: name, name, slug: name.toLowerCase(), stage: stage as NoteStage, weight: null})),
    accords: params.has("sparse") ? [] : [{id: "a1", name: "Musky", slug: "musky", weight: .55}, {id: "a2", name: "Woody", slug: "woody", weight: .25}, {id: "a3", name: "Fresh", slug: "fresh", weight: .2}],
    perfumers: [{id: "p", name: "Frank Voelkl", slug: "frank-voelkl"}],
    similar: params.has("sparse") ? [] : shelf.slice(1, 6),
    sources: [{source: "Fragrantica", url: null}],
    offers: params.has("sparse") ? [] : SHOP_OFFERS,
    prices_checked_at: "2026-12-20T07:20:00Z",
    seasons: params.has("sparse") ? [] : [{season: "spring", weight: .83}, {season: "summer", weight: .52}, {season: "fall", weight: 1}, {season: "winter", weight: .92}],
    community: params.has("sparse") ? null : {longevity_average: 3.86, longevity_votes: 4182, sillage_average: 2.31, sillage_votes: 4460, price_value_average: 2.6, price_value_votes: 3105, have_count: 9120, had_count: 1800, want_count: 7300, perceived_female: 310, perceived_female_leaning: 520, perceived_unisex: 2740, perceived_male_leaning: 410, perceived_male: 190, day_votes: 5210, night_votes: 3120, voters: 9800, captured_at: null},
  };
  const status = params.get("status");
  const item: CollectionItem | null = status === "none" ? null : {id: "owned-0", fragrance, ownership_type: "bottle", status: (status as CollectionItem["status"]) ?? "owned", bottle_size_ml: 100, remaining_ml: 60, user_rating: 4, purchase_price: "120", purchase_date: null, custom_longevity: null, custom_projection: null};
  const wears: WearLogEntry[] = params.has("sparse") ? [] : [2, 12, 30, 61].map((days, index) => ({id: `fw${index}`, collection_item_id: "owned-0", fragrance_id: fragrance.id, fragrance_name: fragrance.name, brand_name: fragrance.brand.name, worn_at: new Date(Date.now() - days * 864e5).toISOString(), sprays: 3, occasion: null, setting: null, notes: null}));
  const suggestions = [1, 2, 4].map((index) => ({items: [{fragrance, role: "anchor", application_order: 1, suggested_sprays: 2}, {fragrance: shelf[index], role: "accent", application_order: 2, suggested_sprays: 1}], mode: "balanced", score: .8 - index * .05, score_percent: 94 - index * 5, verdict: index === 1 ? "Strong fit" : "Promising blend", reasons: [index === 1 ? "Cedar runs through both, so one leads into the other." : "Its spice gives the clean musk something to push against."]})) as unknown as LayeringStackSuggestion[];
  return <FragranceContent data={{fragrance, collection_item: item, recent_wears: wears}} variant={variant} back={variant === "page" ? {href: "/collection", label: "Collection"} : undefined} layersWell={params.has("sparse") ? null : <LayersWellWith anchorId={fragrance.id} suggestions={suggestions} heading={variant === "page" ? "h2" : "h3"}/>}/>;
}

/** Opens the Ask panel once, as the Ask button would. */
function OpenAskOnMount() {
  const ask = useAsk();
  useEffect(() => { const timer = setTimeout(() => ask(null), 50); return () => clearTimeout(timer); }, [ask]);
  return null;
}

/**
 * Scentinel without the API: saved chats kept in memory, and answers streamed a few words at a time.
 * Options: chat (open a saved one), chats=none, fast, error, general, down (no model).
 */
function stubAdvisor(shelf: FragranceSummary[], params = new URLSearchParams(location.search)) {
  const id = (index: number) => `cccccccc-0000-4000-8000-${String(index).padStart(12, "0")}`;
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const recommendation = {...fixtureRecommendation(shelf[0], {reasons: ["Clean musk that stays close for a cool, cloudy work day", "Not worn in 12 days"]}), alternatives: [{fragrance: shelf[2]}, {fragrance: shelf[3]}]};
  const plan = {recommendations: Array.from({length: 7}, (_, index) => fixtureRecommendation(shelf[index % shelf.length], {date: addDays(FIXTURE_DAY, index), occasion: index === 1 ? "dinner" : index > 4 ? null : "work"})), gaps: []};
  const stack = {mode: "balanced", goal: "warmer", score: .82, verdict: "Strong fit", reasons: ["Shared woods carry the smoke into the musk"], items: [{fragrance: shelf[0], role: "anchor", application_order: 1, suggested_sprays: 2}, {fragrance: shelf[1], role: "accent", application_order: 2, suggested_sprays: 1}]};
  const neglected = shelf.slice(2, 5).map((fragrance, index) => ({fragrance_id: fragrance.id, fragrance_name: fragrance.name, brand_name: fragrance.brand.name, wear_count: index, last_worn_at: index ? "2026-10-01T12:00:00Z" : null}));
  type Reply = {steps: {tool: string; label: string; detail: string}[]; text: string; cards: AgentCard[]; suggestions: string[]};
  const reply = (question: string): Reply => {
    if (params.has("general")) return {steps: [], text: "Eau de parfum carries **more aromatic oil** than eau de toilette, so it usually lasts longer and sits closer.\n\n- EDT: brighter, about 3 to 5 hours\n- EDP: rounder, about 5 to 8 hours\n- Extrait: densest of all", cards: [], suggestions: ["Which of mine are extraits?"]};
    if (/week/i.test(question)) return {steps: [{tool: "get_week_plan", label: "Planning your week…", detail: "7 days"}], text: `Your week leans light, with **${shelf[1].name}** saved for dinner.`, cards: [{kind: "week", data: plan}], suggestions: ["Which day is the hardest to dress for?"]};
    if (/blend|layer/i.test(question)) return {steps: [{tool: "get_layering_suggestions", label: "Comparing blends from your shelf…", detail: "3 blends"}], text: `Start with **${shelf[0].name}**, then one spray of **${shelf[1].name}** for warmth.`, cards: [{kind: "layering", data: [stack, {...stack, score: .74, verdict: "Good fit", items: [stack.items[0], {...stack.items[1], fragrance: shelf[4]}]}]}], suggestions: ["Make it fresher", "Make it last longer"]};
    if (/not wearing|neglect/i.test(question)) return {steps: [{tool: "get_neglected_fragrances", label: "Comparing your rotation…", detail: "3 bottles"}], text: `**${shelf[2].name}** has waited longest.`, cards: [{kind: "insights", data: neglected}], suggestions: ["Work one into my week"]};
    if (/new|buy|missing/i.test(question)) return {steps: [{tool: "get_discover_recommendations", label: "Looking for collection gaps…", detail: "6 suggestions"}], text: "These would round out a shelf that leans woody.", cards: [{kind: "discover", data: shelf.slice(1, 7).map((fragrance) => ({fragrance, reasons: ["Adds a brighter side"]}))}], suggestions: []};
    return {steps: [{tool: "get_today_recommendations", label: "Checking today's weather and plans…", detail: "Cloudy, work"}, {tool: "get_recent_wears", label: "Checking recent wears…", detail: "5 wears"}], text: `Wear **${shelf[0].name}**. It is cool and cloudy with a work day ahead, and clean musk stays close without crowding anyone.\n\nYou have not worn it in 12 days, so it will feel fresh again. If you want something warmer for the evening, bring **${shelf[1].name}**.`, cards: [{kind: "recommendation", data: recommendation}], suggestions: [`What could I layer with ${shelf[0].name}?`, "Plan the rest of my week"]};
  };
  const chats = new Map<string, AgentThreadDetail>();
  let next = 100;
  const message = (role: "user" | "assistant", content: string, rest: Partial<AgentMessage> = {}): AgentMessage => ({id: id(next++), role, content, cards: [], steps: [], suggestions: [], status: "complete", grounded: true, created_at: ago(0), ...rest});
  const exchange = (question: string) => { const {text, ...rest} = reply(question); return [message("user", question), message("assistant", text, {...rest, grounded: rest.steps.length > 0})]; };
  if (params.get("chats") !== "none") {
    const saved: [string, number, string[]][] = [["What should I wear today?", 0, ["What should I wear today?", "Suggest a blend from my shelf"]], ["Plan my week", 1, ["Plan my week"]], ["What am I not wearing?", 3, ["What am I not wearing?"]], ["Something new for a cold wedding in the mountains next January", 20, ["Something new for a cold wedding"]]];
    saved.forEach(([title, days, questions], index) => chats.set(id(index), {id: id(index), title, updated_at: ago(days), messages: questions.flatMap(exchange)}));
  }
  const summary = ({id: chat, title, updated_at}: AgentThreadDetail) => ({id: chat, title, updated_at});
  const missing = {ok: false, error: "This chat has been deleted.", missing: true};
  globalThis.__scentiqFixtures = {
    getAgentThreads: async () => ({ok: true, data: [...chats.values()].map(summary).sort((a, b) => b.updated_at.localeCompare(a.updated_at))}),
    getAgentThread: async (...args: unknown[]) => { const chat = chats.get(args[0] as string); return chat ? {ok: true, data: structuredClone(chat)} : missing; },
    getAgentStarters: async () => ({ok: true, data: [["What suits a cold day?", "What should I wear today? It looks like a cold day."], ["Plan my week", "Plan my week for me"], [`Bring back ${shelf[2].name}`, `I have not worn ${shelf[2].name} in a while. When would it suit me?`], [`Blend with ${shelf[0].name}`, `What on my shelf can I layer with ${shelf[0].name}?`]].map(([label, question]) => ({label, question}))}),
    renameAgentThread: async (...args: unknown[]) => { const chat = chats.get(args[0] as string); if (!chat) return missing; chat.title = args[1] as string; return {ok: true, data: summary(chat)}; },
    deleteAgentThread: async (...args: unknown[]) => { chats.delete(args[0] as string); return {ok: true, data: null}; },
    deleteAllAgentThreads: async () => { chats.clear(); return {ok: true, data: null}; },
  };
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (!String(input).includes("/api/agent/chat")) return original(input, init);
    if (params.has("error")) return new Response("{}", {status: 503});
    const body = JSON.parse(String(init?.body)) as {message: string; thread_id?: string; replace_message_id?: string};
    const chat = chats.get(body.thread_id ?? "") ?? {id: id(next++), title: body.message.slice(0, 60), updated_at: ago(0), messages: []};
    chats.set(chat.id, chat);
    chat.updated_at = ago(0);
    const cut = chat.messages.findIndex((entry) => entry.id === body.replace_message_id);
    if (cut >= 0) chat.messages.splice(cut);
    const [question, answer] = exchange(body.message);
    chat.messages.push(question, answer);
    const down = params.has("down");
    const events: unknown[] = [
      {type: "thread", thread: summary(chat), user_message_id: question.id, message_id: answer.id},
      ...(down ? [{type: "fallback", label: "Scentinel's AI is unavailable right now, so this answer comes straight from ScentIQ's own engine."}] : []),
      ...answer.steps.flatMap(({tool, label, detail}) => [{type: "tool_started", tool, label}, {type: "tool_finished", tool, detail}]),
      ...answer.content.split(/(?<= )/).map((delta) => ({type: "text_delta", delta})),
      ...answer.cards.map((card) => ({type: "card", card})),
      {type: "suggestions", items: answer.suggestions}, {type: "done", grounded: answer.grounded},
    ];
    const pace = params.has("fast") ? 0 : 1;
    return new Response(new ReadableStream({
      async start(controller) {
        const stopped = () => controller.error(new DOMException("Stopped", "AbortError"));
        for (const event of events) {
          await new Promise((resolve) => setTimeout(resolve, pace * ((event as {type: string}).type === "tool_started" ? 700 : 30)));
          if (init?.signal?.aborted) return stopped();
          controller.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
        }
        controller.close();
      },
    }), {status: 200});
  };
}

function collectionFixture(shelf: FragranceSummary[], params: URLSearchParams, segment: "shelf" | "blends") {
  const many = [...shelf, ...shelf.map((fragrance, index) => ({...fragrance, id: `${fragrance.id.slice(0, -2)}9${index}`, name: `${fragrance.name} Intense`}))];
  const items: CollectionItem[] = params.has("empty") ? [] : many.map((fragrance, index) => ({id: `c-${index}`, fragrance, ownership_type: index % 4 === 3 ? "sample" : "bottle", status: index === 9 ? "finished" : index >= 11 ? "wishlist" : "owned", bottle_size_ml: index === 8 ? null : [100, 50, 100, 10, 75][index % 5], remaining_ml: index === 2 ? 6 : index === 8 ? null : Math.round([100, 50, 100, 10, 75][index % 5] * [.72, .94, .4, .6, .23, .55][index % 6]), user_rating: index % 3 === 0 ? null : 5 - (index % 5), purchase_price: null, purchase_date: null, custom_longevity: null, custom_projection: null, wear_count: index === 7 ? 0 : (index * 7) % 23, last_worn_at: index === 7 || index % 7 === 0 ? null : new Date(Date.now() - [1, 4, 12, 26, 48, 75, 190][index % 7] * 864e5).toISOString(), best_season: index === 6 ? null : (["winter", "fall", "spring", "summer"] as const)[index % 4]}));
  const stack = (id: string, name: string, picks: number[], sprays: number[], wears: number, rating: number | null) => ({id, name, notes: null, wear_count: wears, average_rating: rating, last_worn_at: null, created_at: "2026-11-01T00:00:00Z", suggestion: {items: picks.map((pick, index) => ({fragrance: shelf[pick], role: index ? "accent" : "anchor", application_order: index + 1, suggested_sprays: sprays[index]})), mode: "balanced"}}) as unknown as SavedLayeringStack;
  const saved = params.has("empty") ? [] : [stack("aaaaaaaa-0000-4000-8000-000000000001", "Amber Dusk", [0, 1], [2, 1], 3, 4.5), stack("aaaaaaaa-0000-4000-8000-000000000002", "Green Rain", [2, 6, 3], [1, 2, 1], 1, null), stack("aaaaaaaa-0000-4000-8000-000000000003", "Velvet Noon", [3, 4], [1, 1], 0, null)];
  return <CollectionAtelier items={items} catalog={shelf} tasteAccords={[{label: "Woody", count: 18, share: .375}, {label: "Fresh", count: 12, share: .25}, {label: "Amber", count: 8, share: .167}, {label: "Floral", count: 6, share: .125}, {label: "Spicy", count: 4, share: .083}]} saved={saved} initialSegment={segment}/>;
}

function weekFixture(shelf: FragranceSummary[], params: URLSearchParams) {
  const conditions = ["cloudy", "clear", "rain", "partly_cloudy", "clear", "cloudy", "rain"] as const;
  const recs = Array.from({length: 5}, (_, index) => fixtureRecommendation(shelf[[0, 2, 1, 3, 6][index]], {date: addDays(FIXTURE_DAY, index), occasion: index === 1 ? null : "work", alternatives: index === 0 ? [{fragrance: shelf[1], score: 74, evidence_coverage: .6, recommended_sprays: 2, score_components: {}, reasons: ["Warmer for the evening"], warnings: []}, {fragrance: shelf[6], score: 70, evidence_coverage: .5, recommended_sprays: 3, score_components: {}, reasons: ["Fresh and green"], warnings: []}] : []}));
  const plan: WearPlan = {local_date: FIXTURE_DAY, timezone: "America/New_York", gaps: [], recommendations: recs};
  const forecast = conditions.map((condition, index) => ({date: addDays(FIXTURE_DAY, index), condition, high_celsius: [7, 9, 5, 6.5, 10, 8, 6][index], low_celsius: 2, precipitation_probability: .2, humidity: null}));
  const event = (id: string, title: string, hour: number, occasion: Occasion, day = 0) => ({id, title, starts_at: `${addDays(FIXTURE_DAY, day)}T${String(hour + 5).padStart(2, "0")}:00:00Z`, ends_at: `${addDays(FIXTURE_DAY, day)}T${String(hour + 6).padStart(2, "0")}:00:00Z`, is_all_day: false, location_label: null, occasion, formality: null, is_hidden: false, calendar_name: "Work", provider: "google" as const});
  const calendar: CalendarResult = params.has("nocal") ? {status: "not_connected"} : {status: "ok", needsReconnect: params.has("reconnect"), events: [event("e1", "Team standup", 9, "work"), event("e2", "Lunch with Priya", 12, "casual"), event("e3", "Dinner at Zahav", 19, "dinner"), event("e4", "Office", 9, "work", 2), event("e5", "Client review", 14, "work", 2)]};
  return <WeekView plan={plan} calendar={calendar} forecast={forecast} location="Philadelphia" timeZone="America/New_York" unit="fahrenheit" emptyCollection={params.has("empty")}/>;
}

/** Two bottles with the price paid, one gift, one with neither price, and the rest estimated from a shop. */
function costsFixture(owned: CollectionItem[]): CostAnalysis {
  const shops = ["FragranceNet", "Jomashop", "Sephora"];
  const entries: CostEntry[] = owned.map((item, index) => {
    const today = index === 3 ? null : 62 + index * 31;
    const paid = index === 0 ? 120 : index === 1 ? 0 : index === 4 ? 285.5 : null;
    const cost = paid ?? today;
    return {collection_item_id: item.id, fragrance_id: item.fragrance.id, fragrance_name: item.fragrance.name, brand_name: item.fragrance.brand.name, size_ml: 100, cost: cost?.toFixed(2) ?? null, estimated: paid === null && today !== null, per_ml: cost === null ? null : (cost / 100).toFixed(2), price_today: today?.toFixed(2) ?? null, shop: today === null ? null : shops[index % 3], value_left: today === null ? null : (today * .6).toFixed(2)};
  }).sort((a, b) => Number(b.cost ?? -1) - Number(a.cost ?? -1));
  const total = (picked: CostEntry[], key: "cost" | "price_today" | "value_left") => ({total: picked.reduce((sum, entry) => sum + Number(entry[key] ?? 0), 0).toFixed(2), bottles: picked.filter(entry => entry[key] !== null).length});
  const spent = entries.filter(entry => Number(entry.cost) > 0);
  const by = (label: (entry: CostEntry) => string) => [...new Set(spent.map(label))].map(name => ({label: name, ...total(spent.filter(entry => label(entry) === name), "cost")})).sort((a, b) => Number(b.total) - Number(a.total));
  const accordOf = new Map(owned.map(item => [item.fragrance.id, item.fragrance.top_accords[0]]));
  const cost = total(entries, "cost");
  return {bottles: entries.length, paid: total(entries.filter(entry => !entry.estimated), "cost"), estimated: total(entries.filter(entry => entry.estimated), "cost"), cost, today: total(entries, "price_today"), left: total(entries, "value_left"), average_per_bottle: (Number(cost.total) / Math.max(1, cost.bottles)).toFixed(2), average_per_ml: (Number(cost.total) / Math.max(1, cost.bottles * 100)).toFixed(2), by_house: by(entry => entry.brand_name), by_accord: by(entry => accordOf.get(entry.fragrance_id) ?? "Other"), entries};
}

function tasteFixture(shelf: FragranceSummary[], params: URLSearchParams) {
  const owned: CollectionItem[] = shelf.map((fragrance, index) => ({id: `t-${index}`, fragrance, ownership_type: "bottle", status: "owned", bottle_size_ml: 100, remaining_ml: 60, user_rating: 4, purchase_price: index === 0 ? "120" : null, purchase_date: null, custom_longevity: null, custom_projection: null}));
  const entry = (index: number, wears: number, lastDays: number | null) => ({collection_item_id: owned[index].id, fragrance_id: shelf[index].id, fragrance_name: shelf[index].name, brand_name: shelf[index].brand.name, wear_count: wears, last_worn_at: lastDays === null ? null : new Date(Date.now() - lastDays * 864e5).toISOString(), user_rating: 4});
  const insights = collectionInsights({
    total_items: 26, owned_items: 22, total_wears: params.has("nowears") ? 0 : 42, wears_last_30_days: 12, distinct_fragrances_worn: 9, priced_items: 1, unclassified_items: params.has("unclassified") ? 26 : 2,
    accords: [{label: "Woody", count: 18, share: .38}, {label: "Fresh", count: 12, share: .25}, {label: "Amber", count: 8, share: .17}, {label: "Floral", count: 6, share: .13}, {label: "Green", count: 3, share: .07}],
    most_worn: [entry(0, 22, 2), entry(4, 12, 5), entry(6, 8, 9), entry(3, 6, 12)],
    neglected: [entry(2, 1, 60), entry(5, 0, null), entry(1, 2, 61), entry(3, 1, 64)],
    seasons: [{label: "Spring", count: 12, share: .26}, {label: "Summer", count: 3, share: .06}, {label: "Fall", count: 18, share: .38}, {label: "Winter", count: 14, share: .3}],
    season_gaps: ["summer"],
    redundancy_pairs: [{first_id: shelf[4].id, first_name: shelf[4].name, second_id: shelf[6].id, second_name: shelf[6].name, overlap: .82, shared_accords: ["Cedar", "Tea"]}],
    costs: params.has("nocosts") ? null : costsFixture(owned),
  });
  return <TasteView insights={insights} collection={owned}/>;
}

/** The numbers behind a reading, shaped like the engine's own for a fresh preset on two woody scents. */
function stubAnalysis(bottles: FragranceSummary[], goal: LayeringGoal | null, before = "another scent"): BlendAnalysis {
  const [first, second, third] = bottles;
  const share = (bottle: FragranceSummary, percent: number, brings: string[], only: string[]) => ({fragrance_id: bottle.id, name: bottle.name, percent, brings, only_here: only});
  const pair = {first_name: first?.name ?? "", second_name: second?.name ?? ""};
  return {
    formulas: 127748,
    character: [{label: "sea salt", percent: 20}, {label: "water notes", percent: 14}, {label: "herbs", percent: 9}],
    shares: [first && share(first, third ? 30 : 34, ["oud", "bright spice", "woods", "vanilla"], ["oud", "woods", "vanilla"]), second && share(second, third ? 45 : 66, ["sea salt", "water notes", "citrus", "herbs"], ["sea salt", "water notes", "citrus"]), third && share(third, 25, ["smoke", "burnt sugar"], ["smoke"])].filter(entry => entry !== undefined),
    timeline: [
      {phase: "opening", traits: [{label: "water notes", percent: 31}, {label: "bright spice", percent: 23}, {label: "citrus", percent: 20}]},
      {phase: "heart", traits: [{label: "herbs", percent: 24}, {label: "pine", percent: 12}, {label: "sea salt", percent: 9}]},
      {phase: "drydown", traits: [{label: "sea salt", percent: 49}, {label: "woods", percent: 10}, {label: "oud", percent: 8}]},
    ],
    connections: [{kind: "shared", first: "herbs", second: "herbs", ...pair, ratio: null}, {kind: "paired", first: "bright spice", second: "herbs", ...pair, ratio: 1.3}, {kind: "paired", first: "earthy vetiver", second: "herbs", ...pair, ratio: 1.5}],
    clashes: [{kind: "clash", first: "oud", second: "water notes", ...pair, ratio: 3.4}],
    goal_effect: goal ? {goal, before_percent: 13, after_percent: 84, changes: [`${first?.name}: 1 spray instead of 3.`, `${second?.name} replaces ${before}, with 3 sprays.`]} : null,
    measures: [
      {key: "harmony", label: "Fits together", percent: 62, detail: "How often perfumers combine these kinds of scent, ranked against random pairs."},
      {key: "likeness", label: "In common", percent: 30, detail: "How much the scents share, ranked against random pairs."},
      {key: "wear", label: "Same seasons", percent: 43, detail: "How closely the seasons people wear them in agree."},
      {key: "balance", label: "Even strength", percent: 100, detail: "Whether one scent is likely to drown out the other."},
      ...(goal ? [{key: "goal", label: "Matches your preset", percent: 84, detail: "How far the blend leans your way, ranked against the catalog."}] : []),
    ],
    sources: [{title: "Example layering guide", url: "https://example.com/layering", kind: "editorial"}],
    confidence: {label: "Medium", percent: 80, missing: [`${second?.name} has no recorded longevity.`], own_ratings: 0},
  };
}

/** A preset's answer: every unlocked bottle after the first changes for the next one on the shelf. */
function stubTuning(shelf: FragranceSummary[], ids: string[], mode: StackMode, goal: LayeringGoal | null, locked: string[]): LayeringTuneResponse {
  const held = locked.length ? locked : ids.slice(0, 1);
  const spare = shelf.filter(entry => !ids.includes(entry.id));
  const blend = (offset: number) => ids.map((id, index) => (held.includes(id) ? id : spare[(offset + index) % spare.length].id));
  const everything = held.length === ids.length;
  const by = (id: string) => shelf.find(entry => entry.id === id)!;
  const next = blend(0);
  const suggestion = stubSuggestion(shelf, next, mode, goal);
  const swapped = ids.findIndex(id => !next.includes(id));
  return {
    suggestion: {...suggestion, analysis: stubAnalysis(next.map(by), goal, swapped < 0 ? undefined : by(ids[swapped]).name)},
    swaps: ids.flatMap((id, index) => (next[index] === id ? [] : [{removed: by(id), added: by(next[index])}])),
    best_swap: everything ? {removed: by(ids[ids.length - 1]), added: spare[1], score_percent: 91} : null,
    alternatives: everything ? [] : [1, 2].map(offset => ({...stubSuggestion(shelf, blend(offset), mode, goal), score: .74 - offset / 50})),
  };
}

/** A reading for the flask: the first bottle anchors, later ones add spray share. */
function stubSuggestion(shelf: FragranceSummary[], ids: string[], mode: StackMode, goal: LayeringGoal | null): LayeringStackSuggestion {
  const sprays = [2, 1, 1];
  const items = ids.flatMap((id, index) => {
    const fragrance = shelf.find(entry => entry.id === id);
    return fragrance ? [{fragrance, role: index === 0 ? "anchor" : "accent", application_order: index + 1, suggested_sprays: sprays[index]}] : [];
  });
  const total = items.reduce((sum, item) => sum + item.suggested_sprays, 0);
  return {items, mode, goal, score: .78, verdict: "Strong fit", evidence_label: "partial", evidence_summary: "Some information missing", evidence_coverage: .8, generation_mode: "baseline", algorithm_version: "layering-v5", score_percent: 78, analysis: stubAnalysis(ids.flatMap(id => shelf.find(entry => entry.id === id) ?? []), goal), pairing_evidence: [], filter_effects: [], total_sprays: total, shared_notes: ["Cedar"], shared_accords: ["Woody"], bridge_signals: ["Cedar"], complementary_signals: ["Tea"], best_contexts: ["fall"], reasons: [], warnings: [], score_components: {bridge: .7, complement: .6, season_context: .8, projection_balance: .8, longevity_balance: .7, novelty: .5, user_affinity: .6, redundancy_penalty: .1, overload_penalty: 0}, explanation: {why_they_fit: [`Example layering guide recommends ${items[0]?.fragrance.name} with ${items[1]?.fragrance.name}.`], what_changes: ["The second bottle adds a softer accent."], watch_out_for: ["Start light and adjust after it settles."]}} as unknown as LayeringStackSuggestion;
}

/** A saved blend for the cabinet fixture. */
function savedFixture(shelf: FragranceSummary[], id: string, name: string, ids: string[], wears: number, rating: number | null, mode: StackMode = "balanced", goal: LayeringGoal | null = null): SavedLayeringStack {
  return {id, name, notes: null, wear_count: wears, average_rating: rating, last_worn_at: wears ? "2026-11-10T12:00:00Z" : null, created_at: "2026-11-01T00:00:00Z", suggestion: {...stubSuggestion(shelf, ids, mode, goal), algorithm_version: "layering-v3", analysis: null, explanation: {why_they_fit: ["These fragrances connect through cedar and woody notes."], what_changes: ["The second bottle adds a softer accent."], watch_out_for: ["Start light and adjust after it settles."]}}};
}

/** The Blend studio with a stubbed shelf, reading and query. Options: few, empty, error. */
function blendFixture(shelf: FragranceSummary[], params: URLSearchParams) {
  const owned: CollectionItem[] = shelf.map((fragrance, index) => ({id: `b-${index}`, fragrance, ownership_type: "bottle", status: "owned", bottle_size_ml: 100, remaining_ml: 60, user_rating: index === 0 ? 5 : index === 2 ? 4 : null, purchase_price: null, purchase_date: null, custom_longevity: null, custom_projection: null}));
  const items = params.has("few") ? owned.slice(0, 1) : params.has("empty") ? [] : shelfOrder(owned);
  const saved: SavedLayeringStack[] = params.has("nosaved") ? [] : [
    savedFixture(shelf, "aaaaaaaa-0000-4000-8000-000000000001", "Amber Dusk", [shelf[1].id, shelf[0].id], 3, 4.5),
    savedFixture(shelf, "aaaaaaaa-0000-4000-8000-000000000002", "Green Rain", [shelf[2].id, shelf[3].id], 0, null),
  ];
  const savedEntry = (id: string) => saved.find(entry => entry.id === id);
  globalThis.__scentiqFixtures = {
    evaluateLayerStack: async (...args: unknown[]) => {
      if (params.has("error")) throw new Error("Fixture unavailable");
      const [ids, mode, goal] = args as [string[], StackMode, LayeringGoal | null];
      return stubSuggestion(shelf, ids, mode, goal);
    },
    tuneLayerStack: async (...args: unknown[]) => {
      if (params.has("error")) throw new Error("Fixture unavailable");
      const [ids, mode, goal, locked] = args as [string[], StackMode, LayeringGoal | null, string[]];
      return stubTuning(shelf, ids, mode, goal, locked);
    },
    getLayeringIntelligence: async () => ({suggestions: [], saved, supported_goals: []}),
    saveLayerStack: async (...args: unknown[]) => {
      const [ids, mode, goal, name] = args as [string[], StackMode, LayeringGoal | null, string];
      return savedFixture(shelf, "aaaaaaaa-0000-4000-8000-0000000000ff", name, ids, 0, null, mode, goal);
    },
    logLayerStackWear: async () => ({id: "wear-fixture", notes: null, rating: null, stack_id: "x", worn_at: "2026-11-14T12:00:00Z"}),
    rateLayerStackWear: async () => ({id: "wear-fixture", notes: null, rating: 4, stack_id: "x", worn_at: "2026-11-14T12:00:00Z"}),
    getLayerStackHistory: async () => [{id: "wear-old", notes: null, rating: 5, stack_id: "x", worn_at: "2026-11-10T12:00:00Z"}],
    renameLayerStack: async (...args: unknown[]) => ({...savedEntry(String(args[0])), name: String(args[1])}),
    deleteLayerStack: async () => undefined,
  };
  const query: BlendQuery = {a: params.get("a") ?? undefined, stack: params.get("stack") ?? undefined, saved: params.get("saved") ?? undefined, mode: params.get("mode") ?? undefined, goal: params.get("goal") ?? undefined};
  const load = blendStartFromQuery(query, items, saved);
  const start = load.evaluate ? {...load.start, suggestion: stubSuggestion(shelf, load.start.ids, load.start.mode, load.start.goal)} : load.start;
  return <BlendStudio owned={items} saved={saved} start={start}/>;
}
