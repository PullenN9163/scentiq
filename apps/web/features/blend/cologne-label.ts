/**
 * The bottle's label, drawn on a canvas at print resolution so it stays sharp at 2x and up.
 * Every pass shares one layout, so the scene can draw it again with other colours as masks:
 * one marks the gold-foil parts (frame, rules, wordmark) so only those are metallic and raised,
 * another sets the gloss of paper, ink and foil.
 */

export type LabelContent = {
  /** Scent names, bottom band first, as they are poured. */
  names: readonly string[];
  /** Match score, or null while the blend is being read. */
  percent: number | null;
};

export type LabelFonts = { serif: string; sans: string };

export const LABEL_WIDTH = 2048;
export const LABEL_HEIGHT = 1600;

/** Colours for one pass of the label. The scene draws it three times: colour, foil mask, gloss. */
export type LabelPalette = { background: string; foil: string; ink: string; soft: string };

export const PRINT_PALETTE: LabelPalette = { background: "#f7f2e8", foil: "#b8914f", ink: "#17130f", soft: "#4e443b" };

type Ctx = Pick<
  CanvasRenderingContext2D,
  | "font"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "textAlign"
  | "textBaseline"
  | "measureText"
  | "fillText"
  | "fillRect"
  | "strokeRect"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "stroke"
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
  if (names.length === 0) return ["Your blend"];
  if (names.length <= 3) return [...names];
  return [names[0], names[1], `+ ${names.length - 2} more`];
}

export function drawLabel(ctx: Ctx, content: LabelContent, fonts: LabelFonts, palette: LabelPalette = PRINT_PALETTE): void {
  const W = LABEL_WIDTH;
  const H = LABEL_HEIGHT;
  const { foil: on, ink, soft } = palette;
  const textWidth = W * 0.84;

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, W, H);

  // Gold foil frame: a bold outer line and a fine inner one.
  ctx.strokeStyle = on;
  ctx.lineWidth = 16;
  ctx.strokeRect(30, 30, W - 60, H - 60);
  ctx.lineWidth = 5;
  ctx.strokeRect(60, 60, W - 120, H - 120);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  // Wordmark, letter-spaced in foil.
  ctx.fillStyle = on;
  ctx.font = `600 84px ${fonts.sans}`;
  ctx.letterSpacing = "30px";
  ctx.fillText("SCENTIQ", W / 2 + 15, 196);
  ctx.letterSpacing = "0px";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 170, 242);
  ctx.lineTo(W / 2 + 170, 242);
  ctx.stroke();

  // Scent names, one per line, each as large as fits.
  const lines = labelLines(content.names);
  const lineHeight = lines.length === 1 ? 280 : lines.length === 2 ? 230 : 192;
  const maxSize = lines.length === 1 ? 240 : lines.length === 2 ? 196 : 168;
  const nameFont = (size: number) => `500 ${size}px ${fonts.serif}`;
  const block = lineHeight * lines.length;
  const top = 266 + (600 - block) / 2;
  ctx.fillStyle = ink;
  lines.forEach((line, index) => {
    const size = fitFontSize(ctx, line, textWidth, nameFont, maxSize, 88);
    ctx.font = nameFont(size);
    ctx.fillText(ellipsize(ctx, line, textWidth), W / 2, top + lineHeight * index + lineHeight * 0.74);
  });

  // The match score: the largest thing on the label.
  ctx.strokeStyle = on;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 400, 916);
  ctx.lineTo(W / 2 + 400, 916);
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.font = `600 360px ${fonts.serif}`;
  ctx.fillText(content.percent === null ? "—" : `${Math.round(content.percent)}%`, W / 2, 1300);

  ctx.fillStyle = soft;
  ctx.font = `600 80px ${fonts.sans}`;
  ctx.letterSpacing = "20px";
  ctx.fillText(content.percent === null ? "READING BLEND" : "BLEND MATCH", W / 2 + 10, 1450);
  ctx.letterSpacing = "0px";
}
