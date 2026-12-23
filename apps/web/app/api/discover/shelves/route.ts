import { apiClient, ApiError } from "@/lib/server/api-client";
import type { DiscoveryShelves } from "@/types/api";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request): Promise<Response> {
  try {
    const shelves = await apiClient.get<DiscoveryShelves>("/api/v1/discovery-shelves", { signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]) });
    return Response.json(shelves, { headers });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    const message = status === 401 ? "Sign in again to continue." : "The shelves are temporarily unavailable.";
    return Response.json({ message }, { status, headers });
  }
}
