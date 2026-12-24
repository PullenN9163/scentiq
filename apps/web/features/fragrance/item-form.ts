import type { CollectionItem } from "@/types/api";

/**
 * The item's current values as a form, so saving one of them does not clear the others. The size is
 * only sent when it is one of the changes, since leaving it out keeps it.
 */
export function itemForm(item: CollectionItem, changes: Partial<Record<string, string>> = {}): FormData {
  const form = new FormData();
  form.set("item_id", item.id);
  form.set("ownership_type", item.ownership_type);
  form.set("status", item.status);
  form.set("remaining_ml", item.remaining_ml?.toString() ?? "");
  form.set("purchase_price", item.purchase_price ?? "");
  form.set("user_rating", item.user_rating?.toString() ?? "");
  for (const [key, value] of Object.entries(changes)) form.set(key, value ?? "");
  return form;
}
