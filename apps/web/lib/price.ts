import type { FragranceSummary } from "@/types/api";

/** "$98", or "$98.50" when there are cents. Shop prices and collection costs are in US dollars. */
export function dollars(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

/** "From $98 for 100 ml at FragranceNet", or null when no shop is known to sell it. */
export function priceFrom({ price_from, price_from_shop, price_from_ml }: Pick<FragranceSummary, "price_from" | "price_from_shop" | "price_from_ml">): string | null {
  const price = dollars(price_from);
  return price && price_from_shop ? `From ${price}${price_from_ml ? ` for ${price_from_ml} ml` : ""} at ${price_from_shop}` : null;
}

/**
 * An amount as someone typed it, ready to save: "$1,120.50", "129,50" and "1.120,50" all work.
 * Anything else is passed on as it is, so that saving it says what is wrong instead of guessing.
 */
export function typedAmount(text: string): string {
  const amount = text.replace(/[$\s]/g, "");
  if (/^(\d+,\d{1,2}|\d{1,3}((\.\d{3})+,\d{1,2}|(\.\d{3}){2,}))$/.test(amount)) return amount.replaceAll(".", "").replace(",", ".");
  if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(amount)) return amount.replaceAll(",", "");
  return amount;
}
