import { auth } from "@clerk/nextjs/server";

import { PictureCache } from "@/lib/server/picture-cache";

type Context = { params: Promise<{ code: string; width: string }> };

// The same for every member and never changed under one code, so one copy serves them all.
const cache = new PictureCache(32 * 1024 * 1024);
const HEADERS = { "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" };

/** Bottle pictures ScentIQ cut out itself, for signed-in members only. */
export async function GET(_request: Request, context: Context): Promise<Response> {
  // The switch that hides every catalog picture. Read when asked, so changing it needs no new build.
  if (process.env["NEXT_PUBLIC_CATALOG_REMOTE_IMAGES"] === "false") return Response.json({ message: "Bottle picture not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const { code, width } = await context.params;
  if (!/^[a-z0-9][a-z0-9-]{2,89}$/.test(code) || !/^(375|750)$/.test(width)) return Response.json({ message: "Bottle picture not found." }, { status: 404 });
  const token = await (await auth()).getToken();
  if (!token) return Response.json({ message: "Sign in to continue." }, { status: 401 });
  const key = `${code}/${width}`;
  const kept = cache.get(key);
  if (kept) return new Response(kept.body, { headers: { ...HEADERS, "Content-Type": kept.type } });
  const base = process.env.API_INTERNAL_URL || (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");
  if (!base) return Response.json({ message: "Bottle pictures are unavailable." }, { status: 503 });
  try {
    const result = await fetch(`${base.replace(/\/+$/, "")}/api/v1/cutouts/${key}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    // A passing failure must not be remembered by the browser.
    if (!result.ok) return Response.json({ message: "Bottle picture unavailable." }, { status: result.status, headers: { "Cache-Control": "no-store" } });
    const picture = { body: new Uint8Array(await result.arrayBuffer()), type: result.headers.get("content-type") ?? "application/octet-stream" };
    cache.set(key, picture);
    return new Response(picture.body, { headers: { ...HEADERS, "Content-Type": picture.type } });
  } catch {
    return Response.json({ message: "Bottle pictures could not be reached. Try again." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
