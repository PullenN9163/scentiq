/**
 * The bottle's lettering, printed straight onto the glass rather than on a paper label: the
 * scent names in bold black capitals, the wordmark etched (frosted) beneath, and the match
 * score. Drawn on a transparent canvas at print resolution so it stays sharp at 2x and up.
 */

export type LabelContent = {
  /** Scent names, bottom band first, as they are poured. */
  names: readonly string[];
  /** Match score, or null while the blend is being read. */
  percent: number | null;
};

export type LabelFonts = { serif: string; sans: string };

export const LABEL_WIDTH = 2048;
export const LABEL_HEIGHT = 1024;

/** Printing ink: near-black, fully opaque. */
export const INK = "#0b0b0c";
/** Etched glass: white light scattered by the frosted surface, partly see-through. */
export const ETCH = "rgba(255, 255, 255, 0.62)";

type Ctx = Pick<
  CanvasRenderingContext2D,
  "font" | "fillStyle" | "textAlign" | "textBaseline" | "measureText" | "fillText" | "clearRect"
> & { letterSpacing?: string };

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

/** The lines of names shown: at most three, the rest summarized. */
export function labelLines(names: readonly string[]): string[] {
  if (names.length === 0) return ["YOUR BLEND"];
  const upper = names.map((name) => name.toLocaleUpperCase());
  if (upper.length <= 3) return upper;
  return [upper[0], upper[1], `+ ${upper.length - 2} MORE`];
}

export function drawLabel(ctx: Ctx, content: LabelContent, fonts: LabelFonts): void {
  const W = LABEL_WIDTH;
  const H = LABEL_HEIGHT;
  // Text stays in the middle of the wrap, where the curve faces the viewer.
  const textWidth = W * 0.7;
  ctx.clearRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  // Names: one per line, all at the same size so the block reads as one title.
  const lines = labelLines(content.names);
  const maxSize = lines.length === 1 ? 230 : lines.length === 2 ? 180 : 146;
  const spacing = (size: number) => `${Math.round(size * 0.04)}px`;
  const nameFont = (size: number) => `600 ${size}px ${fonts.sans}`;
  let size = maxSize;
  for (const line of lines) {
    ctx.letterSpacing = spacing(size);
    size = Math.min(size, fitFontSize(ctx, line, textWidth, nameFont, size, 84));
  }
  const lineHeight = size * 1.08;
  const wordmark = Math.max(84, Math.round(size * 0.72));
  const score = Math.max(64, Math.round(size * 0.5));
  const block = lineHeight * lines.length + wordmark * 1.5 + score * 1.6;
  let y = (H - block) / 2 + size * 0.86;

  ctx.fillStyle = INK;
  ctx.font = nameFont(size);
  ctx.letterSpacing = spacing(size);
  for (const line of lines) {
    ctx.fillText(ellipsize(ctx, line, textWidth), W / 2, y);
    y += lineHeight;
  }

  // Wordmark, etched into the glass: wide-spaced and frosted.
  y += wordmark * 0.55;
  ctx.fillStyle = ETCH;
  ctx.font = `500 ${wordmark}px ${fonts.sans}`;
  ctx.letterSpacing = `${Math.round(wordmark * 0.28)}px`;
  ctx.fillText("SCENTIQ", W / 2 + wordmark * 0.14, y);

  // The match score, printed small and bold.
  y += score * 1.75;
  ctx.fillStyle = INK;
  ctx.font = `600 ${score}px ${fonts.sans}`;
  ctx.letterSpacing = `${Math.round(score * 0.16)}px`;
  ctx.fillText(content.percent === null ? "READING BLEND" : `${Math.round(content.percent)}% MATCH`, W / 2, y);
  ctx.letterSpacing = "0px";
}
