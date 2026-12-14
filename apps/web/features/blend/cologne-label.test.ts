import { describe, expect, it, vi } from "vitest";
import { ETCH, INK, drawLabel, ellipsize, fitFontSize, labelLines } from "./cologne-label";

/** A canvas stand-in whose text is 0.5em wide per character, recording what is printed in which ink. */
function fakeContext() {
  const printed: { text: string; fill: string; font: string }[] = [];
  const ctx = {
    font: "10px serif",
    fillStyle: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    measureText(text: string) {
      const size = Number(/(\d+)px/.exec(ctx.font)?.[1] ?? 10);
      return { width: text.length * size * 0.5 } as TextMetrics;
    },
    fillText: vi.fn((text: string) => printed.push({ text, fill: String(ctx.fillStyle), font: ctx.font })),
    clearRect: vi.fn(),
  };
  return { ctx, printed };
}

const fonts = { serif: "Georgia, serif", sans: "system-ui, sans-serif" };

describe("printed glass lettering", () => {
  it("shows up to three names in capitals and summarizes the rest", () => {
    expect(labelLines([])).toEqual(["YOUR BLEND"]);
    expect(labelLines(["Oud Wood", "Neroli"])).toEqual(["OUD WOOD", "NEROLI"]);
    expect(labelLines(["A", "B", "C", "D", "E"])).toEqual(["A", "B", "+ 3 MORE"]);
  });

  it("uses the largest type that fits, down to a readable minimum", () => {
    const { ctx } = fakeContext();
    const font = (size: number) => `${size}px serif`;
    expect(fitFontSize(ctx, "Short", 1000, font, 160, 80)).toBe(160);
    expect(fitFontSize(ctx, "Fourteen chars", 1000, font, 160, 80)).toBe(140);
    expect(fitFontSize(ctx, "x".repeat(200), 1000, font, 160, 80)).toBe(80);
  });

  it("trims what still does not fit with an ellipsis", () => {
    const { ctx } = fakeContext();
    ctx.font = "100px serif";
    expect(ellipsize(ctx, "Tiny", 1000)).toBe("Tiny");
    const cut = ellipsize(ctx, "An extremely long fragrance name", 1000);
    expect(cut.endsWith("…")).toBe(true);
    expect(ctx.measureText(cut).width).toBeLessThanOrEqual(1000);
  });

  it("prints names in black ink at one size, etches the wordmark and prints the score", () => {
    const { ctx, printed } = fakeContext();
    drawLabel(ctx as never, { names: ["Oud Wood", "Bergamot Twenty Two"], percent: 86.4 }, fonts);
    const byText = Object.fromEntries(printed.map((entry) => [entry.text, entry]));
    expect(byText["OUD WOOD"].fill).toBe(INK);
    expect(byText["OUD WOOD"].font).toBe(byText["BERGAMOT TWENTY TWO"].font);
    expect(byText.SCENTIQ.fill).toBe(ETCH);
    expect(byText["86% MATCH"].fill).toBe(INK);
    expect(ctx.clearRect).toHaveBeenCalled();
  });

  it("says the blend is being read when there is no score yet", () => {
    const { ctx, printed } = fakeContext();
    drawLabel(ctx as never, { names: ["Oud Wood"], percent: null }, fonts);
    expect(printed.map((entry) => entry.text)).toContain("READING BLEND");
  });
});
