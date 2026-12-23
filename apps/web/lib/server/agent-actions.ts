"use server";

import { z } from "zod";

import { apiClient, ApiError } from "@/lib/server/api-client";
import type { AgentStarter, AgentThreadDetail, AgentThreadSummary } from "@/types/agent";

type Result<T> = { ok: true; data: T } | { ok: false; error: string; missing?: boolean };

const THREADS = "/api/v1/agent/threads";
const threadPath = (id: string) => `${THREADS}/${z.uuid().parse(id)}`;

async function attempt<T>(work: () => Promise<T>, fallback: string): Promise<Result<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    if (!(error instanceof ApiError)) return { ok: false, error: fallback };
    if (error.kind === "not_found") return { ok: false, error: "This chat has been deleted.", missing: true };
    return { ok: false, error: error.kind === "unauthorized" ? error.message : fallback };
  }
}

export async function getAgentThreads(): Promise<Result<AgentThreadSummary[]>> {
  return attempt(() => apiClient.get<AgentThreadSummary[]>(THREADS), "Could not load your chats.");
}

export async function getAgentThread(id: string): Promise<Result<AgentThreadDetail>> {
  return attempt(() => apiClient.get<AgentThreadDetail>(threadPath(id)), "Could not open that chat. Try again.");
}

export async function getAgentStarters(): Promise<Result<AgentStarter[]>> {
  return attempt(() => apiClient.get<AgentStarter[]>("/api/v1/agent/starters"), "Could not load suggestions.");
}

export async function renameAgentThread(id: string, title: string): Promise<Result<AgentThreadSummary>> {
  return attempt(() => apiClient.patch<AgentThreadSummary>(threadPath(id), { title }), "Could not rename that chat. Try again.");
}

export async function deleteAgentThread(id: string): Promise<Result<null>> {
  const result = await attempt(async () => { await apiClient.delete(threadPath(id)); return null; }, "Could not delete that chat. Try again.");
  // Already gone is what was asked for.
  return !result.ok && result.missing ? { ok: true, data: null } : result;
}

export async function deleteAllAgentThreads(): Promise<Result<null>> {
  return attempt(async () => { await apiClient.delete(THREADS); return null; }, "Could not delete your chats. Try again.");
}
