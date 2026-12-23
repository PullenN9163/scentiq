"use client";

import { fragranceMatcher } from "@/lib/fragrance-match";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { animate, motion, useMotionValue, type PanInfo } from "motion/react";
import { ChevronLeft, Search, Shuffle, SlidersHorizontal, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useMemo, useReducer, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/atelier/button";
import { Chip } from "@/components/atelier/chip";
import { centerOf, effectsReduced, playMist, resolveColor } from "@/components/atelier/mist";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { SegmentedControl } from "@/components/atelier/segmented-control";
import { Sheet } from "@/components/atelier/sheet";
import { accordFor, type AccordKey } from "@/lib/accord";
import { recordEvents } from "@/lib/server/event-actions";
import { getLayeringIntelligence, logLayerStackWear, rateLayerStackWear, saveLayerStack } from "@/lib/server/layering-actions";
import { cn } from "@/lib/utils";
import type { CollectionItem, FragranceSummary } from "@/types/api";
import type { LayeringGoal, LayeringStackSuggestion, SavedLayeringStack, StackMode } from "@/types/layering";

import { RatingSheet, ReplaceSheet, SaveSheet, VaultSheet } from "./blend-sheets";
import { GOAL_LABELS, MODES, MORE_GOALS, PRIMARY_GOALS, scoreOf } from "./blend-copy";
import { snapshotOfSaved } from "./blend-start";
import { blendReducer, initialBlend, lockedIn, sameBlend, suggestionMatches, type BlendStart } from "./blend-state";
import { suggestedTitle } from "./blend-title";
import { lockText, tuningText } from "./blend-tuning";
import { CologneBottle } from "./cologne-bottle";
import { type FlaskLayer } from "./flask";
import { Recipe } from "./recipe";
import { SprayButton } from "./spray-button";
import { SprayController, type SprayStatus } from "./spray-control";
import { useEffectsReduced } from "./use-effects-reduced";
import { useBlendEvaluation } from "./use-blend-evaluation";
import { WhyItWorks } from "./why-it-works";
import styles from "./blend.module.css";

type SaveMode = "save" | "wear";

/**
 * The Blend studio answers one question: what will these scents be like together, and how should
 * I wear them? One bottle holds the mix, the recipe beside it says what goes on, in what order and
 * how much, and the member's shelf runs along the bottom. Blends are saved, worn and rated here.
 */
export function BlendStudio({ owned, saved, supportedGoals, start }: { owned: CollectionItem[]; saved: SavedLayeringStack[]; supportedGoals?: LayeringGoal[]; start: BlendStart }) {
  const router = useRouter();
  const [state, dispatch] = useReducer(blendReducer, start, (value) => initialBlend(value));
  const { retry } = useBlendEvaluation(state, dispatch);
  const [moreGoals, setMoreGoals] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [saveMode, setSaveMode] = useState<SaveMode | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [rating, setRating] = useState<{ stackId: string; wearId: string } | null>(null);
  const [pulse, setPulse] = useState(0);
  const [query, setQuery] = useState("");
  const [surprising, startSurprise] = useTransition();
  const [committing, startCommit] = useTransition();
  const [ratingPending, startRating] = useTransition();
  const lastSurprise = useRef<string | null>(null);
  const pourTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const flaskRef = useRef<HTMLDivElement>(null);
  const wearRef = useRef<HTMLButtonElement>(null);
  const shownRef = useRef<number | null>(null);
  const dragged = useRef(false);
  const [counting, setCounting] = useState<number | null>(null);
  const [spray] = useState(() => new SprayController());
  const [spraying, setSpraying] = useState<SprayStatus>("idle");
  const still = useEffectsReduced();
  /** The bottle being dragged off the shelf, drawn above the page as it moves. */
  const [carried, setCarried] = useState<FragranceSummary | null>(null);
  const carriedX = useMotionValue(0);
  const carriedY = useMotionValue(0);

  const byId = useMemo(() => new Map<string, FragranceSummary>(owned.map((item) => [item.fragrance.id, item.fragrance])), [owned]);
  useEffect(() => () => pourTimers.current.forEach(clearTimeout), []);

  const toggle = (id: string) => dispatch({ type: "toggle", id });
  const undo = () => { pourTimers.current.forEach(clearTimeout); dispatch({ type: "undo" }); };
  const setGoal = (goal: LayeringGoal) => {
    dispatch({ type: "goal", goal });
    void recordEvents([{ event_type: "filter_select", subject_type: "ui", context: { goal: state.goal === goal ? "none" : goal, mode: state.mode } }]);
  };
  const setMode = (mode: StackMode) => {
    dispatch({ type: "mode", mode });
    void recordEvents([{ event_type: "filter_select", subject_type: "ui", context: { mode, goal: state.goal ?? "none" } }]);
  };

  /** A bottle dropped on the stage is added; anywhere else it goes back to the shelf. */
  function dropOnFlask(id: string, point: PanInfo["point"]) {
    const box = flaskRef.current?.getBoundingClientRect();
    if (!box || state.ids.includes(id)) return;
    const inside = point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
    if (inside) dispatch({ type: "add", id });
  }

  function surprise() {
    startSurprise(async () => {
      try {
        void recordEvents([{ event_type: "surprise_click", subject_type: "ui", context: { mode: state.mode, goal: state.goal ?? "none" } }]);
        // A fresh seed each time picks a different anchor and a weighted pick among the best blends.
        const held = lockedIn(state);
        const page = await getLayeringIntelligence({ anchorId: held[0], mode: state.mode, goal: state.goal, surpriseSeed: Math.floor(Math.random() * 2_147_483_647) });
        const options = page.suggestions.filter((suggestion) => suggestion.items.every((item) => byId.has(item.fragrance.id)) && held.every((id) => suggestion.items.some((item) => item.fragrance.id === id)));
        const key = (suggestion: LayeringStackSuggestion) => suggestion.items.map((item) => item.fragrance.id).sort().join();
        const pick = options.find((suggestion) => key(suggestion) !== lastSurprise.current && key(suggestion) !== [...state.ids].sort().join()) ?? options.find((suggestion) => key(suggestion) !== lastSurprise.current);
        if (!pick) { toast("No new combination to suggest. Try another preset or unlock a bottle."); return; }
        lastSurprise.current = key(pick);
        void recordEvents([{ event_type: "surprise_shown", subject_type: "stack", fragrance_ids: pick.items.map((item) => item.fragrance.id), context: { mode: pick.mode, goal: pick.goal ?? "none" } }]);
        const ids = [...pick.items].sort((a, b) => a.application_order - b.application_order).map((item) => item.fragrance.id);
        pourTimers.current.forEach(clearTimeout);
        dispatch({ type: "load", ids: [ids[0]], mode: pick.mode, goal: pick.goal ?? null });
        pourTimers.current = ids.slice(1).map((id, index) => setTimeout(() => dispatch({ type: "add", id, quiet: true }), 300 * (index + 1)));
      } catch {
        toast.error("Could not find a combination right now. Try again.");
      }
    });
  }

  function done() {
    if (window.history.length > 1) router.back();
    else router.push("/dashboard");
  }

  const matches = suggestionMatches(state);
  const suggestion = matches ? state.suggestion : null;
  const items = suggestion ? [...suggestion.items].sort((a, b) => a.application_order - b.application_order) : null;
  const layers: FlaskLayer[] = items
    ? items.map((item) => ({ id: item.fragrance.id, accord: accordFor(item.fragrance), sprays: item.suggested_sprays }))
    : state.ids.flatMap((id) => { const fragrance = byId.get(id); return fragrance ? [{ id, accord: accordFor(fragrance), sprays: 1 }] : []; });
  const fill = state.ids.length === 1 ? 0.4 : layers.length ? 0.85 : 0;
  const chosen = state.ids.flatMap((id) => byId.get(id) ?? []);
  const reading = state.ids.length >= 2 && !suggestion && state.status !== "error";
  const notes = suggestion ? [...new Set([...suggestion.shared_notes, ...suggestion.bridge_signals])].slice(0, 3) : [];
  const goals = [...PRIMARY_GOALS, ...(moreGoals ? MORE_GOALS : [])].filter((goal) => !supportedGoals || supportedGoals.includes(goal));
  const nameOf = (id: string) => byId.get(id)?.name;
  const lastName = state.lastAdded ? nameOf(state.lastAdded) : null;
  const tuned = suggestion ? tuningText(state, nameOf) : null;
  const announcement = suggestion && tuned ? `${tuned} Score ${scoreOf(suggestion.score)}, ${suggestion.verdict}.` : suggestion && lastName ? `Added ${lastName}. Score ${scoreOf(suggestion.score)}, ${suggestion.verdict}.` : "";
  const matchesQuery = fragranceMatcher(query);
  const shelf = owned.filter((item) => matchesQuery(item.fragrance));
  const waiting = state.waiting ? byId.get(state.waiting) : undefined;

  // The saved blend this flask matches, if any (by bottles, mode and preset).
  const savedMatch = useMemo(() => saved.find((entry) => sameBlend(snapshotOfSaved(entry), state)) ?? null, [saved, state]);
  const savedId = savedMatch?.id ?? (state.savedId && saved.some((entry) => entry.id === state.savedId) ? state.savedId : null);
  const existing = savedMatch;
  const suggestedName = suggestedTitle([...state.ids].sort(), layers.map((layer) => layer.accord));
  const title = state.ids.length === 0 ? "Choose your first fragrance" : state.ids.length === 1 ? "Now choose a second" : (saved.find((entry) => entry.id === savedId)?.name ?? suggestedName);
  // The bottle's label: the blend's name, or the scent's own while it is alone.
  const labelName = state.ids.length >= 2 ? title : (chosen[0]?.name ?? null);

  // An empty bottle has nothing to spray.
  const filled = state.ids.length > 0;
  useEffect(() => spray.setEnabled(filled), [spray, filled]);
  useEffect(() => spray.onStatus(setSpraying), [spray]);

  // A held spray belongs to a finger or key that is really there. Leaving the window lets go of
  // it, hiding the tab or closing the studio stops everything, and nothing starts again by itself.
  useEffect(() => {
    const letGo = () => spray.cancelHold();
    const stop = () => { if (document.hidden) spray.stop(); };
    const leave = () => spray.stop();
    window.addEventListener("blur", letGo);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", stop);
    return () => {
      window.removeEventListener("blur", letGo);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", stop);
      spray.stop();
    };
  }, [spray]);

  // The numeral counts to its new value; with reduced effects it simply changes.
  const target = suggestion ? scoreOf(suggestion.score) : null;
  useEffect(() => {
    if (target === null) return;
    if (effectsReduced()) { shownRef.current = target; return; }
    const from = shownRef.current ?? target;
    if (from === target) return;
    const controls = animate(from, target, {
      duration: 0.4,
      ease: "easeOut",
      onUpdate: (value) => { const rounded = Math.round(value); shownRef.current = rounded; setCounting(rounded); },
      onComplete: () => { shownRef.current = target; setCounting(null); },
    });
    return () => controls.stop();
  }, [target]);
  const numeral = counting ?? target;

  /** Mist from the wear button up into the flask, in the strongest accord's color. */
  function mistFromWear() {
    const from = wearRef.current;
    const flask = flaskRef.current;
    if (!from || !flask) return;
    const strongest: AccordKey = layers[layers.length - 1]?.accord ?? "neutral";
    const color = resolveColor(flask, `--chart-${strongest === "neutral" ? "musk" : strongest}`);
    void playMist({ from: centerOf(from), to: centerOf(flask), color, particles: 36 });
  }

  /** Logs a wear of a saved blend, then offers a rating. */
  function wearSaved(stackId: string) {
    startCommit(async () => {
      try {
        const wear = await logLayerStackWear(stackId, null, "");
        mistFromWear();
        toast.success("Blend worn");
        setRating({ stackId, wearId: wear.id });
        router.refresh();
      } catch {
        toast.error("That did not log. Try again.");
      }
    });
  }

  function onWear() {
    if (savedId) wearSaved(savedId);
    else { setSaveError(null); setSaveMode("wear"); }
  }

  /** Saves the flask (and wears it when asked). */
  function saveBlend(name: string, note: string, andWear: boolean) {
    startCommit(async () => {
      try {
        const entry = await saveLayerStack(state.ids, state.mode, state.goal, name, note || undefined);
        dispatch({ type: "saved", savedId: entry.id });
        void recordEvents([{ event_type: "stack_save", subject_type: "stack", fragrance_ids: state.ids, context: { mode: state.mode, goal: state.goal ?? "none" } }]);
        setPulse((count) => count + 1);
        setSaveMode(null);
        setSaveError(null);
        toast.success("Blend saved");
        router.refresh();
        if (andWear) {
          const wear = await logLayerStackWear(entry.id, null, "");
          mistFromWear();
          toast.success("Blend worn");
          setRating({ stackId: entry.id, wearId: wear.id });
          router.refresh();
        }
      } catch {
        setSaveError("That did not save. Try again.");
      }
    });
  }

  function rate(value: number) {
    if (!rating) return;
    const pending = rating;
    startRating(async () => {
      try {
        await rateLayerStackWear(pending.stackId, pending.wearId, value);
        toast.success("Rating saved");
        setRating(null);
        router.refresh();
      } catch {
        toast.error("That rating did not save. Try again.");
      }
    });
  }

  const locks = lockText(state, nameOf);
  const alternatives = state.tuning?.alternatives.length ?? 0;
  const swapIdea = suggestion ? state.tuning?.bestSwap : null;
  const result = tuned ? (
    <div className={styles.tuned}>
      <p>{tuned}</p>
      {swapIdea ? <p>Swapping {swapIdea.removed.name} for {swapIdea.added.name} would score {swapIdea.score_percent}%.</p> : null}
    </div>
  ) : null;
  const followUps = (
    <>
      {swapIdea ? <Button variant="soft" size="sm" onClick={() => dispatch({ type: "swap", removed: swapIdea.removed.id, added: swapIdea.added.id })}>Make this swap</Button> : null}
      {suggestion && alternatives ? <Button variant="soft" size="sm" onClick={() => dispatch({ type: "another" })}><Shuffle aria-hidden="true" />Try another</Button> : null}
      {state.history.length > 0 ? <Button variant="text" size="sm" onClick={undo}><Undo2 aria-hidden="true" />Undo</Button> : null}
    </>
  );
  const controls = (
    <div className={styles.controls}>
      {locks ? <p className={styles.locks}>{locks}</p> : null}
      <div className={styles.controlGroup} role="group" aria-label="Make it">
        <span className={styles.controlLabel}>Make it</span>
        <div className={styles.chips}>
          {goals.map((goal) => <Chip key={goal} variant="choice" pressed={state.goal === goal} onClick={() => setGoal(goal)}>{GOAL_LABELS[goal]}</Chip>)}
          {!moreGoals ? <Chip variant="choice" pressed={false} onClick={() => setMoreGoals(true)}>More</Chip> : null}
        </div>
      </div>
      <div className={styles.controlGroup}>
        <span className={styles.controlLabel}>How adventurous</span>
        <SegmentedControl<StackMode> label="How adventurous" value={state.mode} onChange={setMode} segments={MODES} size="compact" />
      </div>
    </div>
  );

  if (owned.length < 2) {
    return (
      <div className={styles.room} data-theme="dark">
        <header className={styles.bar}><Button variant="text" onClick={done}><ChevronLeft aria-hidden="true" />Done</Button></header>
        <div className={styles.emptyRoom}>
          <h1 className="at-title">Add fragrances to your shelf to start blending</h1>
          <p className="at-caption">A blend needs at least two bottles you own.</p>
          <Button asChild variant="outline"><Link href="/collection">Open Collection</Link></Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.room} data-theme="dark">
      <header className={styles.bar}>
        <Button variant="text" className={styles.done} onClick={done}><ChevronLeft aria-hidden="true" />Done</Button>
        <h1 className={styles.barTitle}>Blend Studio</h1>
        <div className={styles.barActions}>
          <Button variant="soft" size="sm" onClick={() => setVaultOpen(true)}>Blends <span key={pulse} className={pulse ? styles.landed : undefined}>{saved.length}</span></Button>
          <Button size="sm" aria-label="Save blend" disabled={state.ids.length < 2 || committing} onClick={() => { setSaveError(null); setSaveMode("save"); }}><span>Save<span className={styles.wide}> blend</span></span></Button>
        </div>
      </header>

      <div className={styles.stage}>
        <div className={cn(styles.flaskArea, carried && styles.dropReady)} ref={flaskRef}>
          <CologneBottle
            layers={layers}
            fill={fill}
            name={labelName}
            added={state.lastAdded}
            spray={spray}
            spraying={spraying}
            reducedMotion={still}
          />
          <SprayButton spray={spray} status={spraying} disabled={!filled} still={still} />
        </div>

        <div className={styles.side}>
          <section className={styles.reading} aria-label="Blend reading">
            <h2 className={styles.title} data-invitation={state.ids.length < 2}>{title}</h2>
            {suggestion ? (
              <p className={styles.match}>
                <span className={styles.matchValue}><span>{numeral}</span>% match</span>
                <span>{suggestion.verdict}</span>
                <Button variant="text" size="sm" onClick={() => setWhyOpen(true)}>Why it works</Button>
              </p>
            ) : reading ? (
              <p className={styles.match} aria-busy="true">{state.intent === "tune" ? "Finding the best blend on your shelf." : "Reading the blend."} The split shown is provisional.</p>
            ) : state.ids.length === 0 ? (
              <p className={styles.match}>Tap one on your shelf, or drag it to the bottle.</p>
            ) : state.ids.length === 1 ? (
              <p className={styles.match}>Two or three together show how well they match and how to wear them.</p>
            ) : null}
            {state.status === "error" ? (
              <p className={styles.error} role="alert">Could not read this blend. <Button variant="text" size="sm" onClick={retry}>Try again</Button></p>
            ) : null}
            {chosen.length ? <Recipe fragrances={chosen} items={items} locked={state.locked} onLock={(id) => dispatch({ type: "lock", id })} onRemove={(id) => dispatch({ type: "remove", id })} /> : null}
            {result}
            {notes.length && !result ? <p className={styles.notes}><span>In common</span> {notes.join(", ")}</p> : null}
            <div className={styles.actions}>
              {suggestion ? <Button ref={wearRef} variant="outline" size="sm" disabled={committing} onClick={onWear}>{savedId ? "Wear this blend" : "Save and wear"}</Button> : null}
              {state.ids.length ? <Button variant="soft" size="sm" className={styles.tune} onClick={() => setTuneOpen(true)}><SlidersHorizontal aria-hidden="true" />Tune</Button> : null}
              {followUps}
            </div>
          </section>
          <div className={styles.inlineControls}>{controls}</div>
        </div>
      </div>

      <section className={styles.shelf} aria-label="Shelf">
        <div className={styles.shelfBar}>
          <label className={styles.shelfSearch}>
            <Search aria-hidden="true" />
            <span className="sr-only">Find a bottle</span>
            <input type="search" value={query} placeholder="Find a bottle" onChange={(event) => setQuery(event.target.value)} />
          </label>
          <Button variant="text" size="sm" disabled={surprising} onClick={surprise}><Sparkles aria-hidden="true" />{surprising ? "Finding…" : "Surprise me"}</Button>
        </div>
        {shelf.length === 0 ? <p className={styles.noMatch} role="status">Nothing on your shelf matches “{query}”.</p> : null}
        {/* The browser's own image drag would take the pointer away from a bottle being picked up. */}
        <ul className={styles.rail} aria-label="Your shelf" onDragStart={(event) => event.preventDefault()}>
          {shelf.map((item) => {
            const position = (items ? items.map((entry) => entry.fragrance.id) : state.ids).indexOf(item.fragrance.id);
            const inFlask = position >= 0;
            return (
              <li key={item.id}>
                <motion.button
                  type="button"
                  className={cn(styles.bottle, inFlask && styles.inFlask, carried?.id === item.fragrance.id && styles.lifted)}
                  aria-pressed={inFlask}
                  aria-label={`${inFlask ? "Remove" : "Add"} ${item.fragrance.name}`}
                  onPanStart={(event, info) => {
                    // A finger moving along the shelf is scrolling it; lifting upward picks a bottle up.
                    if (inFlask || (event.pointerType === "touch" && -info.offset.y < Math.abs(info.offset.x))) return;
                    dragged.current = true;
                    setCarried(item.fragrance);
                  }}
                  onPan={(_event, info) => { carriedX.set(info.point.x); carriedY.set(info.point.y); }}
                  onPanEnd={(_event, info) => {
                    if (carried?.id !== item.fragrance.id) return;
                    setCarried(null);
                    dropOnFlask(item.fragrance.id, info.point);
                  }}
                  onPointerDown={() => { dragged.current = false; }}
                  onClick={() => {
                    if (dragged.current) { dragged.current = false; return; }
                    toggle(item.fragrance.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                    event.preventDefault();
                    const sibling = (event.currentTarget.parentElement?.[event.key === "ArrowRight" ? "nextElementSibling" : "previousElementSibling"] as HTMLElement | null)?.querySelector("button");
                    sibling?.focus();
                  }}
                >
                  <Plate fragrance={plateFragrance(item.fragrance)} accord={accordFor(item.fragrance)} className={styles.bottlePlate} decorative compact sizes="96px" />
                  {inFlask ? <span className={styles.badge} aria-hidden="true">{position + 1}</span> : null}
                  <span className={styles.bottleName}>{item.fragrance.name}</span>
                </motion.button>
              </li>
            );
          })}
        </ul>
      </section>
      {carried ? (
        <motion.div className={styles.carried} style={{ x: carriedX, y: carriedY }} aria-hidden="true">
          <Plate fragrance={plateFragrance(carried)} accord={accordFor(carried)} className={styles.bottlePlate} decorative compact sizes="96px" />
        </motion.div>
      ) : null}

      <div className="sr-only" role="status" aria-live="polite">{announcement}</div>

      <Sheet open={tuneOpen} onOpenChange={setTuneOpen} title="Tune" theme="dark">
        <div className={styles.sheetBody}>
          <div className={styles.outcome} aria-busy={reading}>
            <p className={styles.outcomeNames}>{chosen.map((fragrance) => fragrance.name).join(" + ")}</p>
            <p className={styles.match}>
              {suggestion ? <><span className={styles.matchValue}>{scoreOf(suggestion.score)}% match</span><span>{suggestion.verdict}</span></> : reading ? <span>{state.intent === "tune" ? "Finding the best blend on your shelf." : "Reading the blend."}</span> : null}
            </p>
            {result}
            <div className={styles.actions}>{followUps}</div>
          </div>
          {controls}
        </div>
      </Sheet>
      <Sheet open={whyOpen} onOpenChange={setWhyOpen} title="Why it works" theme="dark">
        {suggestion ? <WhyItWorks suggestion={suggestion} /> : null}
      </Sheet>
      <SaveSheet
        open={saveMode !== null}
        onOpenChange={(open) => { if (!open) setSaveMode(null); }}
        title={saveMode === "wear" ? "Save and wear" : "Save blend"}
        submitLabel={saveMode === "wear" ? "Save and wear" : "Save blend"}
        suggestedName={suggestedName}
        existing={saveMode === "save" ? existing : null}
        pending={committing}
        error={saveError}
        onSubmit={(name, note) => saveBlend(name, note, saveMode === "wear")}
        onOpenExisting={(id) => { setSaveMode(null); router.push(`/layering?saved=${id}`); }}
      />
      <ReplaceSheet incoming={waiting ?? null} current={(items ? items.flatMap((item) => byId.get(item.fragrance.id) ?? []) : chosen)} onReplace={(id) => dispatch({ type: "replace", id })} onKeep={() => dispatch({ type: "keep" })} />
      <RatingSheet open={rating !== null} onOpenChange={(open) => { if (!open) setRating(null); }} pending={ratingPending} onRate={rate} />
      <VaultSheet open={vaultOpen} onOpenChange={setVaultOpen} saved={saved} />
    </div>
  );
}
