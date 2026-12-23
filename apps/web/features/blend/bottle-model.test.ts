import { describe, expect, it, vi } from "vitest";
import { bottleDescription, bottleSegments, wholePercents } from "./bottle-model";

const layers = [
  { id: "a", accord: "woody", sprays: 2 },
  { id: "b", accord: "citrus", sprays: 1 },
  { id: "c", accord: "amber", sprays: 1 },
] as const;

describe("bottle model", () => {
  it("weights each scent by its share of the sprays", () => {
    const segments = bottleSegments(layers, (accord) => `color-${accord}`);
    expect(segments.map((s) => s.share)).toEqual([0.5, 0.25, 0.25]);
    expect(segments[1].color).toBe("color-citrus");
  });
  it("falls back to equal shares when no sprays are known", () => {
    const segments = bottleSegments(layers.map((l) => ({ ...l, sprays: 0 })), () => "#000");
    expect(segments.every((s) => Math.abs(s.share - 1 / 3) < 1e-9)).toBe(true);
  });
  it("rounds shares to whole percentages that always add up to 100", () => {
    expect(wholePercents([2, 1])).toEqual([67, 33]);
    expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(wholePercents([0, 0])).toEqual([0, 0]);
  });
  it("describes the blend for assistive tech", () => {
    const stack = {
      score_percent: 82,
      items: [
        { fragrance: { name: "Anchor" } },
        { fragrance: { name: "Bridge" } },
        { fragrance: { name: "Accent" } },
      ],
    } as never;
    expect(bottleDescription(stack, layers)).toContain("82% match");
    expect(bottleDescription(stack, layers)).toContain("Anchor 50%");
    expect(bottleDescription(null, layers)).toBe("Cologne bottle");
  });
  /** Asks a fresh copy, since the answer is remembered. */
  async function ask(driver: string) {
    vi.resetModules();
    const { webglAvailable } = await import("./bottle-model");
    const loseContext = vi.fn();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ getExtension: () => ({ loseContext }), getParameter: () => driver } as never);
    return { webglAvailable, loseContext, getContext };
  }
  it("declines a driver that draws on the processor", async () => {
    for (const driver of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)", "llvmpipe (LLVM 15.0.7, 256 bits)", "Microsoft Basic Render Driver"]) {
      const { webglAvailable, getContext } = await ask(driver);
      expect(webglAvailable()).toBe(false);
      getContext.mockRestore();
    }
  });
  it("tests for WebGL once, and gives the test's context back", async () => {
    const { webglAvailable, loseContext, getContext } = await ask("ANGLE (Intel, Intel(R) UHD Graphics 630, D3D11)");
    for (let ask = 0; ask < 20; ask += 1) expect(webglAvailable()).toBe(true);
    expect(getContext).toHaveBeenCalledTimes(1);
    // A browser that would draw on the processor must say no.
    expect(getContext).toHaveBeenCalledWith("webgl2", { failIfMajorPerformanceCaveat: true });
    expect(loseContext).toHaveBeenCalledTimes(1);
    getContext.mockRestore();
  });
});
