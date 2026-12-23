"use client";

import dynamic from "next/dynamic";
import { Box, ChevronLeft, ChevronRight, Image as ImageIcon } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";

import { useBottleReplicas } from "@/components/bottle-replicas";
import { Plate, type PlateFragrance } from "@/components/atelier/plate";
import { webglAvailable } from "@/features/blend/bottle-model";
import { useEffectsReduced } from "@/features/blend/use-effects-reduced";
import type { AccordKey } from "@/lib/accord";
import { bottleUrl } from "@/lib/bottle-replicas";

import type { ArtFonts } from "./art";
import type { Print } from "./bottle-scene";
import { generatedBottle } from "./generated";
import type { BottleSpec } from "./spec";
import { Turntable } from "./turn";
import styles from "./bottle-stage.module.css";

const Scene = dynamic(() => import("./bottle-scene"), { ssr: false });

class SceneBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** The app's own two typefaces stand in for every kind of lettering on an unbranded label. */
function labelFonts(): ArtFonts {
  const style = getComputedStyle(document.documentElement);
  const serif = `500 {size} ${style.getPropertyValue("--font-serif").trim() || "Georgia, serif"}`;
  const sans = `500 {size} ${style.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif"}`;
  return { serif, didone: serif, script: serif, slab: serif, type: serif, arabic: serif, sans, wide: sans, condensed: sans, bold: sans };
}

type Loaded = { spec: BottleSpec; print: Print; fonts: ArtFonts };

/** The plate's own color, which the glass refracts. */
function plateColor(inside: Element | null): string {
  const color = inside?.parentElement ? getComputedStyle(inside.parentElement).backgroundColor : "";
  return /^rgb\(/.test(color) ? color : "#ddd6cb";
}

async function matched(code: string, signal: AbortSignal): Promise<Loaded> {
  const response = await fetch(bottleUrl(code, "design"), { signal });
  if (!response.ok) throw new Error("Bottle design unavailable");
  const { spec } = (await response.json()) as { spec: BottleSpec };
  const print = spec.art?.length ? { ink: bottleUrl(code, "ink"), foil: spec.art.some((art) => art.foil) ? bottleUrl(code, "foil") : null } : null;
  return { spec, print, fonts: labelFonts() };
}

/**
 * A fragrance's plate whose bottle can be picked up and turned. The picture shows first and stays
 * whenever 3D is unavailable. A matched bottle comes alive by itself; where the plate shows a
 * photo of a bottle ScentIQ has not modeled, the 3D bottle is unbranded and waits to be asked for.
 */
export function BottleStage({ fragrance, accord, className, layoutId, sizes }: { fragrance: PlateFragrance; accord: AccordKey; className?: string; layoutId?: string; sizes?: string }) {
  const replicas = useBottleReplicas();
  const reduced = useEffectsReduced();
  const capable = useSyncExternalStore(() => () => {}, webglAvailable, () => false);
  const { name, brand, imageUrl } = fragrance;
  const own = imageUrl?.startsWith("/api/fragrances/") ?? false;
  const code = replicas && !own ? (fragrance.bottleCode ?? null) : null;
  const [asked, setAsked] = useState<boolean | null>(null);
  const wanted = asked ?? (code !== null || !imageUrl);

  const frame = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!frame.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      setNear(entry.isIntersecting);
      if (entry.isIntersecting) setSeen(true);
    }, { rootMargin: "80px" });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const [loaded, setLoaded] = useState<(Loaded & { plate: string }) | null>(null);
  const [live, setLive] = useState(false);
  const [failed, setFailed] = useState(false);
  const open = capable && wanted && seen && !failed;
  useEffect(() => {
    if (!open) return;
    const stop = new AbortController();
    const load = code ? matched(code, stop.signal) : Promise.resolve({ spec: generatedBottle(accord, brand, name), print: null, fonts: labelFonts() });
    load.then((next) => { if (!stop.signal.aborted) setLoaded({ ...next, plate: plateColor(frame.current) }); }, () => { if (!stop.signal.aborted) setFailed(true); });
    return () => {
      stop.abort();
      setLoaded(null);
      setLive(false);
    };
  }, [open, code, accord, brand, name]);

  const table = useMemo(() => new Turntable(reduced), [reduced]);
  const wake = useRef(() => {});
  const last = useRef<{ x: number; y: number; at: number } | null>(null);
  const onWake = useCallback((next: () => void) => { wake.current = next; }, []);
  const onReady = useCallback(() => setLive(true), []);
  const onFail = useCallback(() => {
    setLive(false);
    setFailed(true);
  }, []);
  const grab = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = { x: event.clientX, y: event.clientY, at: event.timeStamp };
    table.grab();
    wake.current();
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!last.current) return;
    table.drag(event.clientX - last.current.x, event.clientY - last.current.y, (event.timeStamp - last.current.at) / 1000);
    last.current = { x: event.clientX, y: event.clientY, at: event.timeStamp };
    wake.current();
  };
  const drop = () => {
    last.current = null;
    table.release();
    wake.current();
  };
  const nudge = (by: number) => {
    table.nudge(by);
    wake.current();
  };

  const available = capable && !failed;
  return (
    <figure className={styles.stage} data-live={open && live ? "true" : "false"} data-testid="bottle-stage">
      <Plate fragrance={fragrance} accord={accord} className={className} layoutId={layoutId} priority sizes={sizes}>
        <div ref={frame} className={styles.space}>
          {open && loaded ? (
            <div className={styles.canvas} aria-hidden="true" onPointerDown={grab} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} onDoubleClick={() => { table.faceFront(); wake.current(); }}>
              <SceneBoundary onFail={onFail}>
                <Scene {...loaded} table={table} onWake={onWake} paused={!near} onReady={onReady} onLost={onFail} />
              </SceneBoundary>
            </div>
          ) : null}
        </div>
        {available ? (
          <div className={styles.controls}>
            {open && live ? <button type="button" aria-label="Turn the bottle left" onClick={() => nudge(-Math.PI / 6)}><ChevronLeft aria-hidden="true" /></button> : null}
            {!code && imageUrl ? (
              <button type="button" className={styles.swap} onClick={() => setAsked(!wanted)} aria-busy={wanted && !live}>
                {wanted ? <><ImageIcon aria-hidden="true" /> Photo</> : <><Box aria-hidden="true" /> 3D bottle</>}
              </button>
            ) : open && live ? <span className={styles.hint}>Drag to turn</span> : null}
            {open && live ? <button type="button" aria-label="Turn the bottle right" onClick={() => nudge(Math.PI / 6)}><ChevronRight aria-hidden="true" /></button> : null}
          </div>
        ) : null}
      </Plate>
      {code ? (
        <figcaption className="at-caption">Modeled by ScentIQ from photos, so sizes are estimates. {brand} is not affiliated with ScentIQ.</figcaption>
      ) : wanted ? (
        <figcaption className="at-caption">An unbranded ScentIQ bottle, not {brand}&rsquo;s own packaging.</figcaption>
      ) : null}
    </figure>
  );
}
