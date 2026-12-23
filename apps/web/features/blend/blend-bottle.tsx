import { useId } from "react";

import { LIQUIDS } from "@/features/bottle/generated";
import type { AccordKey } from "@/lib/accord";
import { cn } from "@/lib/utils";

import { ATOMIZER, BOTTLE, MAX_LIQUID_Y, innerProfile, outerProfile, type ProfilePoint } from "./bottle-geometry";
import { INK, LABEL_ARC, LABEL_RADIUS, LABEL_TALL, LABEL_Y, PAPER, fitName } from "./cologne-label";
import styles from "./blend-bottle.module.css";

export type BottleScent = { id: string; accord: AccordKey; sprays: number };

/**
 * The blend bottle as a still drawing, seen square on. Every outline comes from the 3D bottle's
 * own measurements, at 100 units to the scene unit with the bottle's axis at x = 0.
 */
const UNIT = 100;
const px = (value: number) => Math.round(value * UNIT * 10) / 10;

/** A lathe profile as a closed outline: up one side, down the other. */
function outline(profile: readonly ProfilePoint[]): string {
  const right = profile.map(([r, y]) => `${px(r)} ${px(-y)}`);
  const left = profile.map(([r, y]) => `${px(-r)} ${px(-y)}`).reverse();
  return `M${[...right, ...left].join("L")}Z`;
}

/** Square on, the hollow under the bottle is hidden by the ring it stands on. */
const GLASS = outline(outerProfile().slice(outerProfile().findIndex(([r]) => r >= BOTTLE.foot)));
const CAVITY = outline(innerProfile().slice().reverse().filter(([r]) => r > 0));

const FILL_TOP = px(-MAX_LIQUID_Y);
const FILL_BOTTOM = px(-BOTTLE.floor);
const HALF = px(BOTTLE.radius);
const COLLAR = { half: px(ATOMIZER.collarRadius), top: px(-ATOMIZER.collarTop), bottom: px(-ATOMIZER.collarBottom) };
const HEAD = { half: px(ATOMIZER.headRadius), top: px(-ATOMIZER.headTop), bottom: px(-ATOMIZER.headBottom) };
/** The nozzle, turned to the side the spray flies. */
export const NOZZLE = { x: 11, y: px(-ATOMIZER.nozzle) };
/** The paper wraps the glass, so square on it looks as wide as its chord. */
const LABEL = { half: px(LABEL_RADIUS * Math.sin(LABEL_ARC / 2)), top: px(-LABEL_Y - LABEL_TALL / 2), tall: px(LABEL_TALL) };

/** The part of the drawing the bottle and its shadow fill. */
export const BOTTLE_VIEW = { x: -74, y: -153, width: 148, height: 294 } as const;

/** Where the liquid's surface sits for a fill of 0 to 1. */
export function surfaceTop(fill: number): number {
  return FILL_BOTTOM - (FILL_BOTTOM - FILL_TOP) * Math.max(0, Math.min(1, fill));
}

/** The blend's colour in CSS: each scent weighted by its share of the sprays. */
export function mixedColor(layers: readonly BottleScent[]): string {
  let total = 0;
  return layers.reduce((mix, layer) => {
    const color = `var(--chart-${layer.accord === "neutral" ? "musk" : layer.accord})`;
    const weight = Math.max(layer.sprays, 0) || 1;
    total += weight;
    return mix ? `color-mix(in oklab, ${mix}, ${color} ${Math.round((weight / total) * 100)}%)` : color;
  }, "");
}

/** Everything inside the `svg`: glass, one blended liquid, paper label and silver atomizer. */
export function BottleArt({ layers, name = null, fill = 1, pumpClassName }: { layers: readonly BottleScent[]; name?: string | null; fill?: number; pumpClassName?: string }) {
  const id = useId();
  const top = surfaceTop(fill);
  const filled = layers.length > 0 && fill > 0;
  // No canvas to measure with: the serif's letters average about half their size in width.
  const label = name ? fitName((text, size) => text.length * size * 0.52, name, { width: LABEL.half * 1.68, height: LABEL.tall * 0.62, max: 12.8, min: 6, lineHeight: 1.06 }) : null;
  return (
    <>
      <defs>
        <clipPath id={`${id}-cavity`}><path d={CAVITY} /></clipPath>
        <linearGradient id={`${id}-metal`}>
          <stop offset="0" stopColor="#77797c" />
          <stop offset="0.14" stopColor="#d9dadb" />
          <stop offset="0.3" stopColor="#a5a7a9" />
          <stop offset="0.52" stopColor="#f1f1f0" />
          <stop offset="0.74" stopColor="#b2b3b5" />
          <stop offset="0.9" stopColor="#8a8c8f" />
          <stop offset="1" stopColor="#5f6164" />
        </linearGradient>
        {/* Light comes through the middle of the liquid and dies away towards the walls. */}
        <linearGradient id={`${id}-depth`}>
          <stop offset="0" stopColor="#000" stopOpacity="0.42" />
          <stop offset="0.24" stopColor="#000" stopOpacity="0.16" />
          <stop offset="0.42" stopColor="#fff" stopOpacity="0.26" />
          <stop offset="0.58" stopColor="#fff" stopOpacity="0.26" />
          <stop offset="0.76" stopColor="#000" stopOpacity="0.16" />
          <stop offset="1" stopColor="#000" stopOpacity="0.42" />
        </linearGradient>
        <linearGradient id={`${id}-paper`}>
          <stop offset="0" stopColor="#000" stopOpacity="0.16" />
          <stop offset="0.3" stopColor="#000" stopOpacity="0" />
          <stop offset="0.7" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.2" />
        </linearGradient>
        <radialGradient id={`${id}-shadow`}>
          <stop offset="0" stopColor="#000" stopOpacity="0.34" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cy={px(-BOTTLE.base)} rx="74" ry="10" fill={`url(#${id}-shadow)`} />
      <path className={styles.glass} d={GLASS} />
      <g clipPath={`url(#${id}-cavity)`}>
        {filled ? (
          <g data-testid="flask-liquid">
            <rect x={-HALF} y={top} width={HALF * 2} height={FILL_BOTTOM - top} style={{ fill: mixedColor(layers) }} opacity="0.86" />
            <rect x={-HALF} y={top} width={HALF * 2} height={FILL_BOTTOM - top} fill={`url(#${id}-depth)`} />
            <rect x={-HALF} y={top} width={HALF * 2} height="2" fill="#fff" opacity="0.4" />
          </g>
        ) : null}
      </g>
      {/* The heavy base gathers light, and a little of the liquid's colour. */}
      <ellipse cy={FILL_BOTTOM + 19} rx={HALF * 0.76} ry="7" fill="#fff" opacity="0.08" />
      {filled ? <ellipse cy={FILL_BOTTOM + 19} rx={HALF * 0.6} ry="5" style={{ fill: mixedColor(layers) }} opacity="0.35" /> : null}
      <rect className={styles.tube} x="-1.8" y={COLLAR.bottom} width="3.6" height={FILL_BOTTOM - COLLAR.bottom - 6} rx="1.8" />
      {/* The room's two tall lights, reflected down the glass. */}
      <rect x="-48" y="-52" width="6" height="156" rx="3" fill="#fff" opacity="0.3" />
      <rect x="44" y="-46" width="3" height="146" rx="1.5" fill="#fff" opacity="0.22" />
      {label ? (
        <g data-testid="flask-label">
          <rect x={-LABEL.half} y={LABEL.top} width={LABEL.half * 2} height={LABEL.tall} rx="1.5" fill={PAPER} />
          <rect x={-LABEL.half} y={LABEL.top} width={LABEL.half * 2} height={LABEL.tall} rx="1.5" fill={`url(#${id}-paper)`} />
          {label.lines.map((line, index) => (
            <text key={index} className={styles.name} y={LABEL.top + LABEL.tall / 2 + label.size * 0.32 + (index - (label.lines.length - 1) / 2) * label.size * 1.06} fontSize={label.size} fill={INK} textAnchor="middle">{line}</text>
          ))}
        </g>
      ) : null}
      <path className={styles.edge} d={GLASS} vectorEffect="non-scaling-stroke" />
      <rect x={-COLLAR.half} y={COLLAR.top} width={COLLAR.half * 2} height={COLLAR.bottom - COLLAR.top} rx="2.4" fill={`url(#${id}-metal)`} />
      <rect x={-COLLAR.half} y={COLLAR.bottom - 4} width={COLLAR.half * 2} height="1" fill="#000" opacity="0.35" />
      <g className={pumpClassName}>
        <rect x="-4" y={HEAD.bottom - 1} width="8" height={COLLAR.top - HEAD.bottom + 2} fill={`url(#${id}-metal)`} />
        <rect x={-HEAD.half} y={HEAD.top} width={HEAD.half * 2} height={HEAD.bottom - HEAD.top} rx="2.4" fill={`url(#${id}-metal)`} />
        <ellipse cx={NOZZLE.x} cy={NOZZLE.y} rx="1.6" ry="2.2" fill="#1c1c1d" />
      </g>
    </>
  );
}

/** The mixed liquid under white light: each scent's own perfume color, by its share of the sprays. */
export function liquidColor(layers: readonly BottleScent[]): string {
  let total = 0;
  return layers.reduce((mix, layer) => {
    const weight = Math.max(layer.sprays, 0) || 1;
    total += weight;
    return mix ? `color-mix(in oklab, ${mix}, ${LIQUIDS[layer.accord]} ${Math.round((weight / total) * 100)}%)` : LIQUIDS[layer.accord];
  }, "");
}

/**
 * A blend as a photographed bottle: the studio's own glass and atomizer, with its liquid colored
 * for this blend. Give it a name to letter the label. Decorative: the names travel beside it.
 */
export function BlendBottle({ layers, name = null, className }: { layers: readonly BottleScent[]; name?: string | null; className?: string }) {
  return (
    <span className={cn(styles.photo, className)} aria-hidden="true" data-testid="blend-bottle">
      <span className={styles.frame}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/bottles/blend.webp" alt="" width={480} height={640} loading="lazy" decoding="async" draggable={false} />
        {layers.length > 0 ? <span className={styles.liquid} style={{ background: liquidColor(layers) }} data-testid="flask-liquid" /> : null}
        {name ? <span className={styles.paper} data-testid="flask-label"><b>{name}</b></span> : null}
      </span>
    </span>
  );
}
