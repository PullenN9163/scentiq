import { afterEach, expect, it, vi } from "vitest";
import { WeekBoundary } from "./week-boundary";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ getToken: async () => "test-token" }) }));
vi.mock("./week-view", () => ({ WeekView: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function mockReads(location: string | null, status = 200, connected?: boolean) {
  vi.stubEnv("API_INTERNAL_URL", "https://api.example.test");
  const paths: string[] = [];
  const me = { preferences: { location, timezone: "UTC" } };
  vi.stubGlobal("fetch", async (url: string) => {
    const path = url.split("/api/v1/")[1];
    paths.push(path);
    if (path === "page-data/dashboard?lite=true") {
      return Response.json({ me, has_calendar_connections: connected, insights: { total_items: 0 } }, { status });
    }
    if (path === "me") return Response.json(me);
    if (path === "recommendations/week") return Response.json({ local_date: "2026-11-01" });
    if (path === "calendar/connections") return Response.json([]);
    if (path === "weather/forecast") return Response.json({ days: [], temperature_unit: "F" });
    throw new Error("Unexpected request");
  });
  return paths;
}

it("uses one profile and totals read and skips prediction without a location", async () => {
  const paths = mockReads(null);
  const view = await WeekBoundary();
  expect(paths.sort()).toEqual(["calendar/connections", "page-data/dashboard?lite=true", "recommendations/week"]);
  expect(view.props).toMatchObject({ emptyCollection: true, calendar: { status: "not_connected" } });
});

it("still loads a saved forecast when optional totals fail", async () => {
  const paths = mockReads("Philadelphia", 503);
  const view = await WeekBoundary();
  expect(paths).toContain("me");
  expect(paths).toContain("weather/forecast");
  expect(view.props).toMatchObject({ location: "Philadelphia", emptyCollection: false });
});

it("does not retry a rejected identity with another profile endpoint", async () => {
  const paths = mockReads(null, 401);
  await expect(WeekBoundary()).rejects.toMatchObject({ kind: "unauthorized" });
  expect(paths).not.toContain("me");
});

it("skips the extra connection read only for a confirmed disconnected profile", async () => {
  const paths = mockReads(null, 200, false);
  const view = await WeekBoundary();
  expect(paths).toEqual(["page-data/dashboard?lite=true", "recommendations/week"]);
  expect(view.props.calendar).toEqual({ status: "not_connected" });
});
