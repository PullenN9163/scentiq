import { render } from "@testing-library/react";
import { isValidElement, Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FragrancePageRoute, FragranceSheetRoute, type FragranceQuery } from "./fragrance-route";

const member = vi.hoisted(() => ({ userId: "member" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ ...member }) }));
const post = vi.hoisted(() => vi.fn());
const id = "00000000-0000-4000-8000-000000000011";
vi.mock("@/lib/server/api-client", () => ({ apiClient: { post }, ApiError: class extends Error {} }));
vi.mock("@/lib/server/queries", () => ({ getFragrancePage: async () => ({ fragrance: { id } }) }));
vi.mock("@/lib/server/layering-actions", () => ({}));
vi.mock("@/features/collection/fragrance-detail-view", () => ({ FragranceDetailView: () => null }));
vi.mock("./fragrance-content", () => ({ FragranceContent: () => null, FragranceSkeleton: () => null }));
vi.mock("./fragrance-sheet-frame", () => ({ FragranceSheetFrame: () => null }));
vi.mock("./layers-well-with", () => ({}));

const search = { from: "discover", q: "private query" };

// Resolve the async server child of the route's loading boundary before mounting.
async function detail(atelier: boolean, sheet: boolean, query: FragranceQuery = search) {
  const route = sheet ? FragranceSheetRoute : FragrancePageRoute;
  let node: ReactNode = route({ atelier, query, fragranceId: "route-id" });
  while (isValidElement<{ children: ReactNode }>(node) && node.type !== Suspense) {
    node = node.props.children;
  }
  if (!isValidElement<{ children: ReactNode }>(node)) throw Error("Missing loading boundary");
  const child = node.props.children;
  if (!isValidElement(child) || typeof child.type !== "function") throw Error("Missing detail");
  const resolve = child.type as (props: unknown) => Promise<ReactNode>;
  return render(await resolve(child.props));
}

beforeEach(() => {
  member.userId = "member";
  vi.useFakeTimers();
  post.mockReset().mockRejectedValue(new Error("offline"));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it.each([[false, false], [false, true], [true, false], [true, true]])(
  "records only the resolved ID after visible dwell (atelier %s, sheet %s)", async (atelier, sheet) => {
    await detail(atelier, sheet);
    await vi.advanceTimersByTimeAsync(1999);
    expect(post).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("/api/v1/events", { events: [{
      event_type: "discover_open", subject_type: "fragrance", fragrance_ids: [id], context: {}, rating: null,
    }] });
  },
);

it("ignores short visits, non-search links and hidden time", async () => {
  (await detail(true, true)).unmount();
  await detail(false, false, { q: "rose" });
  await detail(true, false, { from: "discover", q: " " });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await detail(true, true);
  await vi.advanceTimersByTimeAsync(5000);
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(1999);
  expect(post).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(post).toHaveBeenCalledTimes(1);
});

it("drops delayed opens if the signed-in member changes", async () => {
  await detail(true, true);
  member.userId = "other";
  await vi.advanceTimersByTimeAsync(3000);
  expect(post).not.toHaveBeenCalled();
});
