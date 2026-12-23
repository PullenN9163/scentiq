import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { discoveryResult, fragranceSummary } from "@/test/catalog-fixtures";
import type { DiscoveryShelves } from "@/types/api";

import { DiscoverAtelier } from "./discover-atelier";
import { compareWords } from "./compare";
import { discoverHref, ledBy, reasonFor, suitsWords, viewFromSearch, wearTime } from "./discover-copy";
import { forgetDiscover } from "./discover-memory";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const server = vi.hoisted(() => ({ addToWishlist: vi.fn(), addToCollection: vi.fn(), searchCatalogPage: vi.fn() }));
vi.mock("@/lib/server/actions", () => server);

const results = ["Hero Scent", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"].map((name, index) => discoveryResult({ fragrance: fragranceSummary({ id: `00000000-0000-4000-8000-00000000000${index}`, name }), reasons: index === 0 ? ["Adds a fresh dimension to your woody shelf"] : [] }));
const fetchMock = vi.fn();
const shelves: DiscoveryShelves = {
  like: [{ owned: fragranceSummary({ id: "00000000-0000-4000-8000-0000000000b0", name: "My Bottle" }), items: [fragranceSummary({ id: "00000000-0000-4000-8000-0000000000b1", name: "Lookalike" })] }],
  moods: [["cozy", "Cozy nights in", "Blanket"], ["clean", "Clean and airy", "Raindrop"]].map(([key, title, name], index) => ({ key, title, blurb: title, items: [fragranceSummary({ id: `00000000-0000-4000-8000-0000000000c${index}`, name })] })),
  houses: [{ name: "Maison Test", slug: "maison-test", fragrances: 12, cover: fragranceSummary({ id: "00000000-0000-4000-8000-0000000000d0" }) }],
  notes: [{ name: "Tonka Bean", slug: "tonka-bean" }],
};

beforeEach(() => {
  forgetDiscover();
  server.addToWishlist.mockResolvedValue(undefined);
  server.addToCollection.mockResolvedValue({ status: "success" });
  fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/discover/wishlist")) return new Response(JSON.stringify([]), { status: 200 });
    if (url.startsWith("/api/discover/feed")) return new Response(JSON.stringify({ items: results, refresh_status: "fresh" }), { status: 200 });
    if (url.startsWith("/api/discover/search")) return new Response(JSON.stringify([fragranceSummary({ id: "00000000-0000-4000-8000-0000000000aa", name: "Found" })]), { status: 200 });
    if (url.startsWith("/api/discover/shelves")) return new Response(JSON.stringify(shelves), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  window.history.replaceState({}, "", "/discover");
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("discover copy", () => {
  it("uses the first reason or builds one in words", () => {
    expect(reasonFor({ reasons: ["Adds something fresh"], taste_match: 0, collection_expansion: 0 })).toBe("Adds something fresh.");
    expect(reasonFor({ reasons: [], taste_match: 0.8, collection_expansion: 0.7 })).toBe("Close to what you love, and it adds something new to your shelf.");
    expect(reasonFor({ taste_match: 0.2, collection_expansion: 0.1 })).toBe("A step away from your usual taste, and it sits close to what you already own.");
    expect(reasonFor({ taste_match: 0.5, collection_expansion: 0.4 })).not.toMatch(/\d/);
    expect(suitsWords({ taste_match: 0.8, collection_expansion: 0.6 })).toEqual(["Fits your taste", "Adds something new"]);
  });

  it("leaves out the workings of the score", () => {
    expect(reasonFor({ reasons: ["55% match to positive taste signals; unrated ownership is weak evidence.", "Shares scent traits with your wishlist."], taste_match: 0.5, collection_expansion: 0.5 })).toBe("Shares scent traits with your wishlist.");
    expect(reasonFor({ reasons: ["55% match to positive taste signals; unrated ownership is weak evidence."], taste_match: 0.9, collection_expansion: 0.1 })).toBe("Close to what you love, and it sits close to what you already own.");
  });

  it("describes a fragrance in words", () => {
    expect(ledBy({ top_accords: ["Vanilla", "Amber", "Warm spicy"] })).toBe("Led by vanilla, amber and warm spicy.");
    expect(ledBy({ top_accords: [] })).toBeNull();
    expect(wearTime({ longevity_score: 8 })).toBe("Long lasting");
    expect(wearTime({ longevity_score: null })).toBeNull();
    const [a, b] = [fragranceSummary({ top_accords: ["Amber", "Woody"] }), fragranceSummary({ top_accords: ["Citrus", "Amber"] })];
    expect(compareWords([a, b])).toBe("They share amber.");
    expect(compareWords([a, fragranceSummary({ top_accords: ["Rose"] })])).toBe("Their strongest accords have nothing in common.");
  });

  it("reads a view back from its address", () => {
    const view = { query: "cedar", filters: { mode: "seasonal", family: "Woody", season: "fall", gender: "unisex", minimum_value: "4", house: "a-house", note: "fig", sort: "rating" } } as const;
    expect(viewFromSearch(new URL(discoverHref(view.query, view.filters), "https://example.com").search)).toEqual(view);
    expect(viewFromSearch("?mode=nonsense&sort=nonsense").filters).toMatchObject({ mode: "balance", sort: "" });
  });

  it("keeps the existing URL parameters", () => {
    expect(discoverHref("cedar", { mode: "seasonal", family: "Woody", season: "fall", gender: "unisex", minimum_value: "4" })).toBe("/discover?q=cedar&mode=seasonal&family=Woody&season=fall&gender=unisex&minimum_value=4");
    expect(discoverHref("", { mode: "balance", family: "", season: "", gender: "", minimum_value: "" })).toBe("/discover");
  });
});

describe("DiscoverAtelier", () => {
  it("shows the hero and the grid without scores", () => {
    render(<DiscoverAtelier results={results} wishlistIds={[]} />);
    expect(screen.getByRole("button", { name: /^For You/ })).toHaveAttribute("aria-pressed", "true");
    const hero = screen.getByTestId("discover-hero");
    expect(within(hero).getByRole("heading", { name: "Hero Scent" })).toBeInTheDocument();
    expect(within(hero).getByText("Adds a fresh dimension to your woody shelf.")).toBeInTheDocument();
    expect(screen.getAllByTestId("fragrance-card")).toHaveLength(2);
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Seventh" })).toHaveAttribute("href", "/collection/00000000-0000-4000-8000-000000000006?from=discover");
  });

  it("switches the lead between the top picks", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={results} />);
    await user.click(screen.getByRole("button", { name: "Show Third" }));
    expect(await within(screen.getByTestId("discover-hero")).findByRole("heading", { name: "Third" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show Third" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the shelves and changes mood", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={[]} liveMode />);
    expect(await screen.findByRole("heading", { name: "Because you own My Bottle" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Blanket" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clean and airy" }));
    // The old shelf fades out first, which takes longer than the usual second on a busy machine.
    expect(await screen.findByRole("link", { name: "Raindrop" }, { timeout: 4_000 })).toBeInTheDocument();
  });

  it("browses one house, orders it, and comes back", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={[]} liveMode />);
    await user.click(await screen.findByRole("button", { name: /Maison Test/ }));
    expect(window.location.search).toBe("?house=maison-test");
    expect(await screen.findByRole("heading", { level: 2, name: "Maison Test" })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/discover\/search\?.*house=maison-test/), expect.anything()));
    await user.click(screen.getByRole("button", { name: "Highest rated" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/house=maison-test&sort=rating/), expect.anything()));
    await user.click(screen.getByRole("button", { name: "All of Discover" }));
    expect(window.location.search).toBe("");
    expect(await screen.findByTestId("discover-hero")).toBeInTheDocument();
  });

  it("shows a list again without asking when the member comes back", async () => {
    const first = render(<DiscoverAtelier results={[]} liveMode />);
    expect(await screen.findByTestId("discover-hero")).toBeInTheDocument();
    first.unmount();
    fetchMock.mockClear();
    render(<DiscoverAtelier results={[]} liveMode />);
    expect(screen.getByTestId("discover-hero")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/wishlist"), expect.anything()));
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("feed?mode=balance"), expect.anything());
  });

  it("follows the back button", async () => {
    render(<DiscoverAtelier results={[]} liveMode />);
    await screen.findByTestId("discover-hero");
    window.history.replaceState({}, "", "/discover?mode=taste");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(screen.getByRole("button", { name: /^More of what I love/ })).toHaveAttribute("aria-pressed", "true"));
  });

  it("sets up to three side by side", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={results} />);
    await user.click(screen.getByRole("button", { name: "Compare fragrances" }));
    const tray = screen.getByRole("region", { name: "Compare" });
    expect(within(tray).getByRole("button", { name: "Compare" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Compare Seventh" }));
    await user.click(screen.getByRole("button", { name: "Compare Eighth" }));
    await user.click(within(tray).getByRole("button", { name: "Compare" }));
    const sheet = await screen.findByRole("dialog", { name: "Side by side" });
    expect(within(sheet).getByRole("columnheader", { name: /Seventh/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("rowheader", { name: "Wear time" })).toBeInTheDocument();
  });

  it.each(["taste", "explore", "seasonal"])("loads the %s feed in live mode and writes the URL", async (mode) => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={[]} liveMode />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/discover/feed?mode=balance"), expect.anything()));
    const labels: Record<string, string> = { taste: "More of what I love", explore: "Explore something new", seasonal: "For the season" };
    await user.click(screen.getByRole("button", { name: new RegExp(`^${labels[mode]}`) }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/api/discover/feed?mode=${mode}`), expect.anything()));
    expect(window.location.search).toBe(`?mode=${mode}`);
  });

  it("filters as each choice is made, and each can be removed", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={[]} liveMode />);
    await user.click(screen.getByRole("button", { name: /Filters/ }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await user.click(within(sheet).getByRole("button", { name: "Woody" }));
    expect(window.location.search).toBe("?family=Woody");
    await user.click(within(sheet).getByRole("button", { name: "Fall" }));
    expect(window.location.search).toBe("?family=Woody&season=fall");
    await user.click(within(sheet).getByRole("button", { name: "Show results" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Filters · 2/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove filter: Woody" }));
    expect(window.location.search).toBe("?season=fall");
  });

  it("hides modes and the hero while searching", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={results} liveMode />);
    await user.type(screen.getByRole("combobox"), "found");
    expect(screen.queryByRole("group", { name: "Discovery direction" })).not.toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Found" })).toBeInTheDocument();
    expect(screen.queryByTestId("discover-hero")).not.toBeInTheDocument();
  });

  it("supports keyboard suggestions and hides stale choices immediately", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={results} liveMode />);
    const input = screen.getByRole("combobox", { name: "Search the catalog" });
    await user.type(input, "fou");
    const option = await screen.findByRole("option", { name: /Found/ });
    expect(option).toHaveAttribute("href", "/collection/00000000-0000-4000-8000-0000000000aa?from=discover&q=fou");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", option.id);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.keyboard("{ArrowUp}n");
    expect(input).toHaveValue("foun");
    expect(screen.queryByRole("listbox")).toBeNull();
    const next = await screen.findByRole("option");
    const click = vi.spyOn(next, "click").mockImplementation(() => {});
    await user.keyboard("{ArrowDown}{Enter}");
    expect(click).toHaveBeenCalledOnce();
    expect(input).toHaveAttribute("aria-expanded", "false");
  });

  it("adds to the wishlist and fills the heart", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={results} wishlistIds={[]} />);
    await user.click(screen.getByRole("button", { name: "Add Seventh to wishlist" }));
    await waitFor(() => expect(server.addToWishlist).toHaveBeenCalled());
    expect((server.addToWishlist.mock.calls[0][0] as FormData).get("fragrance_id")).toBe("00000000-0000-4000-8000-000000000006");
    expect(await screen.findByRole("button", { name: "Seventh is on your wishlist" })).toHaveAttribute("aria-pressed", "true");
  });

  it("disables hearts when wishlist status fails", async () => {
    fetchMock.mockImplementation(async (url: string) => url.startsWith("/api/discover/wishlist") ? new Response("{}", { status: 503 }) : new Response(JSON.stringify({ items: results }), { status: 200 }));
    render(<DiscoverAtelier results={[]} liveMode />);
    expect(await screen.findByText("Wishlist status is temporarily unavailable. Hearts return when it is back.")).toBeInTheDocument();
    await waitFor(() => { for (const heart of screen.getAllByRole("button", { name: "Add Seventh to wishlist" })) expect(heart).toBeDisabled(); });
  });

  it("keeps search available when the feed fails", async () => {
    fetchMock.mockImplementation(async (url: string) => url.startsWith("/api/discover/feed") ? new Response("{}", { status: 503 }) : new Response(JSON.stringify([]), { status: 200 }));
    render(<DiscoverAtelier results={[]} liveMode />);
    expect(await screen.findByText("Your recommendations could not be loaded. You can still search the catalog or retry.")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeEnabled();
  });

  it("navigates in server mode", async () => {
    const user = userEvent.setup();
    render(<DiscoverAtelier results={results} />);
    await user.click(screen.getByRole("button", { name: /^Explore something new/ }));
    expect(router.push).toHaveBeenCalledWith("/discover?mode=explore");
  });
});
