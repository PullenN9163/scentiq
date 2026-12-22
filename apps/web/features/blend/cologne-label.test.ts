import { describe, expect, it, vi } from "vitest";
import { BOTTLE } from "./bottle-geometry";
import { FAINT_INK, INK, LABEL_ARC, LABEL_TALL, LABEL_Y, PAPER, drawLabel, ellipsize, fitName, wrapName } from "./cologne-label";

/** A canvas stand-in whose text is 0.5em wide per character, recording what is printed in which ink. */
function fakeContext() {
  const printed: { text: string; fill: string; font: string }[] = [];
  const filled: string[] = [];
  const ctx = {
    font: "10px serif",
    fillStyle: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    measureText(text: string) {
      const size = Number(/([\d.]+)px/.exec(ctx.font)?.[1] ?? 10);
      return { width: text.length * size * 0.5 } as TextMetrics;
    },
    fillText: vi.fn((text: string) => printed.push({ text, fill: String(ctx.fillStyle), font: ctx.font })),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(() => filled.push(String(ctx.fillStyle))),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
  };
  return { ctx, printed, filled };
}

const fonts = { serif: "Georgia, serif", sans: "system-ui, sans-serif" };

/** Relative luminance contrast between two hex colours. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, index) => sum + v * [0.2126, 0.7152, 0.0722][index], 0);
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe("the paper label", () => {
  it("wraps a long name over two lines and trims only what is left", () => {
    const { ctx } = fakeContext();
    ctx.font = "100px serif";
    expect(wrapName(ctx, "Oud Wood", 1000)).toEqual(["Oud Wood"]);
    expect(wrapName(ctx, "Eau de Parfum Intense", 700)).toEqual(["Eau de Parfum", "Intense"]);
    const long = wrapName(ctx, "L’Eau d’Issey Pour Homme Eau de Toilette Intense Édition", 900);
    expect(long).toHaveLength(2);
    expect(long[1].endsWith("…")).toBe(true);
    for (const line of long) expect(ctx.measureText(line).width).toBeLessThanOrEqual(900);
  });

  it("sets the whole name in the largest type that fits, over more lines when that is bigger", () => {
    const measure = (text: string, size: number) => text.length * size * 0.5;
    const box = { width: 1000, height: 600, max: 300, min: 100, lineHeight: 1 };
    expect(fitName(measure, "Dusk", box)).toEqual({ size: 300, lines: ["Dusk"] });
    expect(fitName(measure, "Amber Dusk", box)).toEqual({ size: 300, lines: ["Amber", "Dusk"] });
    const long = fitName(measure, "Bergamot and Vetiver at Midnight", box);
    expect(long.lines.join(" ")).toBe("Bergamot and Vetiver at Midnight");
    expect(long.lines.length * long.size).toBeLessThanOrEqual(600);
    for (const line of long.lines) expect(measure(line, long.size)).toBeLessThanOrEqual(1000);
  });

  it("stops at a readable size and trims a name that is still too long", () => {
    const measure = (text: string, size: number) => text.length * size * 0.5;
    const { size, lines } = fitName(measure, "word ".repeat(80), { width: 1000, height: 600, max: 300, min: 100, lineHeight: 1 });
    expect(size).toBe(100);
    expect(lines).toHaveLength(6);
    expect(lines[5].endsWith("…")).toBe(true);
  });

  it("trims what still does not fit with an ellipsis", () => {
    const { ctx } = fakeContext();
    ctx.font = "100px serif";
    expect(ellipsize(ctx, "Tiny", 1000)).toBe("Tiny");
    const cut = ellipsize(ctx, "An extremely long fragrance name", 1000);
    expect(cut.endsWith("…")).toBe(true);
    expect(ctx.measureText(cut).width).toBeLessThanOrEqual(1000);
  });

  it("prints the blend's name in dark ink on opaque paper, over a quieter wordmark", () => {
    const { ctx, printed, filled } = fakeContext();
    drawLabel(ctx as never, "Amber Dusk", fonts);
    expect(filled).toEqual([PAPER]);
    const name = printed.filter((entry) => entry.fill === INK).map((entry) => entry.text).join(" ");
    expect(name).toBe("Amber Dusk");
    expect(printed.at(-1)).toMatchObject({ text: "SCENTIQ", fill: FAINT_INK });
    expect(contrast(INK, PAPER)).toBeGreaterThan(12);
  });

  it("carries only the wordmark when the bottle is empty", () => {
    const { ctx, printed } = fakeContext();
    drawLabel(ctx as never, null, fonts);
    expect(printed.map((entry) => entry.text)).toEqual(["SCENTIQ"]);
  });

  it("sits halfway up the glass, on its straight wall", () => {
    expect(LABEL_Y - BOTTLE.base).toBeCloseTo(BOTTLE.neckBase - LABEL_Y);
    expect(LABEL_Y + LABEL_TALL / 2).toBeLessThan(BOTTLE.shoulder);
    expect(LABEL_Y - LABEL_TALL / 2).toBeGreaterThan(BOTTLE.base + BOTTLE.heel);
  });

  it("wraps no further round than the front of the bottle, where it can be read", () => {
    expect(LABEL_ARC).toBeLessThan(Math.PI * 0.6);
  });
});
