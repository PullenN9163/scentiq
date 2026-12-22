import { describe, expect, it, vi } from "vitest";
import { ETCH, INK, drawLabel, ellipsize, fitFontSize, wrapName } from "./cologne-label";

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
    fillRect: vi.fn(),
  };
  return { ctx, printed };
}

const fonts = { serif: "Georgia, serif", sans: "system-ui, sans-serif" };

describe("printed glass lettering", () => {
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

  it("prints names at one size over the etched wordmark, and never a score", () => {
    const { ctx, printed } = fakeContext();
    drawLabel(ctx as never, ["Oud Wood", "Thé Noir 29"], fonts);
    const byText = Object.fromEntries(printed.map((entry) => [entry.text, entry]));
    expect(byText["OUD WOOD"].fill).toBe(INK);
    expect(byText["OUD WOOD"].font).toBe(byText["THÉ NOIR 29"].font);
    expect(byText.SCENTIQ.fill).toBe(ETCH);
    expect(printed.some((entry) => /%|MATCH|READING/.test(entry.text))).toBe(false);
    expect(ctx.clearRect).toHaveBeenCalled();
  });

  it("carries only the wordmark when the bottle is empty", () => {
    const { ctx, printed } = fakeContext();
    drawLabel(ctx as never, [], fonts);
    expect(printed.map((entry) => entry.text)).toEqual(["SCENTIQ"]);
  });
});
