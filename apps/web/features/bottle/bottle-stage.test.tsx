import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BottleReplicasProvider } from "@/components/bottle-replicas";

import { houseBottle } from "./generated";
import { BottleStage } from "./bottle-stage";

const { webgl, drawn } = vi.hoisted(() => ({ webgl: { on: true }, drawn: vi.fn() }));
vi.mock("@/features/blend/bottle-model", () => ({ webglAvailable: () => webgl.on }));
vi.mock("next/dynamic", () => ({
  default: () => function Scene(props: { onReady: () => void; onLost: () => void; print: unknown; spec: unknown }) {
    const { onReady } = props;
    drawn(props);
    useEffect(() => onReady(), [onReady]);
    return <button type="button" onClick={props.onLost}>lose context</button>;
  },
}));

const fragrance = { id: "1", name: "Another 13", brand: "Le Labo", imageUrl: "https://fimgs.net/mdimg/perfume/375x500.1.jpg", bottleCode: "another-13-1a2b3c4d" };
const show = (changes: Partial<typeof fragrance | { imageUrl: null }> = {}, replicas = true) =>
  render(<BottleReplicasProvider enabled={replicas}><BottleStage fragrance={{ ...fragrance, ...changes }} accord="musk" /></BottleReplicasProvider>);
const live = () => screen.getByTestId("bottle-stage").getAttribute("data-live");

beforeEach(() => {
  webgl.on = true;
  drawn.mockClear();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly seen: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.seen([{ isIntersecting: true }]); }
    disconnect() {}
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ spec: { ...houseBottle("slab", "musk"), art: [{ kind: "box", y: 10, w: 5, h: 5, fill: "#fff" }] } })));
});
afterEach(() => vi.unstubAllGlobals());

describe("BottleStage", () => {
  it("brings a matched bottle to life by itself and says whose model it is", async () => {
    show();
    await waitFor(() => expect(live()).toBe("true"));
    expect(fetch).toHaveBeenCalledWith("/api/bottles/another-13-1a2b3c4d/design", expect.anything());
    expect(drawn.mock.lastCall?.[0].print).toEqual({ ink: "/api/bottles/another-13-1a2b3c4d/ink", foil: null });
    expect(screen.getByText(/sizes are estimates\. Le Labo is not affiliated/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Turn the bottle left" })).toBeVisible();
  });

  it("keeps the photo and offers an unbranded bottle when there is no match, or replicas are off", async () => {
    show({}, false);
    expect(live()).toBe("false");
    expect(drawn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "3D bottle" }));
    await waitFor(() => expect(live()).toBe("true"));
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText(/unbranded ScentIQ bottle/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Photo" }));
    expect(live()).toBe("false");
  });

  it("falls back to the picture when 3D is unavailable, the design fails, or the context is lost", async () => {
    webgl.on = false;
    const { unmount } = show();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Another 13 by Le Labo" })).toBeVisible();
    unmount();
    webgl.on = true;
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
    const second = show();
    await waitFor(() => expect(screen.queryByRole("button")).not.toBeInTheDocument());
    expect(drawn).not.toHaveBeenCalled();
    second.unmount();
    show();
    await waitFor(() => expect(live()).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "lose context", hidden: true }));
    expect(live()).toBe("false");
    expect(screen.getByRole("img", { name: "Another 13 by Le Labo" })).toBeVisible();
  });
});
