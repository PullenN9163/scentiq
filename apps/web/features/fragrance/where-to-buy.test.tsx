import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { fragranceDetail } from "@/test/catalog-fixtures";
import type { ShopOffer } from "@/types/api";

import { offerHref, WhereToBuy } from "./where-to-buy";

const offer = (shop: string, size_ml: number, price: string, url: string | null = `https://${shop.toLowerCase()}.example/1`): ShopOffer => ({ shop, size_ml, price, price_per_ml: (Number(price) / size_ml).toFixed(2), url, seen_at: "2026-12-20T03:00:00Z" });
const show = (overrides: Parameters<typeof fragranceDetail>[0]) => render(<WhereToBuy fragrance={fragranceDetail(overrides)} heading={(note) => <h2>Where to buy {note}</h2>} />);

describe("WhereToBuy", () => {
  it("names each shop, lowest first, for the size most of them sell", async () => {
    show({ offers: [offer("Jomashop", 50, "61.00"), offer("FragranceNet", 100, "98.00"), offer("Sephora", 100, "136.00")] });
    expect(screen.getByRole("heading", { name: "Where to buy Seen 20 December 2026" })).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Shops selling 100 ml" })).getAllByRole("link");
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringMatching(/FragranceNet.*Lowest.*\$98.*\$0\.98 per ml/), expect.stringMatching(/Sephora.*\$136.*\$1\.36 per ml/)]);
    expect(rows[0]).toHaveAttribute("href", "https://fragrancenet.example/1");
    await userEvent.click(screen.getByRole("button", { name: "50 ml" }));
    expect(within(screen.getByRole("list", { name: "Shops selling 50 ml" })).getAllByRole("link")).toHaveLength(1);
  });

  it("opens on the full bottle when as many shops sell a travel spray", () => {
    show({ offers: [offer("Sephora", 10, "30.00"), offer("Macys", 100, "120.00")] });
    expect(screen.getByRole("list", { name: "Shops selling 100 ml" })).toBeInTheDocument();
  });

  it("says when nothing was found, and nothing at all when nobody looked", () => {
    const { unmount } = show({ offers: [], prices_checked_at: "2026-12-01T00:00:00Z" });
    expect(screen.getByText("No current price found.")).toHaveTextContent("Last checked 1 December 2026.");
    unmount();
    const never = show({ offers: [], prices_checked_at: null });
    expect(never.container).toBeEmptyDOMElement();
    never.unmount();
    const { container } = show({ is_custom: true, offers: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it("only follows secure listing addresses, and otherwise searches for the bottle", () => {
    const fragrance = { name: "Another 13", brand: { id: "b", name: "Le Labo", slug: "le-labo", country: null } };
    expect(offerHref(offer("Shop", 50, "10.00", "https://shop.example/a"), fragrance)).toBe("https://shop.example/a");
    for (const url of [null, "javascript:alert(1)", "http://shop.example"]) {
      expect(offerHref(offer("Shop", 50, "10.00", url), fragrance)).toBe("https://www.google.com/search?udm=28&q=Le+Labo+Another+13+50+ml+Shop");
    }
  });
});
