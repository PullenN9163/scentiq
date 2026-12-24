import type { FragranceSummary } from "@/types/api";

/** "$98", or "$98.50" when there are cents. Shop prices and collection costs are in US dollars. */
export function dollars(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

/** "From $98 at FragranceNet", or null when no shop is known to sell it. */
export function priceFrom({ price_from, price_from_shop }: Pick<FragranceSummary, "price_from" | "price_from_shop">): string | null {
  const price = dollars(price_from);
  return price && price_from_shop ? `From ${price} at ${price_from_shop}` : null;
}
