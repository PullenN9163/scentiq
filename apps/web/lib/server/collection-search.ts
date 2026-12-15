"use server";
import { fragranceMatcher } from "@/lib/fragrance-match";
import { apiClient } from "./api-client";
import type { CollectionItem } from "@/types/api";
export async function searchOwnCollection(query: string): Promise<{ id: string; name: string; brand: string }[]> {
  const items = await apiClient.get<CollectionItem[]>("/api/v1/collection");
  const matches = fragranceMatcher(query.slice(0, 120));
  return items.filter((item) => matches(item.fragrance)).slice(0, 12).map(({ fragrance }) => ({ id: fragrance.id, name: fragrance.name, brand: fragrance.brand.name }));
}
