import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { GET } from "./route";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ getToken: async () => "token" }) }));

const picture = (code: string) => GET(new Request("http://localhost/"), { params: Promise.resolve({ code, width: "375" }) });

beforeEach(() => {
  vi.stubEnv("API_INTERNAL_URL", "http://api.test");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("bottle", { headers: { "Content-Type": "image/avif" } })));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("serves a picture until every catalog picture is switched off", async () => {
  expect((await picture("amber-1")).status).toBe(200);
  vi.stubEnv("NEXT_PUBLIC_CATALOG_REMOTE_IMAGES", "false");
  const response = await picture("amber-1");
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
