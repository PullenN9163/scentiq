/**
 * The bottle's label: a plain piece of ivory paper carrying the blend's name in dark ink over a
 * small wordmark. Paper is opaque, so the name reads the same over any liquid. The scents, the
 * match and the split are in the page beside it. Drawn on a canvas at print resolution.
 */

import { BOTTLE } from "./bottle-geometry";

export type LabelFonts = { serif: string; sans: string };

export const LABEL_WIDTH = 2048;
export const LABEL_HEIGHT = 1120;

/** Where the paper sits on the glass: how far it wraps (radians), its middle and its height. */
export const LABEL_RADIUS = BOTTLE.radius + 0.003;
export const LABEL_ARC = 1.62;
/** Halfway up the glass, from its foot to the base of the neck. */
export const LABEL_Y = (BOTTLE.base + BOTTLE.neckBase) / 2;
export const LABEL_TALL = (LABEL_ARC * LABEL_RADIUS * LABEL_HEIGHT) / LABEL_WIDTH;

/** Warm ivory stock. */
export const PAPER = "#f2eadb";
/** Near-black brown ink: over 12:1 on the paper. */
export const INK = "#2a221a";
/** The same ink, lighter, for what is secondary. */
export const FAINT_INK = "rgba(42, 34, 26, 0.72)";

const CORNER = 36;
const NAME = { width: LABEL_WIDTH * 0.84, height: 690, max: 310, min: 124, lineHeight: 1.06 } as const;
const WORDMARK = 74;
/**
 * Names are set at the size the page's heading uses and scaled up: at their full size on the
 * canvas the serif would switch to its display cut, whose hairlines vanish on a small bottle.
 */
const SCALE = 11;

type Measure = { measureText(text: string): { width: number } };
type Ctx = Pick<
  CanvasRenderingContext2D,
  "font" | "fillStyle" | "textAlign" | "textBaseline" | "measureText" | "fillText" | "clearRect" | "fillRect" | "beginPath" | "roundRect" | "fill" | "save" | "restore" | "scale"
> & { letterSpacing?: string };

/** Trim text with an ellipsis until it fits. */
export function ellipsize(ctx: Measure, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Break a name over at most `lines` lines at its spaces, with an ellipsis where it still does not fit. */
export function wrapName(ctx: Measure, name: string, maxWidth: number, lines = 2): string[] {
  const words = name.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = "";
  for (let index = 0; index < words.length; index += 1) {
    const next = line ? `${line} ${words[index]}` : words[index];
    if (!line || ctx.measureText(next).width <= maxWidth) {
      line = next;
      continue;
    }
    if (out.length === lines - 1) return [...out, ellipsize(ctx, [line, ...words.slice(index)].join(" "), maxWidth)];
    out.push(ellipsize(ctx, line, maxWidth));
    line = words[index];
  }
  return line ? [...out, ellipsize(ctx, line, maxWidth)] : out;
}

export type NameBox = { width: number; height: number; max: number; min: number; lineHeight: number };

/** The largest type at which the whole name fits its box, over as many lines as that takes. */
export function fitName(measure: (text: string, size: number) => number, name: string, box: NameBox): { size: number; lines: string[] } {
  const at = (size: number) =>
    wrapName({ measureText: (text) => ({ width: measure(text, size) }) }, name, box.width, Math.max(1, Math.floor(box.height / (size * box.lineHeight))));
  const step = Math.max(0.5, box.max / 80);
  for (let size = box.max; size > box.min; size -= step) {
    const lines = at(size);
    const whole = lines.join(" ") === name.split(/\s+/).filter(Boolean).join(" ");
    if (whole) return { size, lines };
  }
  return { size: box.min, lines: at(box.min) };
}

/** Paint the label. Without a name (an empty bottle) it carries only the wordmark. */
export function drawLabel(ctx: Ctx, name: string | null, fonts: LabelFonts): void {
  const middle = LABEL_WIDTH / 2;
  ctx.clearRect(0, 0, LABEL_WIDTH, LABEL_HEIGHT);
  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.roundRect(2, 2, LABEL_WIDTH - 4, LABEL_HEIGHT - 4, CORNER);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  const text = name?.trim() ?? "";
  let wordmarkY = LABEL_HEIGHT / 2 + WORDMARK * 0.36;
  if (text) {
    const font = (size: number) => `400 ${(size / SCALE).toFixed(2)}px ${fonts.serif}`;
    const { size, lines } = fitName((part, at) => {
      ctx.font = font(at);
      return ctx.measureText(part).width * SCALE;
    }, text, NAME);
    ctx.font = font(size);
    ctx.fillStyle = INK;
    const lineHeight = size * NAME.lineHeight;
    // Centred on the letters themselves in the space above the rule.
    let y = 452 - ((lines.length - 1) * lineHeight) / 2 + size * 0.3;
    ctx.save();
    ctx.scale(SCALE, SCALE);
    for (const line of lines) {
      ctx.fillText(line, middle / SCALE, y / SCALE);
      y += lineHeight;
    }
    ctx.restore();
    ctx.fillStyle = FAINT_INK;
    ctx.fillRect(middle - 70, 856, 140, 5);
    wordmarkY = 984;
  }

  ctx.fillStyle = FAINT_INK;
  ctx.font = `600 ${WORDMARK}px ${fonts.sans}`;
  ctx.letterSpacing = `${Math.round(WORDMARK * 0.36)}px`;
  // Letter spacing trails the last letter; half of it back keeps the word centred.
  ctx.fillText("SCENTIQ", middle + WORDMARK * 0.18, wordmarkY);
  ctx.letterSpacing = "0px";
}
