import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fragranceSummary } from "@/test/catalog-fixtures";
import type { CollectionItem } from "@/types/api";
import type { LayeringStackSuggestion } from "@/types/layering";

import { BlendStudio } from "./blend-studio";
import { initialBlend } from "./blend-state";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const layering = vi.hoisted(() => ({ evaluateLayerStack: vi.fn(), tuneLayerStack: vi.fn(), getLayeringIntelligence: vi.fn(), saveLayerStack: vi.fn(), logLayerStackWear: vi.fn(), rateLayerStackWear: vi.fn() }));
vi.mock("@/lib/server/layering-actions", () => layering);

const names = ["Cedar Drift", "Amber Hour", "Silver Mist", "Night Fig"];
const owned: CollectionItem[] = names.map((name, index) => ({
  id: `item-${index}`, fragrance: fragranceSummary({ id: `00000000-0000-4000-8000-00000000000${index + 1}`, name, top_accords: ["Woody"] }),
  ownership_type: "bottle", status: "owned", bottle_size_ml: 100, remaining_ml: 50, user_rating: null, purchase_price: null, purchase_date: null, custom_longevity: null, custom_projection: null,
}));

function reading(ids: string[]): LayeringStackSuggestion {
  const items = ids.map((id, index) => ({ fragrance: owned.find((item) => item.fragrance.id === id)!.fragrance, role: index ? "accent" : "anchor", application_order: index + 1, suggested_sprays: index ? 1 : 2 }));
  return { items, mode: "balanced", goal: null, score: 0.78, verdict: "Strong fit", shared_notes: ["Cedar"], bridge_signals: [], explanation: { why_they_fit: [], what_changes: [], watch_out_for: [] }, warnings: [], evidence_summary: "Some information missing" } as unknown as LayeringStackSuggestion;
}

beforeEach(() => {
  // jsdom has no canvas; mist is skipped without one.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  layering.evaluateLayerStack.mockImplementation(async (ids: string[]) => reading(ids));
  layering.tuneLayerStack.mockImplementation(async (ids: string[]) => ({ suggestion: reading(ids), swaps: [], best_swap: null, alternatives: [] }));
});

describe("BlendStudio", () => {
  it("adds and removes bottles from the keyboard and reads the blend", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend()} />);
    expect(screen.getByRole("heading", { name: "Choose your first fragrance" })).toBeInTheDocument();
    const shelf = screen.getByRole("list", { name: "Your shelf" });
    const cedar = within(shelf).getByRole("button", { name: "Add Cedar Drift" });
    cedar.focus();
    await user.keyboard("{Enter}");
    expect(within(shelf).getByRole("button", { name: "Remove Cedar Drift" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Now choose a second" })).toBeInTheDocument();

    await user.keyboard("{ArrowRight}");
    expect(within(shelf).getByRole("button", { name: "Add Amber Hour" })).toHaveFocus();
    await user.keyboard(" ");
    await waitFor(() => expect(screen.getByText("Strong fit")).toBeInTheDocument(), { timeout: 2000 });
    expect(layering.evaluateLayerStack).toHaveBeenLastCalledWith([owned[0].fragrance.id, owned[1].fragrance.id], "balanced", null);
    expect(screen.getByText("78")).toBeInTheDocument();
    const steps = within(screen.getByRole("list", { name: "Recipe, in application order" })).getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent("01Cedar Drift");
    expect(steps[0]).toHaveTextContent("2 sprays67%");
    expect(steps[1]).toHaveTextContent("1 spray33%");

    await user.click(within(shelf).getByRole("button", { name: "Remove Cedar Drift" }));
    expect(within(shelf).getByRole("button", { name: "Add Cedar Drift" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { name: "Now choose a second" })).toBeInTheDocument();
  });

  it("keeps the preset and mode controls reachable by name", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [owned[0].fragrance.id, owned[1].fragrance.id] })} />);
    const tilt = screen.getAllByRole("group", { name: "Make it" })[0];
    await user.click(within(tilt).getByRole("button", { name: "Warmer" }));
    expect(within(tilt).getByRole("button", { name: "Warmer" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(tilt).getByRole("button", { name: "Warmer" }));
    expect(within(tilt).getByRole("button", { name: "Warmer" })).toHaveAttribute("aria-pressed", "false");
  });

  it("offers the empty room when fewer than two bottles are owned", () => {
    render(<BlendStudio owned={owned.slice(0, 1)} saved={[]} start={initialBlend()} />);
    expect(screen.getByRole("heading", { name: "Add fragrances to your shelf to start blending" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Collection" })).toHaveAttribute("href", "/collection");
  });
});

describe("BlendStudio saving and wearing", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  const ids = [owned[0].fragrance.id, owned[1].fragrance.id];
  const saved = (id: string, members: string[]) => ({ id, name: "Amber Dusk", notes: null, wear_count: 0, average_rating: null, last_worn_at: null, created_at: "2026-11-01T00:00:00Z", suggestion: { items: members.map((fragrance, index) => ({ fragrance: owned.find((item) => item.fragrance.id === fragrance)!.fragrance, role: "anchor", application_order: index + 1, suggested_sprays: 1 })), mode: "balanced", goal: null } }) as unknown as import("@/types/layering").SavedLayeringStack;

  it("labels the bottle with a lone scent's name, then the blend's", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[saved("existing-blend", ids)]} start={initialBlend()} />);
    const label = () => [...(screen.queryByTestId("flask-label")?.querySelectorAll("text") ?? [])].map((line) => line.textContent).join(" ");
    const shelf = screen.getByRole("list", { name: "Your shelf" });
    expect(label()).toBe("");
    await user.click(within(shelf).getByRole("button", { name: "Add Cedar Drift" }));
    expect(label()).toBe("Cedar Drift");
    await user.click(within(shelf).getByRole("button", { name: "Add Amber Hour" }));
    expect(label()).toBe("Amber Dusk");
    expect(screen.getByRole("heading", { name: "Amber Dusk" })).toBeInTheDocument();
  });

  it("saves the flask under a generated name and reports the save", async () => {
    const user = userEvent.setup();
    layering.saveLayerStack.mockResolvedValue({ id: "new-blend" });
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids })} />);
    await waitFor(() => expect(screen.getByText("Strong fit")).toBeInTheDocument(), { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: "Save blend" }));
    const dialog = await screen.findByRole("dialog", { name: "Save blend" });
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toMatch(/^\S+ \S+$/);
    await user.click(within(dialog).getByRole("button", { name: "Save blend" }));
    await waitFor(() => expect(layering.saveLayerStack).toHaveBeenCalledWith(ids, "balanced", null, expect.any(String), undefined));
  });

  it("offers the existing blend instead of saving an identical one", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[saved("existing-blend", ids)]} start={initialBlend({ ids })} />);
    await waitFor(() => expect(screen.getByText("Strong fit")).toBeInTheDocument(), { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: "Save blend" }));
    const dialog = await screen.findByRole("dialog", { name: "Save blend" });
    expect(within(dialog).getByText(/already saved this blend as/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Open it" })).toBeInTheDocument();
    expect(layering.saveLayerStack).not.toHaveBeenCalled();
  });

  it("saves and wears an unsaved blend, then rates the wear", async () => {
    const user = userEvent.setup();
    layering.saveLayerStack.mockResolvedValue({ id: "new-blend" });
    layering.logLayerStackWear.mockResolvedValue({ id: "wear-1", stack_id: "new-blend", rating: null, notes: null, worn_at: "2026-11-14T12:00:00Z" });
    layering.rateLayerStackWear.mockResolvedValue({ id: "wear-1" });
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids })} />);
    await waitFor(() => expect(screen.getByText("Strong fit")).toBeInTheDocument(), { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: "Save and wear" }));
    const dialog = await screen.findByRole("dialog", { name: "Save and wear" });
    await user.click(within(dialog).getByRole("button", { name: "Save and wear" }));
    await waitFor(() => expect(layering.logLayerStackWear).toHaveBeenCalledWith("new-blend", null, ""));
    const ratings = await screen.findByRole("dialog", { name: "How did it wear?" });
    await user.click(within(ratings).getByRole("button", { name: "Rate 4 of 5" }));
    await waitFor(() => expect(layering.rateLayerStackWear).toHaveBeenCalledWith("new-blend", "wear-1", 4));
  });
});

describe("BlendStudio blends with zones, pairings and a seeded Surprise me", () => {
  it("lists where to spray, researched pairings and what the preset did for a blend saved before scores were explained", async () => {
    const user = userEvent.setup();
    layering.evaluateLayerStack.mockImplementation(async (ids: string[]) => {
      const base = reading(ids);
      return {
        ...base,
        items: base.items.map((item, index) => ({
          ...item,
          zones: [{ zone: index === 0 ? "chest" : "wrists", sprays: item.suggested_sprays }],
        })),
        pairing_evidence: ["Vetiver + cedar: dry woods that deepen each other."],
        filter_effects: ["Warmer: favours Amber Hour (62% goal match)."],
      } as LayeringStackSuggestion;
    });
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [owned[0].fragrance.id, owned[1].fragrance.id] })} />);
    await waitFor(() => expect(screen.getByText("Strong fit")).toBeInTheDocument(), { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: "Why it works" }));
    expect(screen.getByRole("list", { name: "Where to spray" })).toHaveTextContent("Chest ×2");
    expect(screen.getByText("Vetiver + cedar: dry woods that deepen each other.")).toBeInTheDocument();
    expect(screen.getByText(/Warmer: favours Amber Hour/)).toBeInTheDocument();
  });

  it("asks for a fresh random blend with a seed each time", async () => {
    const user = userEvent.setup();
    layering.getLayeringIntelligence.mockResolvedValue({ supported_goals: [], saved: [], suggestions: [reading([owned[0].fragrance.id, owned[1].fragrance.id])] });
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend()} />);
    await user.click(screen.getByRole("button", { name: "Surprise me" }));
    await waitFor(() => expect(layering.getLayeringIntelligence).toHaveBeenCalledWith(expect.objectContaining({ surpriseSeed: expect.any(Number) })));
  });
});

describe("BlendStudio replacing, pending readings and the spray preview", () => {
  const id = (index: number) => owned[index].fragrance.id;
  const recipe = () => within(screen.getByRole("list", { name: "Recipe, in application order" })).getAllByRole("listitem").map((step) => step.querySelector("strong")?.textContent);
  beforeEach(() => { vi.clearAllMocks(); });

  it("asks which of three a fourth replaces, and can undo it", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [id(0), id(1), id(2)] })} />);
    await screen.findByText("Strong fit", undefined, { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: "Add Night Fig" }));
    let dialog = await screen.findByRole("dialog", { name: "Which one should it replace?" });
    await user.click(within(dialog).getByRole("button", { name: "Keep these three" }));
    expect(recipe()).toEqual(["Cedar Drift", "Amber Hour", "Silver Mist"]);

    await user.click(screen.getByRole("button", { name: "Add Night Fig" }));
    dialog = await screen.findByRole("dialog", { name: "Which one should it replace?" });
    await user.click(within(dialog).getByRole("button", { name: "Replace Amber Hour" }));
    expect(recipe()).toEqual(["Cedar Drift", "Night Fig", "Silver Mist"]);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(recipe()).toEqual(["Cedar Drift", "Amber Hour", "Silver Mist"]);
  });

  it("never shows an old score while a new reading is on its way", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [id(0), id(1)] })} />);
    await screen.findByText("Strong fit", undefined, { timeout: 2000 });
    let answer: (value: LayeringStackSuggestion) => void = () => {};
    layering.tuneLayerStack.mockImplementationOnce(() => new Promise((resolve) => { answer = (suggestion) => resolve({ suggestion, swaps: [], best_swap: null, alternatives: [] }); }));
    await user.click(within(screen.getAllByRole("group", { name: "Make it" })[0]).getByRole("button", { name: "Warmer" }));
    expect(screen.queryByText("Strong fit")).toBeNull();
    expect(screen.queryByText(/2 sprays/)).toBeNull();
    expect(screen.getByText(/The split shown is provisional/)).toBeInTheDocument();
    await waitFor(() => expect(layering.tuneLayerStack).toHaveBeenLastCalledWith([id(0), id(1)], "balanced", "warmer", []));
    await act(async () => answer({ ...reading([id(0), id(1)]), verdict: "Promising blend" }));
    expect(screen.getByText("Promising blend")).toBeInTheDocument();
  });

  it("offers a retry when a reading fails, keeping the recipe", async () => {
    const user = userEvent.setup();
    layering.evaluateLayerStack.mockRejectedValueOnce(new Error("offline"));
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [id(0), id(1)] })} />);
    await user.click(await screen.findByRole("button", { name: "Try again" }, { timeout: 2000 }));
    expect(await screen.findByText("Strong fit")).toBeInTheDocument();
    expect(recipe()).toEqual(["Cedar Drift", "Amber Hour"]);
  });

  it("removes a scent from the recipe", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [id(0), id(1)] })} />);
    await user.click(screen.getByRole("button", { name: "Take Amber Hour out of the blend" }));
    expect(recipe()).toEqual(["Cedar Drift"]);
  });

  it("previews the spray from keys, pointer and assistive clicks, without saving or wearing anything", async () => {
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [id(0), id(1)] })} />);
    await screen.findByText("Strong fit", undefined, { timeout: 2000 });
    const evaluated = layering.evaluateLayerStack.mock.calls.length;
    const button = screen.getByRole("button", { name: "Spray preview" });
    expect(button).toHaveAccessibleDescription("Tap once or hold to spray.");

    fireEvent.keyDown(button, { key: " " });
    expect(button).toHaveAttribute("data-status", "tap");
    fireEvent.keyDown(button, { key: " ", repeat: true });
    await waitFor(() => expect(button).toHaveAttribute("data-status", "hold"));
    // Focus leaving the button lets go of the key.
    fireEvent.blur(button);
    expect(button).toHaveAttribute("data-status", "idle");

    fireEvent.pointerDown(button, { pointerId: 4, isPrimary: true, button: 0 });
    expect(button).toHaveAttribute("data-status", "tap");
    fireEvent.pointerUp(button, { pointerId: 9 });
    expect(button).toHaveAttribute("data-status", "tap");
    fireEvent.pointerUp(button, { pointerId: 4 });
    fireEvent.click(button);
    expect(button).toHaveAttribute("data-status", "idle");

    // The window losing focus also lets go.
    fireEvent.pointerDown(button, { pointerId: 5, isPrimary: true, button: 0 });
    fireEvent.blur(window);
    expect(button).toHaveAttribute("data-status", "idle");

    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 5000);
    fireEvent.click(button);
    expect(button).toHaveAttribute("data-status", "tap");
    await waitFor(() => expect(button).toHaveAttribute("data-status", "idle"));

    expect(layering.saveLayerStack).not.toHaveBeenCalled();
    expect(layering.logLayerStackWear).not.toHaveBeenCalled();
    expect(layering.evaluateLayerStack).toHaveBeenCalledTimes(evaluated);
  });

  it("has nothing to spray while empty, and choosing a scent does not spray", async () => {
    const user = userEvent.setup();
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend()} />);
    const button = screen.getByRole("button", { name: "Spray preview" });
    expect(button).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Add Cedar Drift" }));
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("data-status", "idle");
  });
});

describe("BlendStudio presets", () => {
  const id = (index: number) => owned[index].fragrance.id;
  const recipe = () => within(screen.getByRole("list", { name: "Recipe, in application order" })).getAllByRole("listitem").map((step) => step.querySelector("strong")?.textContent);
  const preset = (name: string) => within(screen.getAllByRole("group", { name: "Make it" })[0]).getByRole("button", { name });
  beforeEach(() => { vi.clearAllMocks(); });

  it("swaps a bottle for the preset, says so, tries another, and undoes every step", async () => {
    const user = userEvent.setup();
    layering.tuneLayerStack.mockResolvedValue({ suggestion: reading([id(0), id(2)]), swaps: [], best_swap: null, alternatives: [reading([id(0), id(3)])] });
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [id(0), id(1)] })} />);
    await screen.findByText("Strong fit", undefined, { timeout: 2000 });
    expect(screen.getAllByText(/Presets keep Cedar Drift and swap the rest/).length).toBeGreaterThan(0);
    await user.click(preset("Fresher"));
    expect(await screen.findByText("Swapped Amber Hour for Silver Mist.", undefined, { timeout: 2000 })).toBeInTheDocument();
    expect(recipe()).toEqual(["Cedar Drift", "Silver Mist"]);
    await user.click(screen.getByRole("button", { name: "Try another" }));
    expect(recipe()).toEqual(["Cedar Drift", "Night Fig"]);
    expect(screen.getByText("Swapped Amber Hour for Night Fig.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(recipe()).toEqual(["Cedar Drift", "Silver Mist"]);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(recipe()).toEqual(["Cedar Drift", "Amber Hour"]);
    expect(preset("Fresher")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    // Undoing brought both readings back without asking again.
    expect(layering.evaluateLayerStack).toHaveBeenCalledTimes(1);
  });

  it("keeps locked bottles, and offers the best single swap when all are locked", async () => {
    const user = userEvent.setup();
    layering.tuneLayerStack.mockResolvedValue({ suggestion: reading([id(0), id(1)]), swaps: [], alternatives: [], best_swap: { removed: owned[1].fragrance, added: owned[2].fragrance, score_percent: 91 } });
    render(<BlendStudio owned={owned} saved={[]} start={initialBlend({ ids: [id(0), id(1)] })} />);
    await screen.findByText("Strong fit", undefined, { timeout: 2000 });
    for (const name of ["Cedar Drift", "Amber Hour"]) await user.click(screen.getByRole("button", { name: `Lock ${name}` }));
    expect(screen.getByRole("button", { name: "Lock Amber Hour" })).toHaveAttribute("aria-pressed", "true");
    await user.click(preset("Warmer"));
    expect(await screen.findByText("Every bottle is locked, so only the sprays and placement can change.", undefined, { timeout: 2000 })).toBeInTheDocument();
    expect(layering.tuneLayerStack).toHaveBeenCalledWith([id(0), id(1)], "balanced", "warmer", [id(0), id(1)]);
    expect(screen.getByText("Swapping Amber Hour for Silver Mist would score 91%.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Make this swap" }));
    expect(recipe()).toEqual(["Cedar Drift", "Silver Mist"]);
    expect(screen.getByRole("button", { name: "Lock Silver Mist" })).toHaveAttribute("aria-pressed", "true");
  });
});
