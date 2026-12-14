import { describe, expect, it, vi } from "vitest";
import { drawLabel, ellipsize, fitFontSize, labelLines } from "./cologne-label";

/** A canvas stand-in whose text is 0.5em wide per character. */
function fakeContext() {
  const ctx = {
    font: "10px serif",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    textAlign: "start",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    measureText(text: string) {
      const size = Number(/(\d+)px/.exec(ctx.font)?.[1] ?? 10);
      return { width: text.length * size * 0.5 } as TextMetrics;
    },
    fillText: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
  };
  return ctx;
}

const fonts = { serif: "Georgia, serif", sans: "system-ui, sans-serif" };

describe("cologne label", () => {
  it("shows up to three names and summarizes the rest", () => {
    expect(labelLines([])).toEqual(["Your blend"]);
    expect(labelLines(["A", "B", "C"])).toEqual(["A", "B", "C"]);
    expect(labelLines(["A", "B", "C", "D", "E"])).toEqual(["A", "B", "+ 3 more"]);
  });

  it("uses the largest type that fits, down to a readable minimum", () => {
    const ctx = fakeContext();
    const font = (size: number) => `${size}px serif`;
    expect(fitFontSize(ctx, "Short", 1000, font, 160, 80)).toBe(160);
    expect(fitFontSize(ctx, "Fourteen chars", 1000, font, 160, 80)).toBe(140);
    expect(fitFontSize(ctx, "x".repeat(200), 1000, font, 160, 80)).toBe(80);
  });

  it("trims what still does not fit with an ellipsis", () => {
    const ctx = fakeContext();
    ctx.font = "100px serif";
    expect(ellipsize(ctx, "Tiny", 1000)).toBe("Tiny");
    const cut = ellipsize(ctx, "An extremely long fragrance name", 1000);
    expect(cut.endsWith("…")).toBe(true);
    expect(ctx.measureText(cut).width).toBeLessThanOrEqual(1000);
  });

  it("prints each scent and the match score", () => {
    const ctx = fakeContext();
    drawLabel(ctx as never, { names: ["Oud Wood", "Neroli"], percent: 86.4 }, fonts);
    const printed = ctx.fillText.mock.calls.map(([text]) => text);
    expect(printed).toEqual(expect.arrayContaining(["SCENTIQ", "Oud Wood", "Neroli", "86%", "BLEND MATCH"]));
  });

  it("says the blend is being read when there is no score yet", () => {
    const ctx = fakeContext();
    drawLabel(ctx as never, { names: ["Oud Wood"], percent: null }, fonts);
    const printed = ctx.fillText.mock.calls.map(([text]) => text);
    expect(printed).toEqual(expect.arrayContaining(["—", "READING BLEND"]));
  });
});
