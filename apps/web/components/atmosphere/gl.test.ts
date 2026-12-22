import { describe, expect, it, vi } from "vitest";

import { mountCanvas } from "./gl";

describe("mountCanvas", () => {
  it("steps aside when the graphics context is lost and draws again when it returns", () => {
    const canvas = document.createElement("canvas");
    const stop = vi.fn();
    const start = vi.fn(() => stop);
    const scene = mountCanvas(canvas, start);

    const lost = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(canvas.style.visibility).toBe("hidden");

    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(start).toHaveBeenCalledTimes(2);
    expect(canvas.style.visibility).toBe("");

    scene.unmount();
    expect(stop).toHaveBeenCalledTimes(2);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(start).toHaveBeenCalledTimes(2);
  });
});
