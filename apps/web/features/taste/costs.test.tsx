import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateCollectionItem } from "@/lib/server/actions";
import { fragranceSummary } from "@/test/catalog-fixtures";
import type { CollectionItem, CostAnalysis, CostEntry } from "@/types/api";

import { bestValue, Costs, topSlices } from "./costs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/server/actions", () => ({ updateCollectionItem: vi.fn() }));

const entry = (id: string, cost: string | null, overrides: Partial<CostEntry> = {}): CostEntry => ({ collection_item_id: `item-${id}`, fragrance_id: id, fragrance_name: `Scent ${id}`, brand_name: "House", size_ml: 100, cost, per_ml: cost && Number(cost) ? (Number(cost) / 100).toFixed(2) : null, value_left: null, ...overrides });
const entries = [entry("a", "200.00"), entry("b", "90.00"), entry("c", "0.00"), entry("d", null)];
const costs: CostAnalysis = {
  bottles: 4, paid: { total: "290.00", bottles: 3 }, left: { total: "145.00", bottles: 2 },
  average_per_bottle: "145.00", average_per_ml: "1.45", by_house: [{ label: "House", total: "290.00", bottles: 2 }], by_accord: [{ label: "Woody", total: "290.00", bottles: 2 }], entries,
};
const items = new Map<string, CollectionItem>(["a", "b", "c", "d"].map((id) => [`item-${id}`, { id: `item-${id}`, fragrance: fragranceSummary({ id, name: `Scent ${id}` }), ownership_type: "bottle", status: "owned", bottle_size_ml: 100, remaining_ml: 40, user_rating: 4, purchase_price: null, purchase_date: null, custom_longevity: null, custom_projection: null }]));

describe("Costs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says how many bottles a total covers, and asks only for missing prices", () => {
    render(<Costs costs={costs} items={items} />);
    expect(screen.getByText("What you paid").parentElement).toHaveTextContent("$2903 of 4 bottles");
    expect(screen.getByText("Left in the bottles").parentElement).toHaveTextContent("$1452 bottles with a price and level");
    expect(screen.getAllByRole("button", { name: /^Add what you paid for/ })).toHaveLength(1);
    expect(screen.getByText(/Prices you entered are read as dollars/)).toBeInTheDocument();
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
    const decant = entry("d", null, { collection_item_id: "item-d2", size_ml: 10 });
    const both = new Map(items).set("item-d2", { ...items.get("item-d")!, id: "item-d2", ownership_type: "decant", bottle_size_ml: 10 });
    const user = userEvent.setup();
    render(<Costs costs={{ ...costs, entries: [...entries, decant] }} items={both} />);
    await user.click(screen.getAllByRole("button", { name: "Add what you paid for Scent d" })[0]);
    expect(within(await screen.findByRole("dialog")).getByLabelText("Bottle size (ml)")).toHaveValue(100);
  });

  it("saves a price without changing the rest of the bottle", async () => {
    vi.mocked(updateCollectionItem).mockResolvedValue({ status: "success" } as Awaited<ReturnType<typeof updateCollectionItem>>);
    const user = userEvent.setup();
    render(<Costs costs={costs} items={items} />);
    expect(screen.queryByRole("button", { name: "Add what you paid for Scent a" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add what you paid for Scent d" }));
    const sheet = await screen.findByRole("dialog", { name: "What you paid for Scent d" });
    await user.type(within(sheet).getByLabelText("What you paid, in US dollars"), "$1,120.50");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    const sent = vi.mocked(updateCollectionItem).mock.calls[0][1];
    expect(Object.fromEntries(sent)).toMatchObject({ purchase_price: "$1,120.50", bottle_size_ml: "100", remaining_ml: "40", user_rating: "4", status: "owned" });
  });
});
