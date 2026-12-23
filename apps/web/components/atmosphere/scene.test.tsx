import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Scene } from "./scene";
import { Tilt } from "./tilt";

beforeEach(() => { vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })); });
afterEach(() => { vi.unstubAllGlobals(); delete document.documentElement.dataset.effects; });

describe("Scene", () => {
  it("is decoration only, and takes the accord's color", () => {
    const { container } = render(<Scene accord="woody" quiet />);
    const scene = container.firstElementChild as HTMLElement;
    expect(scene).toHaveAttribute("aria-hidden", "true");
    expect(scene).toHaveAttribute("data-quiet", "true");
    expect(scene.style.getPropertyValue("--ac")).toContain("woody");
  });
});

describe("Tilt", () => {
  const lean = (element: Element) => {
    element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    fireEvent(element, Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: 100, clientY: 0 }), { pointerType: "mouse" }));
  };
  it("leans to a mouse", async () => {
    const { container } = render(<Tilt>card</Tilt>);
    lean(container.firstElementChild!);
    await vi.waitFor(() => expect((container.firstElementChild as HTMLElement).style.transform).toMatch(/rotateY\([^0-]/));
  });
  it("stays flat when effects are reduced", async () => {
    document.documentElement.dataset.effects = "reduced";
    const { container } = render(<Tilt>card</Tilt>);
    lean(container.firstElementChild!);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect((container.firstElementChild as HTMLElement).style.transform).not.toMatch(/rotate/);
  });
});
