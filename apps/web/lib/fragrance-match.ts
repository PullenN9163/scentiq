import type { FragranceSummary } from "@/types/api";

function fold(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replaceAll("&", " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const concentrations = new Map([
  ["edp", "eau de parfum"], ["edt", "eau de toilette"], ["edc", "eau de cologne"],
]);

export function fragranceMatcher(query: string): (item: FragranceSummary) => boolean {
  if (!query.trim()) return () => true;
  const terms = fold(query).split(" ");
  return (item: FragranceSummary) => {
    const label = fold(`${item.brand.name} ${item.name} ${item.concentration ?? ""}`);
    return terms.every(term => {
      const expanded = concentrations.get(term);
      return term.length > 0 && (label.includes(term) || !!expanded && label.includes(expanded));
    });
  };
}
