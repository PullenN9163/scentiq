/** "$98", or "$98.50" when there are cents. Collection costs are in US dollars. */
export function dollars(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

/** A search of the shops selling a fragrance, with their current prices. Free, and never out of date. */
export function shopSearch(house: string, name: string): string {
  // Whole words, since "Avon" is not named by "Savon Blanc".
  const named = words(name).includes(words(house));
  return `https://www.google.com/search?${new URLSearchParams({ udm: "28", q: named ? name : `${house} ${name}` })}`;
}

const words = (text: string) => ` ${text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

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
