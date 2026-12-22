"use client";

import dynamic from "next/dynamic";
import { Component, useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { resolveColor } from "@/components/atelier/mist";
import type { AccordKey } from "@/lib/accord";

import { webglAvailable, type BottleLayer } from "./bottle-model";
import { Flask, type FlaskLayer } from "./flask";
import type { SprayController, SprayStatus } from "./spray-control";
import styles from "./blend.module.css";

const Scene = dynamic(() => import("./cologne-scene"), { ssr: false });

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** The page's own type families (set on <html>), so the bottle's label matches the studio. */
function labelFonts(element: Element) {
  const style = getComputedStyle(element);
  return {
    serif: style.getPropertyValue("--font-serif").trim() || "Georgia, 'Times New Roman', serif",
    sans: style.getPropertyValue("--font-sans").trim() || "system-ui, -apple-system, 'Segoe UI', sans-serif",
  };
}

/**
 * The blend as a round, heavy-glass bottle with a silver atomizer. Drag it and the liquid moves
 * like water; press the atomizer to spray, and keep pressing for a continuous mist. Without WebGL
 * (or if the scene fails, or the GPU drops it) a still drawing stands in. Decorative: the recipe,
 * the match and a real spray button are on the page beside it.
 */
export function CologneBottle({
  layers,
  fill,
  name,
  added,
  spray,
  spraying,
  reducedMotion,
}: {
  /** What is in the bottle, in application order. */
  layers: readonly FlaskLayer[];
  fill: number;
  /** What the label says: the blend's name, or nothing on an empty bottle. */
  name: string | null;
  /** The scent that has just joined, which pours in as a plume of its colour. */
  added: string | null;
  spray: SprayController;
  spraying: SprayStatus;
  reducedMotion: boolean;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [lost, setLost] = useState(false);
  const onLost = useCallback(() => setLost(true), []);
  // Client-only capability check; the server and first paint use the drawing.
  const canRender = useSyncExternalStore(() => () => {}, webglAvailable, () => false);
  const flask = <Flask layers={layers} name={name} fill={fill} spraying={spraying} />;
  if (!canRender || lost) return flask;
  const colorOf = (accord: AccordKey) =>
    resolveColor(wrapper.current ?? document.documentElement, `--chart-${accord === "neutral" ? "musk" : accord}`);
  return (
    <div ref={wrapper} className={styles.cologne} aria-hidden="true">
      <SceneBoundary fallback={flask}>
        <Scene
          layers={layers as readonly BottleLayer[]}
          colorOf={colorOf}
          fill={fill}
          name={name}
          added={added}
          spray={spray}
          reducedMotion={reducedMotion}
          fonts={labelFonts(document.documentElement)}
          onLost={onLost}
        />
      </SceneBoundary>
    </div>
  );
}
