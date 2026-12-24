import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateCollectionItem } from "@/lib/server/actions";
import { fragranceSummary } from "@/test/catalog-fixtures";
import type { CollectionItem, CostAnalysis, CostEntry } from "@/types/api";

import { bestValue, costCaption, Costs, topSlices } from "./costs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/server/actions", () => ({ updateCollectionItem: vi.fn() }));

const entry = (id: string, cost: string | null, overrides: Partial<CostEntry> = {}): CostEntry => ({ collection_item_id: `item-${id}`, fragrance_id: id, fragrance_name: `Scent ${id}`, brand_name: "House", size_ml: 100, cost, estimated: false, per_ml: cost && Number(cost) ? (Number(cost) / 100).toFixed(2) : null, price_today: null, shop: null, value_left: null, ...overrides });
const entries = [entry("a", "200.00"), entry("b", "90.00", { estimated: true, shop: "FragranceNet" }), entry("c", "0.00"), entry("d", null, { size_ml: null })];
const costs: CostAnalysis = {
  bottles: 4, paid: { total: "200.00", bottles: 2 }, estimated: { total: "90.00", bottles: 1 }, cost: { total: "290.00", bottles: 3 }, today: { total: "310.00", bottles: 2 }, left: { total: "145.00", bottles: 2 },
  average_per_bottle: "145.00", average_per_ml: "1.45", by_house: [{ label: "House", total: "290.00", bottles: 2 }], by_accord: [{ label: "Woody", total: "290.00", bottles: 2 }], entries,
};
const items = new Map<string, CollectionItem>(["a", "b", "c", "d"].map((id) => [`item-${id}`, { id: `item-${id}`, fragrance: fragranceSummary({ id, name: `Scent ${id}` }), ownership_type: "bottle", status: "owned", bottle_size_ml: 100, remaining_ml: 40, user_rating: 4, purchase_price: null, purchase_date: null, custom_longevity: null, custom_projection: null }]));

describe("Costs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says how much of a total is estimated", () => {
    render(<Costs costs={costs} items={items} />);
    expect(screen.getByText("What it cost").parentElement).toHaveTextContent("$2903 bottles, 1 estimated");
    expect(screen.getByText("Buying them today").parentElement).toHaveTextContent("$3102 bottles with a shop price");
    expect(screen.getAllByText("100 ml · Estimated, FragranceNet").length).toBeGreaterThan(0);
    expect(screen.getByText(/Prices you entered are read as dollars/)).toBeInTheDocument();
    expect(costCaption({ ...costs, estimated: { total: "0.00", bottles: 0 } })).toBe("3 bottles");
  });

  it("leaves gifts and unknown prices out of the value ranking", () => {
    expect(bestValue(entries).map((each) => each.fragrance_id)).toEqual(["b", "a"]);
  });

  it("folds a long tail into one row without losing any money", () => {
    const slices = Array.from({ length: 9 }, (_, index) => ({ label: `House ${index}`, total: "10.10", bottles: 1 }));
    const shown = topSlices(slices);
    expect(shown).toHaveLength(6);
    expect(shown[5]).toEqual({ label: "4 others", total: "40.40", bottles: 4 });
  });

  it("opens the item a row is about when the same fragrance is there twice", async () => {
    const decant = entry("b", null, { collection_item_id: "item-b2", size_ml: 10 });
    const both = new Map(items).set("item-b2", { ...items.get("item-b")!, id: "item-b2", ownership_type: "decant", bottle_size_ml: 10 });
    const user = userEvent.setup();
    render(<Costs costs={{ ...costs, entries: [...entries, decant] }} items={both} />);
    await user.click(screen.getAllByRole("button", { name: "Add what you paid for Scent b" })[0]);
    expect(within(await screen.findByRole("dialog")).getByLabelText("Bottle size (ml)")).toHaveValue(100);
  });

  it("saves a price without changing the rest of the bottle", async () => {
    vi.mocked(updateCollectionItem).mockResolvedValue({ status: "success" } as Awaited<ReturnType<typeof updateCollectionItem>>);
    const user = userEvent.setup();
    render(<Costs costs={costs} items={items} />);
    expect(screen.queryByRole("button", { name: "Add what you paid for Scent a" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add what you paid for Scent b" }));
    const sheet = await screen.findByRole("dialog", { name: "What you paid for Scent b" });
    await user.type(within(sheet).getByLabelText("What you paid, in US dollars"), "$1,120.50");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    const sent = vi.mocked(updateCollectionItem).mock.calls[0][1];
    expect(Object.fromEntries(sent)).toMatchObject({ purchase_price: "$1,120.50", bottle_size_ml: "100", remaining_ml: "40", user_rating: "4", status: "owned" });
  });
});
