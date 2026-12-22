import type { AccordKey } from "@/lib/accord";

import type { SprayStatus } from "./spray-control";
import styles from "./blend.module.css";

export type FlaskLayer = { id: string; accord: AccordKey; sprays: number };

/** Inside of the round bottle, in which the liquid sits. */
const BODY = "M78 74 V88 C52 92 38 108 38 132 V236 C38 250 46 258 60 258 H140 C154 258 162 250 162 236 V132 C162 108 148 92 122 88 V74 Z";
const FILL_TOP = 104;
const FILL_BOTTOM = 246;

/** Where the liquid's surface sits for a fill of 0 to 1. */
export function surfaceTop(fill: number): number {
  return FILL_BOTTOM - (FILL_BOTTOM - FILL_TOP) * Math.max(0, Math.min(1, fill));
}

/** The blend's colour in CSS: each scent weighted by its share of the sprays. */
export function mixedColor(layers: readonly FlaskLayer[]): string {
  let total = 0;
  return layers.reduce((mix, layer) => {
    const color = `var(--chart-${layer.accord === "neutral" ? "musk" : layer.accord})`;
    const weight = Math.max(layer.sprays, 0) || 1;
    total += weight;
    return mix ? `color-mix(in oklab, ${mix}, ${color} ${Math.round((weight / total) * 100)}%)` : color;
  }, "");
}

/**
 * The bottle as a still drawing, for browsers without WebGL. It holds the same single blended
 * liquid as the 3D bottle and answers the same spray button. Decorative; the recipe beside it
 * says everything in text.
 */
export function Flask({ layers, fill = 1, spraying = "idle" }: { layers: readonly FlaskLayer[]; fill?: number; spraying?: SprayStatus }) {
  const top = surfaceTop(fill);
  return (
    <svg className={styles.flask} viewBox="0 0 260 280" aria-hidden="true" focusable="false" data-spraying={spraying}>
      <defs>
        <clipPath id="flask-body"><path d={BODY} /></clipPath>
      </defs>
      <g clipPath="url(#flask-body)">
        <rect width="200" height="280" style={{ fill: "var(--glass-fill)" }} />
        {layers.length > 0 && fill > 0 ? (
          <g data-testid="flask-liquid">
            <rect className={styles.flaskLiquid} y={top} width="200" height={FILL_BOTTOM - top} style={{ fill: mixedColor(layers) }} />
            <rect y={top} width="200" height="2" fill="#fff" opacity="0.35" />
          </g>
        ) : null}
        <rect x="50" y="116" width="6" height="122" rx="3" fill="#fff" opacity="0.16" />
      </g>
      <path d={BODY} fill="none" style={{ stroke: "var(--glass-edge)" }} strokeWidth="2.5" />
      <rect x="68" y="56" width="64" height="20" rx="5" style={{ fill: "var(--glass-cap)" }} />
      <g className={styles.flaskPump}>
        <rect x="84" y="30" width="32" height="22" rx="5" style={{ fill: "var(--glass-cap)" }} />
        <circle cx="113" cy="41" r="2" fill="#000" />
      </g>
      <path className={styles.flaskMist} d="M118 41 L236 12 Q250 40 236 72 Z" fill="#f4f1ec" />
    </svg>
  );
}
