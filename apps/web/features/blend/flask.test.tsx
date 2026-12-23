import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mixedColor, surfaceTop } from "./blend-bottle";
import { Flask, type FlaskLayer } from "./flask";

const layers: FlaskLayer[] = [
  { id: "a", accord: "woody", sprays: 2 },
  { id: "b", accord: "amber", sprays: 1 },
];

describe("still flask", () => {
  it("raises the surface with the fill", () => {
    expect(surfaceTop(0.85)).toBeLessThan(surfaceTop(0.4));
    expect(surfaceTop(2)).toBe(surfaceTop(1));
  });

  it("holds one liquid, its colour mixed by share of the sprays", () => {
    expect(mixedColor(layers)).toBe("color-mix(in oklab, var(--chart-woody), var(--chart-amber) 33%)");
    expect(mixedColor([])).toBe("");
    render(<Flask layers={layers} fill={0.85} />);
    expect(screen.getAllByTestId("flask-liquid")).toHaveLength(1);
  });

  it("is empty when nothing is chosen", () => {
    render(<Flask layers={[]} fill={0} />);
    expect(screen.queryByTestId("flask-liquid")).toBeNull();
    expect(screen.queryByTestId("flask-label")).toBeNull();
  });

  it("carries the blend's name on its label, over two lines when it is long", () => {
    render(<Flask layers={layers} name="Amber Dusk at Midnight" fill={0.85} />);
    const lines = [...screen.getByTestId("flask-label").querySelectorAll("text")].map((line) => line.textContent);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe("Amber Dusk at Midnight");
  });
});
