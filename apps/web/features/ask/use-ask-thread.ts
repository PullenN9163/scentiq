"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { readAgentStream, type AgentCard } from "@/features/agent/stream";
import {
  deleteAgentThread,
  deleteAllAgentThreads,
  getAgentStarters,
  getAgentThread,
  getAgentThreads,
  renameAgentThread,
} from "@/lib/server/agent-actions";
import type { AgentMessage, AgentStarter, AgentThreadSummary } from "@/types/agent";

export type AskStep = { tool: string; label: string; detail?: string | null };

export type AskTurn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  cards: AgentCard[];
  steps: AskStep[];
  suggestions: string[];
  status: "pending" | "complete" | "stopped" | "fallback";
  /** False when nothing was looked up, so the answer is general knowledge. */
  grounded: boolean;
  /** The service has this message, so it can be replaced by its id. */
  saved: boolean;
  /** Why the plain engine answered instead of the model. */
  fallback?: string;
  error?: string;
};

export type AskContext = { fragranceId: string; name: string; brand: string };

export const MAX_QUESTION = 2000;

/** "About Another 13 by Le Labo: " */
export function contextPrefix(context: AskContext): string {
  return `About ${context.name} by ${context.brand}: `;
}

/** Splits a question into the fragrance it was asked about and the question itself. */
export function splitContext(text: string): { about: string | null; question: string } {
  const match = /^About ([^:\n]{1,160} by [^:\n]{1,120}): ([\s\S]+)$/.exec(text);
  return match ? { about: match[1], question: match[2] } : { about: null, question: text };
}

function turnFrom(message: AgentMessage): AskTurn {
  return {
    id: message.id,
    role: message.role,
    text: message.content,
    cards: message.cards as AgentCard[],
    steps: message.steps,
    suggestions: message.suggestions,
    // Whoever was streaming this answer has gone, so it will not grow any further here.
    status: message.status === "pending" ? "stopped" : message.status,
    grounded: message.grounded,
    saved: true,
  };
}

const blank = { cards: [], steps: [], suggestions: [], grounded: true, saved: false } satisfies Partial<AskTurn>;

async function failure(response: Response): Promise<string> {
  if (response.status === 401) return "Your session expired. Sign in again to continue.";
  if (response.status === 404) return "This chat has been deleted. Start a new one to continue.";
  if (response.status === 409) {
    const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
    if (typeof body?.message === "string") return body.message;
  }
  return "Scentinel could not answer. Please try again.";
}

/** One saved chat at a time, the list of the others, and the answer being streamed. */
export function useAskThread() {
  const [thread, setThread] = useState<AgentThreadSummary | null>(null);
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [threads, setThreads] = useState<AgentThreadSummary[] | null>(null);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [starters, setStarters] = useState<AgentStarter[] | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const controller = useRef<AbortController | null>(null);
  const wanted = useRef<string | null>(null);
  const current = useRef({ thread, turns });
  useEffect(() => { current.current = { thread, turns }; }, [thread, turns]);
  useEffect(() => () => { controller.current?.abort(); }, []);

  /** Loads the chat list and the opening questions, once. */
  const prepared = useRef(false);
  const loadThreads = useCallback(async () => {
    setThreadsError(null);
    const result = await getAgentThreads().catch(() => null);
    if (result?.ok) setThreads(result.data);
    else setThreadsError(result?.error ?? "Could not load your chats.");
  }, []);
  const prepare = useCallback(() => {
    if (prepared.current) return;
    prepared.current = true;
    void loadThreads();
    void getAgentStarters().then((result) => setStarters(result.ok ? result.data : []), () => setStarters([]));
  }, [loadThreads]);

  const send = useCallback(async (message: string, replace?: AskTurn) => {
    const question = message.trim();
    if (!question || question.length > MAX_QUESTION || controller.current) return;
    const active = new AbortController();
    controller.current = active;
    wanted.current = null;
    const { thread: into, turns: before } = current.current;
    const cut = replace ? before.findIndex((turn) => turn.id === replace.id) : -1;
    let userId: string = crypto.randomUUID();
    let answerId: string = crypto.randomUUID();
    setTurns([
      ...(cut >= 0 ? before.slice(0, cut) : before),
      { ...blank, id: userId, role: "user", text: question, status: "complete" },
      { ...blank, id: answerId, role: "assistant", text: "", status: "pending" },
    ]);
    setStreaming(true);
    setAnnouncement("Scentinel is preparing your answer.");
    const update = (change: (turn: AskTurn) => AskTurn) => {
      const id = answerId;
      setTurns((items) => items.map((turn) => (turn.id === id ? change(turn) : turn)));
    };
    try {
      const response = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: question,
          save: true,
          ...(into ? { thread_id: into.id } : {}),
          ...(into && replace?.saved ? { replace_message_id: replace.id } : {}),
        }),
        signal: active.signal,
      });
      if (!response.ok || !response.body) throw new Error(await failure(response));
      for await (const event of readAgentStream(response.body)) {
        if (event.type === "thread") {
          const previous = [userId, answerId];
          userId = event.userMessageId;
          answerId = event.messageId;
          const [oldUser, oldAnswer] = previous;
          const next = [userId, answerId];
          setTurns((items) => items.map((turn) => (turn.id === oldUser ? { ...turn, id: next[0], saved: true } : turn.id === oldAnswer ? { ...turn, id: next[1], saved: true } : turn)));
          setThread(event.thread);
          setThreads((items) => [event.thread, ...(items ?? []).filter((item) => item.id !== event.thread.id)]);
        } else if (event.type === "text_delta") update((turn) => ({ ...turn, text: turn.text + event.delta }));
        else if (event.type === "card") update((turn) => ({ ...turn, cards: [...turn.cards, event.card] }));
        else if (event.type === "tool_started") update((turn) => ({ ...turn, steps: [...turn.steps, { tool: event.tool ?? "", label: event.label ?? "Checking…" }] }));
        else if (event.type === "tool_finished") update((turn) => ({ ...turn, steps: turn.steps.map((step, index) => (index === turn.steps.length - 1 ? { ...step, detail: event.detail ?? "Done" } : step)) }));
        else if (event.type === "suggestions") update((turn) => ({ ...turn, suggestions: event.items }));
        else if (event.type === "fallback") update((turn) => ({ ...turn, fallback: event.label }));
        else if (event.type === "done") {
          update((turn) => ({ ...turn, text: turn.text.trim(), status: turn.fallback ? "fallback" : "complete", grounded: event.grounded ?? true }));
          setAnnouncement("Scentinel's answer is ready.");
        }
      }
    } catch (error) {
      const stopped = active.signal.aborted;
      const reason = error instanceof Error && !(error instanceof TypeError) ? error.message : "Scentinel is unavailable. Check your connection and try again.";
      update((turn) => ({ ...turn, status: "stopped", error: stopped ? undefined : reason }));
      setAnnouncement(stopped ? "Answer stopped." : "Scentinel could not answer.");
    } finally {
      if (controller.current === active) {
        controller.current = null;
        setStreaming(false);
      }
    }
  }, []);

  const stop = useCallback(() => controller.current?.abort(), []);

  /** Let go of the answer being streamed, so another chat can take its place at once. */
  const release = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setStreaming(false);
  }, []);

  /** Ask the last question again, in place of its answer. */
  const retry = useCallback(() => {
    const last = current.current.turns.findLast((turn) => turn.role === "user");
    if (last) void send(last.text, last);
  }, [send]);

  /** Change an earlier question. Everything after it is replaced. */
  const edit = useCallback((turn: AskTurn, text: string) => send(text, turn), [send]);

  const startNew = useCallback(() => {
    release();
    wanted.current = null;
    setOpening(null);
    setThread(null);
    setTurns([]);
    setAnnouncement("New chat.");
  }, [release]);

  const open = useCallback(async (id: string) => {
    if (current.current.thread?.id === id) return;
    release();
    wanted.current = id;
    setOpening(id);
    const result = await getAgentThread(id).catch(() => null);
    // Another chat was chosen, or a question asked, while this one loaded.
    if (wanted.current !== id) return;
    wanted.current = null;
    setOpening(null);
    if (!result?.ok) {
      toast.error(result?.error ?? "Could not open that chat. Try again.");
      if (result?.missing) setThreads((items) => items?.filter((item) => item.id !== id) ?? null);
      return;
    }
    const { messages, ...summary } = result.data;
    setThread(summary);
    setTurns(messages.map(turnFrom));
    setAnnouncement(`Opened ${summary.title}.`);
  }, [release]);

  const rename = useCallback(async (id: string, title: string) => {
    const result = await renameAgentThread(id, title).catch(() => null);
    if (!result?.ok) { toast.error(result?.error ?? "Could not rename that chat. Try again."); return false; }
    setThreads((items) => items?.map((item) => (item.id === id ? result.data : item)) ?? null);
    setThread((value) => (value?.id === id ? result.data : value));
    return true;
  }, []);

  const remove = useCallback(async (id: string) => {
    if (current.current.thread?.id === id) release();
    const result = await deleteAgentThread(id).catch(() => null);
    if (!result?.ok) { toast.error(result?.error ?? "Could not delete that chat. Try again."); return false; }
    setThreads((items) => items?.filter((item) => item.id !== id) ?? null);
    if (current.current.thread?.id === id) startNew();
    return true;
  }, [release, startNew]);

  const removeAll = useCallback(async () => {
    release();
    const result = await deleteAllAgentThreads().catch(() => null);
    if (!result?.ok) { toast.error(result?.error ?? "Could not delete your chats. Try again."); return false; }
    setThreads([]);
    startNew();
    return true;
  }, [release, startNew]);

  return useMemo(
    () => ({ thread, turns, threads, threadsError, starters, streaming, opening, announcement, prepare, loadThreads, send, stop, retry, edit, startNew, open, rename, remove, removeAll }),
    [thread, turns, threads, threadsError, starters, streaming, opening, announcement, prepare, loadThreads, send, stop, retry, edit, startNew, open, rename, remove, removeAll],
  );
}

export type AskThread = ReturnType<typeof useAskThread>;
