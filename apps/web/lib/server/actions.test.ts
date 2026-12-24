import { expect, it, vi } from "vitest";

import { idleState } from "@/lib/action-state";

import { addToCollection, updateCollectionItem } from "./actions";

const { patch, post } = vi.hoisted(() => ({ patch: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/server/api-client", () => ({ apiClient: { patch, post }, ApiError: class extends Error {} }));
vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn(), clerkClient: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

it("reads a typed price the same way in every form", async () => {
  await updateCollectionItem(idleState, form({ item_id: "item", purchase_price: "$1,120.50" }));
  expect(patch).toHaveBeenCalledWith("/api/v1/collection/item", expect.objectContaining({ purchase_price: "1120.50" }));
  await addToCollection(idleState, form({ fragrance_id: "0b8f8a52-6f0c-4a53-9d2e-0d6f6a1c2b3d", purchase_price: "129,50" }));
  expect(post).toHaveBeenCalledWith("/api/v1/collection", expect.objectContaining({ purchase_price: "129.50" }));
});

it("asks instead of guessing what 1.120 means", async () => {
  patch.mockClear();
  const state = await updateCollectionItem(idleState, form({ item_id: "item", purchase_price: "1.120" }));
  expect(state.fieldErrors?.purchase_price).toMatch(/two decimals/);
  expect(patch).not.toHaveBeenCalled();
});
