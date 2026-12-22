"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { Button, Chip, SegmentedControl } from "@/components/atelier";
import { accordVars } from "@/lib/accord";
import { cn } from "@/lib/utils";

import { BottlePhoto } from "./bottle-photo";
import { list, rankShelf, readBlend, toFahrenheit, type DemoContext, type DemoOccasion } from "./demo-scoring";
import { DEMO_SHELF, demoAccord, demoFragrance, liquidColor, setImageSet } from "./demo-shelf";
import styles from "./landing.module.css";
import { PourCanvas } from "./pour-canvas";

const OCCASIONS: [DemoOccasion, string][] = [
  ["work", "Office"],
  ["casual", "Day off"],
  ["dinner", "Dinner"],
  ["date", "Date"],
  ["formal", "Black tie"],
];

const PHOTO_SIZES = "(max-width: 899px) 92vw, 560px";

const COLDEST = -7;
const HOTTEST = 36;

function feel(celsius: number): string {
  if (celsius < 0) return "bitterly cold";
  if (celsius < 7) return "coat weather";
  if (celsius < 15) return "jacket weather";
  if (celsius < 22) return "mild";
  if (celsius < 28) return "warm";
  return "seriously hot";
}

/** The two things a visitor can try without an account. Runs in the browser; nothing is saved or sent. */
export function LiveDemo() {
  const [tab, setTab] = useState<"today" | "blend">("today");
  const root = useRef<HTMLDivElement>(null);

  // Fetch the other bottles just before they are needed, so a new pick opens on a loaded photo.
  useEffect(() => {
    const element = root.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      for (const { slug } of DEMO_SHELF) {
        // The same choice the photo itself will make, so each file is fetched once.
        const photo = new Image();
        photo.sizes = PHOTO_SIZES;
        photo.srcset = setImageSet(slug);
      }
    }, { rootMargin: "400px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={root}>
      <SegmentedControl
        label="Choose a demo"
        className={styles.demoTabs}
        value={tab}
        onChange={setTab}
        segments={[{ value: "today", label: "Pick for today" }, { value: "blend", label: "Blend two" }]}
      />
      {tab === "today" ? <TodayDemo /> : <BlendDemo />}
    </div>
  );
}

function TodayDemo() {
  const id = useId();
  const [context, setContext] = useState<DemoContext>({ celsius: 5, occasion: "dinner", daypart: "night" });
  const [skipped, setSkipped] = useState(0);
  const ranked = useMemo(() => rankShelf(DEMO_SHELF, context), [context]);
  const exhausted = skipped >= ranked.length;
  const pick = ranked[Math.min(skipped, ranked.length - 1)];
  const { fragrance } = pick;

  function change(next: Partial<DemoContext>) {
    setContext((value) => ({ ...value, ...next }));
    setSkipped(0);
  }

  return (
    <div className={styles.demo} style={accordVars(demoAccord(fragrance))} data-glint data-testid="today-demo">
      <div className={styles.demoControls}>
        <div className={styles.demoRow} role="group" aria-label="Occasion">
          {OCCASIONS.map(([value, label]) => (
            <Chip key={value} variant="choice" pressed={context.occasion === value} onClick={() => change({ occasion: value })}>{label}</Chip>
          ))}
        </div>
        <div className={styles.demoWeather}>
          <button
            type="button"
            className={styles.daypart}
            aria-pressed={context.daypart === "night"}
            onClick={() => change({ daypart: context.daypart === "day" ? "night" : "day" })}
          >
            {context.daypart === "day" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            <span className="sr-only">Evening</span>
            <span aria-hidden="true">{context.daypart === "day" ? "Day" : "Evening"}</span>
          </button>
          <label htmlFor={`${id}-temperature`} className={styles.temperature}>
            <span><b className="at-tabular">{toFahrenheit(context.celsius)}°F</b> {feel(context.celsius)}</span>
            <span className="sr-only">Temperature</span>
          </label>
          <input
            id={`${id}-temperature`}
            className={styles.slider}
            type="range"
            min={COLDEST}
            max={HOTTEST}
            value={context.celsius}
            aria-valuetext={`${toFahrenheit(context.celsius)} degrees Fahrenheit, ${feel(context.celsius)}`}
            style={{ "--at": `${((context.celsius - COLDEST) / (HOTTEST - COLDEST)) * 100}%` } as React.CSSProperties}
            onChange={(event) => change({ celsius: Number(event.target.value) })}
          />
        </div>
      </div>

      <div className={styles.demoPick} aria-live="polite">
        <div key={fragrance.slug} className={styles.demoName}>
          <p className={styles.demoHouse}>{fragrance.house}</p>
          <h3>{fragrance.name}</h3>
          <p className={styles.demoNotes}>{list([...fragrance.notes.top, ...fragrance.notes.middle, ...fragrance.notes.base].slice(0, 5))}</p>
        </div>
        <ul className={styles.demoReasons}>
          {pick.reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      </div>

      <dl className={styles.demoFacts}>
        <div><dt>Match</dt><dd className="at-tabular">{pick.score}</dd></div>
        <div><dt>Sprays</dt><dd className="at-tabular">{pick.sprays}</dd></div>
        <div className={styles.demoNext}>
          {exhausted ? (
            <Button variant="soft" onClick={() => setSkipped(0)}>Start over</Button>
          ) : (
            <Button variant="soft" onClick={() => setSkipped((value) => value + 1)}>Not today</Button>
          )}
          {exhausted ? <span role="status">That was the whole shelf.</span> : null}
        </div>
      </dl>

      <BottlePhoto slug={fragrance.slug} className={styles.demoPhoto} sizes={PHOTO_SIZES} />
    </div>
  );
}

function BlendDemo() {
  const id = useId();
  const [pair, setPair] = useState<[string, string]>(["terre-dhermes", "acqua-di-gio-profondo"]);
  const [anchor, accent] = pair.map(demoFragrance);
  const reading = readBlend(anchor, accent);
  const same = anchor.slug === accent.slug;

  return (
    <div className={styles.demo} style={accordVars(demoAccord(anchor))} data-glint data-testid="blend-demo">
      <div className={styles.demoControls}>
        <div className={styles.blendPickers}>
          {([["First", 0], ["On top", 1]] as const).map(([label, index]) => (
            <label key={label} htmlFor={`${id}-${index}`} className={styles.blendPicker}>
              <span>{label}</span>
              <select id={`${id}-${index}`} value={pair[index]} onChange={(event) => setPair((value) => (index === 0 ? [event.target.value, value[1]] : [value[0], event.target.value]))}>
                {DEMO_SHELF.map((fragrance) => <option key={fragrance.slug} value={fragrance.slug}>{fragrance.name}</option>)}
              </select>
            </label>
          ))}
        </div>
      </div>
      <div className={cn(styles.demoPick, styles.blendPick)} aria-live="polite">
        <div key={pair.join()} className={styles.demoName}>
          {same ? (
            <><h3>Twice the same</h3><p className={styles.demoNotes}>Pick a second bottle to pour something new.</p></>
          ) : (
            <><h3>{anchor.name}, then {accent.name}</h3><p className={styles.demoNotes}>{reading.summary}</p></>
          )}
        </div>
        {same ? null : (
          <ul className={styles.demoReasons}>
            {reading.adds.length > 0 ? <li>{accent.name} adds {reading.adds.length > 1 ? `${list(reading.adds)} accords` : `a ${reading.adds[0]} accord`}.</li> : <li>Two close relatives, so expect depth rather than contrast.</li>}
            <li>Start with two sprays of the first and one of the second.</li>
          </ul>
        )}
      </div>
      <div className={styles.demoPhoto}>
        <PourCanvas first={liquidColor(anchor.slug)} second={liquidColor(accent.slug)} />
        <div className={styles.blendCards}>
          <BottlePhoto slug={anchor.slug} sizes="240px" />
          <BottlePhoto slug={accent.slug} sizes="240px" />
        </div>
      </div>
    </div>
  );
}
