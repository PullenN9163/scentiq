import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fragranceSummary } from "@/test/catalog-fixtures";
import type { CollectionItem } from "@/types/api";
import type { SavedLayeringStack } from "@/types/layering";

import { CollectionAtelier } from "./collection-atelier";
import { DEFAULT_FILTERS, accordsPresent, applyFilters, groupItems, segmentItems, shelfStats, statusLine, wornLine } from "./collection-filters";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/collection" }));
const server = vi.hoisted(() => ({ updateCollectionItem: vi.fn(), addToCollection: vi.fn(), createCustomFragrance: vi.fn(), searchCatalogPage: vi.fn(), logWear: vi.fn() }));
vi.mock("@/lib/server/actions", () => server);
const layering = vi.hoisted(() => ({ deleteLayerStack: vi.fn(), renameLayerStack: vi.fn(), logLayerStackWear: vi.fn() }));
vi.mock("@/lib/server/layering-actions", () => layering);

let counter = 0;
function item(name: string, overrides: Partial<CollectionItem> = {}, accord = "Woody", house = "House"): CollectionItem {
  counter += 1;
  return {
    id: `item-${name}`,
    fragrance: fragranceSummary({ id: `f-${counter}-${name}`, name, top_accords: [accord], brand: { id: house, name: house, slug: house, country: null } }),
    ownership_type: "bottle", status: "owned", bottle_size_ml: 100, remaining_ml: 50, user_rating: null, purchase_price: null, purchase_date: null, custom_longevity: null, custom_projection: null,
    ...overrides,
  };
}

const shelf = [
  item("Cedar", { user_rating: 3 }, "Woody", "Zeta"),
  item("Lemon", { user_rating: 5, ownership_type: "sample" }, "Citrus", "Alpha"),
  item("Unrated", {}, "Amber", "Beta"),
  item("Nearly", { remaining_ml: 5, user_rating: 1 }, "Fresh", "Gamma"),
  item("Gone", { status: "finished" }, "Woody", "Delta"),
  item("Wanted", { status: "wishlist", ownership_type: "sample" }, "Floral", "Eta"),
];

function stack(): SavedLayeringStack {
  return { id: "11111111-1111-4111-8111-1111111111aa", name: "Amber Dusk", notes: null, wear_count: 3, average_rating: 4.5, last_worn_at: null, created_at: "2026-11-01T00:00:00Z", suggestion: { items: [{ fragrance: shelf[0].fragrance, role: "anchor", application_order: 1, suggested_sprays: 2 }, { fragrance: shelf[2].fragrance, role: "accent", application_order: 2, suggested_sprays: 1 }], mode: "balanced" } } as unknown as SavedLayeringStack;
}

beforeEach(() => {
  const kept = new Map([["scentiq-shelf", "{}"]]);
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
  server.updateCollectionItem.mockResolvedValue({ status: "success", message: "ok" });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });


describe("collection filters", () => {
  it("splits segments, with finished items only under Finished", () => {
    expect(segmentItems(shelf, "shelf").map((entry) => entry.fragrance.name)).toEqual(["Cedar", "Lemon", "Unrated", "Nearly"]);
    expect(segmentItems(shelf, "shelf", true).map((entry) => entry.fragrance.name)).toEqual(["Gone"]);
    expect(segmentItems(shelf, "wishlist").map((entry) => entry.fragrance.name)).toEqual(["Wanted"]);
  });

  it("sorts highest rated first with unrated last", () => {
    expect(applyFilters(segmentItems(shelf, "shelf"), DEFAULT_FILTERS).map((entry) => entry.fragrance.name)).toEqual(["Lemon", "Cedar", "Nearly", "Unrated"]);
  });

  it("sorts A to Z, by house and by least left", () => {
    const owned = segmentItems(shelf, "shelf");
    expect(applyFilters(owned, { ...DEFAULT_FILTERS, sort: "name" }).map((entry) => entry.fragrance.name)).toEqual(["Cedar", "Lemon", "Nearly", "Unrated"]);
    expect(applyFilters(owned, { ...DEFAULT_FILTERS, sort: "house" }).map((entry) => entry.fragrance.brand.name)).toEqual(["Alpha", "Beta", "Gamma", "Zeta"]);
    expect(applyFilters(owned, { ...DEFAULT_FILTERS, sort: "left" })[0].fragrance.name).toBe("Nearly");
  });

  it("filters by search, accords and format", () => {
    const owned = segmentItems(shelf, "shelf");
    expect(applyFilters(owned, { ...DEFAULT_FILTERS, query: "alpha" }).map((entry) => entry.fragrance.name)).toEqual(["Lemon"]);
    expect(applyFilters(owned, { ...DEFAULT_FILTERS, accords: ["woody", "amber"] }).map((entry) => entry.fragrance.name)).toEqual(["Cedar", "Unrated"]);
    expect(applyFilters(owned, { ...DEFAULT_FILTERS, formats: ["sample"] }).map((entry) => entry.fragrance.name)).toEqual(["Lemon"]);
    expect(accordsPresent(owned)).toEqual(["woody", "fresh", "amber", "citrus"]);
  });

  it("writes status lines", () => {
    expect(statusLine(shelf[3])).toBe("Nearly empty");
    expect(statusLine(shelf[4])).toBe("Finished");
    expect(statusLine(shelf[0])).toBeNull();
    expect(statusLine({ ...shelf[0], bottle_size_ml: null })).toBeNull();
  });

  const NOW = Date.parse("2026-11-14T12:00:00Z");
  const worn = [
    item("Daily", { wear_count: 20, last_worn_at: "2026-11-12T09:00:00Z", best_season: "winter" }, "Fresh", "Alpha"),
    item("Sometimes", { wear_count: 4, last_worn_at: "2026-10-01T09:00:00Z", best_season: "summer", remaining_ml: null }, "Woody", "Beta"),
    item("Never", {}, "Woody", "Alpha"),
  ];

  it("groups by accord, house, season and last worn, in a sensible order", () => {
    const labels = (group: Parameters<typeof groupItems>[1]) => groupItems(worn, group, NOW).map(({ label, items }) => [label, items.length]);
    expect(labels("none")).toEqual([["", 3]]);
    expect(labels("accord")).toEqual([["Woody", 2], ["Fresh", 1]]);
    expect(labels("house")).toEqual([["Alpha", 2], ["Beta", 1]]);
    expect(labels("season")).toEqual([["Best in summer", 1], ["Best in winter", 1], ["Season not recorded", 1]]);
    expect(labels("worn")).toEqual([["Worn this week", 1], ["Worn in the last three months", 1], ["Not worn yet", 1]]);
    expect(groupItems([], "none", NOW)).toEqual([]);
  });

  it("sorts by last and most worn, and finds the ones resting", () => {
    const names = (filters: Partial<typeof DEFAULT_FILTERS>) => applyFilters(worn, { ...DEFAULT_FILTERS, ...filters }, NOW).map((entry) => entry.fragrance.name);
    expect(names({ sort: "recent" })).toEqual(["Daily", "Sometimes", "Never"]);
    expect(names({ sort: "most" })).toEqual(["Daily", "Sometimes", "Never"]);
    expect(names({ resting: true, sort: "name" })).toEqual(["Never", "Sometimes"]);
    expect(wornLine(worn[2], NOW)).toBe("Not worn yet");
  });

  it("adds up the shelf from what was recorded", () => {
    expect(shelfStats(worn, NOW)).toEqual({ bottles: 3, houses: 2, ml: 100, measured: 2, wears: 24, favorite: "Daily", resting: 2 });
    expect(shelfStats([], NOW)).toMatchObject({ bottles: 0, ml: null, favorite: null });
  });
});

describe("CollectionAtelier", () => {
  function renderCollection(props: Partial<Parameters<typeof CollectionAtelier>[0]> = {}) {
    return render(<CollectionAtelier items={shelf} catalog={[]} tasteAccords={[{ label: "Woody", count: 4, share: 0.6 }, { label: "Fresh", count: 2, share: 0.4 }]} saved={[stack()]} {...props} />);
  }

  it("shows the shelf with counts, the taste strip and status lines", () => {
    renderCollection();
    expect(screen.getByRole("button", { name: "Shelf 4" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Wishlist 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Blends 1" })).toBeInTheDocument();
    expect(screen.getByText("Woody 60% · Fresh 40%")).toBeInTheDocument();
    expect(screen.getAllByTestId("fragrance-card")).toHaveLength(4);
    expect(screen.getByText("Nearly empty")).toBeInTheDocument();
    expect(screen.queryByText(/★|\/ 5|Match/)).not.toBeInTheDocument();
  });

  it("filters with accord chips and the Finished chip, and clears", async () => {
    const user = userEvent.setup();
    renderCollection();
    await user.click(screen.getByRole("button", { name: "Citrus" }));
    await waitFor(() => expect(screen.getAllByTestId("fragrance-card")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Citrus" }));
    await user.click(screen.getByRole("button", { name: "Finished" }));
    await waitFor(() => expect(screen.getAllByTestId("fragrance-card")).toHaveLength(1));
    expect(screen.getByText("Finished", { selector: "span" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Finished" }));
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByRole("heading", { name: "Nothing matches" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(screen.getAllByTestId("fragrance-card")).toHaveLength(4));
  });

  it("applies the Format group from the filters sheet", async () => {
    const user = userEvent.setup();
    renderCollection();
    await user.click(screen.getByRole("button", { name: /Filters/ }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await user.click(within(sheet).getByRole("button", { name: "Sample" }));
    await user.click(within(sheet).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.getAllByTestId("fragrance-card")).toHaveLength(1));
  });

  it("shows the wishlist with I own this", async () => {
    const user = userEvent.setup();
    renderCollection();
    await user.click(screen.getByRole("button", { name: "Wishlist 1" }));
    await waitFor(() => expect(screen.getAllByTestId("fragrance-card")).toHaveLength(1));
    const card = screen.getByTestId("fragrance-card");
    expect(card).toHaveTextContent("Wishlist");
    await user.click(within(card).getByRole("button", { name: "I own this" }));
    await waitFor(() => expect(server.updateCollectionItem).toHaveBeenCalled());
    expect((server.updateCollectionItem.mock.calls[0][1] as FormData).get("status")).toBe("owned");
  });

  it("shows blends as vials with a new blend tile", async () => {
    const user = userEvent.setup();
    renderCollection();
    await user.click(screen.getByRole("button", { name: "Blends 1" }));
    expect(screen.getByRole("link", { name: "New blend" })).toHaveAttribute("href", "/layering");
    const vial = screen.getByTestId("blend-vial");
    expect(within(vial).getByRole("link", { name: "Amber Dusk" })).toHaveAttribute("href", "/layering?saved=11111111-1111-4111-8111-1111111111aa");
    expect(vial).toHaveTextContent("Cedar + Unrated · worn 3×");
  });

  it("shows the empty states", async () => {
    const user = userEvent.setup();
    const { unmount } = renderCollection({ items: [], saved: [] });
    expect(screen.getByRole("heading", { name: "Your shelf starts here" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Wishlist 0" }));
    expect(screen.getByRole("heading", { name: "Nothing on your wishlist" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Blends 0" }));
    expect(screen.getByRole("heading", { name: "No blends yet" })).toBeInTheDocument();
    unmount();
    renderCollection({ saved: null, initialSegment: "blends" });
    expect(screen.getByRole("heading", { name: "Your blends did not load" })).toBeInTheDocument();
  });

  it("hides the taste strip without accord data", () => {
    renderCollection({ tasteAccords: [] });
    expect(screen.queryByRole("link", { name: "Your taste" })).not.toBeInTheDocument();
  });

  it("arranges the shelf, switches layout, and remembers both", async () => {
    const user = userEvent.setup();
    const { unmount } = renderCollection();
    await user.click(screen.getByRole("button", { name: "Arrange. Sorted by Highest rated" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Accord" }));
    expect(await screen.findByRole("heading", { level: 2, name: /^Woody 1$/ })).toBeInTheDocument();
    expect(screen.getAllByTestId("fragrance-card")).toHaveLength(4);
    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getAllByTestId("shelf-row")).toHaveLength(4);
    unmount();
    renderCollection();
    expect(screen.getByRole("button", { name: "List view" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByTestId("shelf-row")).toHaveLength(4);
    expect(screen.getByRole("button", { name: /grouped by Accord/ })).toBeInTheDocument();
  });

  it("shows how much is left in words, beside each bottle in the list", async () => {
    const user = userEvent.setup();
    renderCollection();
    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getByText("5 of 100 ml left")).toBeInTheDocument();
    expect(screen.getAllByText("Not worn yet")).toHaveLength(4);
  });

  it("rates a bottle with stars", async () => {
    const user = userEvent.setup();
    renderCollection();
    await user.click(within(screen.getAllByTestId("fragrance-card")[3]).getByRole("button", { name: "Rate it" }));
    const sheet = await screen.findByRole("dialog", { name: /Unrated/ });
    await user.click(within(sheet).getByRole("button", { name: /^4 of 5/ }));
    await user.click(within(sheet).getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(server.updateCollectionItem).toHaveBeenCalled());
    expect((server.updateCollectionItem.mock.calls[0][1] as FormData).get("user_rating")).toBe("4");
  });
});
