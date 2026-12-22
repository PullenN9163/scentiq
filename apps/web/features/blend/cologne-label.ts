/**
 * The bottle's lettering, screen-printed straight onto the glass: the scents in small warm-white
 * capitals over an etched wordmark. It is quiet branding, not a readout; the match, the split and
 * the full names are in the page beside it. Drawn on a transparent canvas at print resolution.
 */

export type LabelFonts = { serif: string; sans: string };

export const LABEL_WIDTH = 2048;
export const LABEL_HEIGHT = 1024;

/** Screen-printing ink: warm white, which reads on every tint and on empty glass. */
export const INK = "rgba(250, 243, 230, 0.94)";
/** Etched glass: white light scattered by the frosted surface, partly see-through. */
export const ETCH = "rgba(255, 250, 240, 0.74)";

/** Text stays in the middle of the wrap, where the curve still faces the viewer. */
const TEXT_WIDTH = LABEL_WIDTH * 0.64;
const NAME_MAX = 112;
const NAME_MIN = 72;

type Ctx = Pick<
  CanvasRenderingContext2D,
  "font" | "fillStyle" | "textAlign" | "textBaseline" | "measureText" | "fillText" | "clearRect" | "fillRect"
> & { letterSpacing?: string; shadowColor?: string; shadowBlur?: number };

/** Largest font size, between min and max, at which the text fits the width. */
export function fitFontSize(
  ctx: Pick<CanvasRenderingContext2D, "font" | "measureText">,
  text: string,
  maxWidth: number,
  font: (size: number) => string,
  max: number,
  min: number,
): number {
  for (let size = max; size > min; size -= 4) {
    ctx.font = font(size);
    if (ctx.measureText(text).width <= maxWidth) return size;
  }
  ctx.font = font(min);
  return min;
}

/** Trim text with an ellipsis until it fits. */
export function ellipsize(ctx: Pick<CanvasRenderingContext2D, "measureText">, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Break a name over at most `lines` lines at its spaces; only the last can need an ellipsis. */
export function wrapName(ctx: Pick<CanvasRenderingContext2D, "measureText">, name: string, maxWidth: number, lines = 2): string[] {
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

export function drawLabel(ctx: Ctx, names: readonly string[], fonts: LabelFonts): void {
  const middle = LABEL_WIDTH / 2;
  ctx.clearRect(0, 0, LABEL_WIDTH, LABEL_HEIGHT);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  // All names share one size, so the block reads as one print. A name too long for a line wraps.
  const upper = names.slice(0, 3).map((name) => name.trim().toLocaleUpperCase()).filter(Boolean);
  const font = (size: number) => `600 ${size}px ${fonts.sans}`;
  let size = NAME_MAX;
  for (const name of upper) {
    ctx.letterSpacing = `${Math.round(size * 0.1)}px`;
    size = Math.min(size, fitFontSize(ctx, name, TEXT_WIDTH, font, size, NAME_MIN));
  }
  ctx.font = font(size);
  ctx.letterSpacing = `${Math.round(size * 0.1)}px`;
  const lines = upper.flatMap((name) => wrapName(ctx, name, TEXT_WIDTH));
  const lineHeight = size * 1.42;
  const wordmark = 66;
  const gap = lines.length ? 108 : 0;
  let y = (LABEL_HEIGHT - (lines.length * lineHeight + gap + wordmark)) / 2 + size * 0.8;

  // The print's own faint shadow on the liquid behind it, which keeps it readable on a pale blend.
  ctx.shadowColor = "rgba(38, 26, 12, 0.55)";
  ctx.shadowBlur = 16;
  ctx.fillStyle = INK;
  for (const line of lines) {
    ctx.fillText(line, middle, y);
    y += lineHeight;
  }

  ctx.fillStyle = ETCH;
  if (lines.length) ctx.fillRect(middle - 44, y - size * 0.42, 88, 3);
  y += gap - size * 0.3;
  ctx.font = `500 ${wordmark}px ${fonts.sans}`;
  ctx.letterSpacing = `${Math.round(wordmark * 0.42)}px`;
  // Letter spacing trails the last letter; half of it back keeps the word centred.
  ctx.fillText("SCENTIQ", middle + wordmark * 0.21, y);
  ctx.letterSpacing = "0px";
  ctx.shadowBlur = 0;
}
