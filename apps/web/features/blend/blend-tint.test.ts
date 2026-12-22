import { describe, expect, it } from "vitest";

import { blendDensity, colorDensity, throughDepth } from "./blend-tint";

const amber = { color: "#c9892f", share: 0.5 };
const teal = { color: "#5d9ea6", share: 0.5 };

describe("blend tint", () => {
  it("adds absorptions, weighted by sprays, whatever the order", () => {
    expect(blendDensity([amber, teal])).toEqual(blendDensity([teal, amber]));
    const mostlyAmber = blendDensity([{ ...amber, share: 3 }, { ...teal, share: 1 }]);
    const [a, t] = [colorDensity(amber.color), colorDensity(teal.color)];
    mostlyAmber.forEach((value, channel) => expect(value).toBeCloseTo(a[channel] * 0.75 + t[channel] * 0.25, 9));
  });

  it("follows Beer-Lambert: twice the depth absorbs twice over, and thin edges stay clear", () => {
    const density = colorDensity(amber.color);
    const once = throughDepth(density, 0.4);
    throughDepth(density, 0.8).forEach((value, channel) => expect(value).toBeCloseTo(once[channel] ** 2, 9));
    throughDepth(density, 0).forEach((value) => expect(value).toBe(1));
    // Amber lets red through and holds back blue.
    expect(once[0]).toBeGreaterThan(once[2]);
  });

  it("copes with no parts, black and unknown colours", () => {
    for (const density of [blendDensity([]), colorDensity("#000"), colorDensity("not a colour")]) {
      expect(density.every((value) => Number.isFinite(value) && value >= 0 && value < 6)).toBe(true);
    }
  });
});
