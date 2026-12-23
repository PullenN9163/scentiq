import type { AccordKey } from "@/lib/accord";
import type { LayeringStackSuggestion } from "@/types/layering";

export type BottleLayer = { id: string; accord: AccordKey; sprays: number };

export type BottleSegment = {
  id: string;
  color: string;
  sprays: number;
  /** Share of the blend, 0-1. Shares always sum to 1. */
  share: number;
};

/** Each scent's colour and its share of the sprays, in application order. */
export function bottleSegments(
  layers: readonly BottleLayer[],
  colorOf: (accord: AccordKey) => string,
): BottleSegment[] {
  const total = layers.reduce((sum, layer) => sum + Math.max(layer.sprays, 0), 0);
  return layers.map((layer) => ({
    id: layer.id,
    color: colorOf(layer.accord),
    sprays: layer.sprays,
    share: total > 0 ? Math.max(layer.sprays, 0) / total : 1 / Math.max(layers.length, 1),
  }));
}

/** Shares as whole percentages that always add up to 100, however the thirds round. */
export function wholePercents(shares: readonly number[]): number[] {
  const total = shares.reduce((sum, share) => sum + share, 0);
  if (total <= 0) return shares.map(() => 0);
  const exact = shares.map((share) => (share / total) * 100);
  const whole = exact.map(Math.floor);
  let left = 100 - whole.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, rest: value - whole[index] })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    whole[index] += 1;
    left -= 1;
  }
  return whole;
}

export function bottleDescription(
  stack: Pick<LayeringStackSuggestion, "items" | "score_percent"> | null,
  layers: readonly BottleLayer[],
): string {
  const names = stack?.items.map((item) => item.fragrance.name) ?? [];
  const total = layers.reduce((sum, layer) => sum + layer.sprays, 0) || 1;
  const parts = layers.map(
    (layer, index) => `${names[index] ?? "Scent"} ${Math.round((layer.sprays / total) * 100)}%`,
  );
  return stack
    ? `Cologne bottle holding a ${stack.score_percent}% match blend: ${parts.join(", ")}`
    : "Cologne bottle";
}

let webgl: boolean | null = null;

/** Drivers that draw on the processor. Some browsers use one without saying it will be slow. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/**
 * Whether this browser can draw the 3D bottle. Asked once and remembered: every test makes a
 * graphics context, and browsers drop the oldest one (the bottle's own) when there are too many.
 * A browser that would draw it on the processor counts as unable: one frame can take seconds, and
 * the whole page waits for it.
 */
export function webglAvailable(): boolean {
  if (typeof document === "undefined") return false;
  if (webgl !== null) return webgl;
  try {
    const context = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    const driver = context?.getExtension("WEBGL_debug_renderer_info");
    webgl = Boolean(context) && !(driver && SOFTWARE.test(String(context?.getParameter(driver.UNMASKED_RENDERER_WEBGL))));
    context?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webgl = false;
  }
  return webgl;
}
