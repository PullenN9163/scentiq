import type { Art, BottleSpec, LettersFont } from "./spec.ts";

/** Families to draw each kind of lettering with. Stills use open lookalikes; the app uses its own fonts. */
export type ArtFonts = Record<LettersFont, string>;

type Context = CanvasRenderingContext2D;

function text(context: Context, art: Extract<Art, { kind: "text" }>, fonts: ArtFonts): void {
  const { text: words, size, color, font = "sans", spacing = 0, align = "center", width } = art;
  context.font = fonts[font].replace("{size}", `${size}px`);
  context.fillStyle = color;
  context.textBaseline = "alphabetic";
  context.textAlign = "left";
  context.letterSpacing = `${spacing}px`;
  const full = context.measureText(words).width - spacing;
  // Lettering with a known width is fitted to it, whatever font it is drawn in.
  const fit = width ? width / full : 1;
  context.scale(fit, 1);
  context.fillText(words, align === "center" ? -full / 2 : align === "right" ? -full : 0, 0);
}

/** Draws one mark with the canvas in millimetres, y down, and the origin at the mark. */
function mark(context: Context, art: Art, fonts: ArtFonts): void {
  if (art.kind === "text") return text(context, art, fonts);
  context.beginPath();
  if (art.kind === "box") context.roundRect(-art.w / 2, -art.h / 2, art.w, art.h, art.radius ?? 0);
  if (art.kind === "ring") context.arc(0, 0, art.r, 0, Math.PI * 2);
  const outline = art.kind === "path" ? new Path2D(art.d) : null;
  if (art.kind === "path") context.scale(art.scale, art.scale);
  if (art.fill) {
    context.fillStyle = art.fill;
    if (outline) context.fill(outline);
    else context.fill();
  }
  if (art.stroke) {
    context.strokeStyle = art.stroke;
    context.lineWidth = (art.line ?? 0.4) / (art.kind === "path" ? art.scale : 1);
    if (outline) context.stroke(outline);
    else context.stroke();
  }
}

/** The same mark in one tone: white where it is foil, black where it is ink. */
function asMask(art: Art): Art {
  const tone = art.foil ? "#ffffff" : "#000000";
  if (art.kind === "text") return { ...art, color: tone };
  return { ...art, fill: art.fill && tone, stroke: art.stroke && tone };
}

/**
 * Paints a bottle's front onto a canvas that covers its face, `scale` pixels to the millimetre.
 * `foil` paints the map of what is metal instead of the art itself.
 */
export function drawArt(canvas: HTMLCanvasElement, spec: BottleSpec, fonts: ArtFonts, scale = 12, foil = false): void {
  const { w, h } = spec.body;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const context = canvas.getContext("2d");
  if (!context) return;
  for (const art of (spec.art ?? []).map((each) => (foil ? asMask(each) : each))) {
    context.save();
    context.scale(scale, scale);
    context.translate(w / 2 + (art.x ?? 0), h - art.y);
    if ("turn" in art && art.turn) context.rotate((-art.turn * Math.PI) / 180);
    mark(context, art, fonts);
    context.restore();
  }
}
