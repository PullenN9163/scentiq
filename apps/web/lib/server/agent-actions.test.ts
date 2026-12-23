import { beforeEach, expect, it, vi } from "vitest";

const { ApiError, client } = vi.hoisted(() => ({
  ApiError: class extends Error {
    constructor(public kind: string, message = "Sign in again.") { super(message); }
  },
  client: { get: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/server/api-client", () => ({ apiClient: client, ApiError }));

import { deleteAgentThread, deleteAllAgentThreads, getAgentThread, getAgentThreads, renameAgentThread } from "./agent-actions";

const id = "9d97bb1e-c50e-41aa-9948-3990c193bc79";
beforeEach(() => vi.resetAllMocks());

it("reads, renames and deletes by id", async () => {
  client.get.mockResolvedValue([]);
  client.patch.mockResolvedValue({ id, title: "Winter" });
  expect(await getAgentThreads()).toEqual({ ok: true, data: [] });
  expect(await renameAgentThread(id, "Winter")).toEqual({ ok: true, data: { id, title: "Winter" } });
  expect(client.patch).toHaveBeenCalledWith(`/api/v1/agent/threads/${id}`, { title: "Winter" });
  await deleteAgentThread(id);
  await deleteAllAgentThreads();
  expect(client.delete.mock.calls).toEqual([[`/api/v1/agent/threads/${id}`], ["/api/v1/agent/threads"]]);
});

it("never puts anything but an id in the path", async () => {
  expect((await getAgentThread("../../me")).ok).toBe(false);
  // An empty id would otherwise address every chat.
  expect((await deleteAgentThread("")).ok).toBe(false);
  expect(client.get).not.toHaveBeenCalled();
  expect(client.delete).not.toHaveBeenCalled();
});

it("says when a chat has gone, and counts deleting it again as done", async () => {
  client.get.mockRejectedValue(new ApiError("not_found"));
  client.delete.mockRejectedValue(new ApiError("not_found"));
  expect(await getAgentThread(id)).toEqual({ ok: false, error: "This chat has been deleted.", missing: true });
  expect(await deleteAgentThread(id)).toEqual({ ok: true, data: null });
});

it("passes on an expired session and hides other failures", async () => {
  client.get.mockRejectedValueOnce(new ApiError("unauthorized")).mockRejectedValueOnce(new Error("ECONNREFUSED 10.0.0.4"));
  expect(await getAgentThreads()).toEqual({ ok: false, error: "Sign in again." });
  expect(await getAgentThreads()).toEqual({ ok: false, error: "Could not load your chats." });
});
