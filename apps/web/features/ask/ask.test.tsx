import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fragranceSummary } from "@/test/catalog-fixtures";
import type { AgentMessage, AgentThreadSummary } from "@/types/agent";

import { AskPage } from "./ask-page";
import { AskProvider, useAsk } from "./ask-provider";
import { AskResult } from "./ask-results";
import { groupChats } from "./chat-list";
import { contextPrefix, splitContext } from "./use-ask-thread";

const path = vi.hoisted(() => ({ current: "/dashboard" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => path.current }));
const wear = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/recommendation-actions", () => ({ wearRecommendation: wear }));
const api = vi.hoisted(() => ({
  getAgentThreads: vi.fn(),
  getAgentThread: vi.fn(),
  getAgentStarters: vi.fn(),
  renameAgentThread: vi.fn(),
  deleteAgentThread: vi.fn(),
  deleteAllAgentThreads: vi.fn(),
}));
vi.mock("@/lib/server/agent-actions", () => api);

const chat = (id: string, title: string, updated_at = new Date().toISOString()): AgentThreadSummary => ({ id, title, updated_at });
const said = (id: string, role: "user" | "assistant", content: string, rest: Partial<AgentMessage> = {}): AgentMessage =>
  ({ id, role, content, cards: [], steps: [], suggestions: [], status: "complete", grounded: true, created_at: "2026-12-01T10:00:00Z", ...rest });
const opened = (id = "t1", user = "u1", answer = "a1", title = "What today?") => ({ type: "thread", thread: chat(id, title), user_message_id: user, message_id: answer });

/** A streamed answer. With `hold`, the last event waits for `release`. */
function ndjson(events: unknown[], { hold = false }: { hold?: boolean } = {}) {
  const encoder = new TextEncoder();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const [index, event] of events.entries()) {
        if (hold && index === events.length - 1) await gate;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      }
      controller.close();
    },
  });
  return { response: new Response(body, { status: 200 }), release };
}

/** Answers each request in turn, and fails the stream when its request is stopped, as fetch does. */
const fetchMock = vi.fn();
function streams(...answers: Response[]) {
  for (const answer of answers) {
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      if (!answer.body) return answer;
      const reader = answer.body.getReader();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init.signal?.addEventListener("abort", () => controller.error(new DOMException("Stopped", "AbortError")));
          void (async () => {
            for (;;) {
              const { value, done } = await reader.read();
              if (init.signal?.aborted) return;
              if (done) { controller.close(); return; }
              controller.enqueue(value);
            }
          })();
        },
      });
      return new Response(body, { status: answer.status });
    });
  }
}
const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

beforeEach(() => {
  path.current = "/dashboard";
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  wear.mockResolvedValue({ ok: true, data: { id: "w1" } });
  api.getAgentThreads.mockResolvedValue({ ok: true, data: [] });
  api.getAgentStarters.mockResolvedValue({ ok: true, data: [{ label: "Blend with Another 13", question: "What can I layer with Another 13?" }] });
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

function Opener({ about }: { about?: boolean }) {
  const ask = useAsk();
  return <button onClick={() => ask(about ? { fragranceId: "f1", name: "Another 13", brand: "Le Labo" } : null)}>Open Ask</button>;
}

async function openPanel(about = false) {
  const user = userEvent.setup();
  render(<AskProvider><Opener about={about} /></AskProvider>);
  await user.click(screen.getByRole("button", { name: "Open Ask" }));
  return { user, field: await screen.findByLabelText("Ask Scentinel") };
}

describe("Scentinel panel", () => {
  it("opens on suggestions drawn from the member's shelf, and asks the full question behind one", async () => {
    streams(ndjson([{ type: "done" }]).response);
    const { user } = await openPanel();
    const panel = screen.getByRole("dialog", { name: "Scentinel" });
    expect(within(panel).getByRole("heading", { name: "What should we decide?" })).toBeInTheDocument();
    await user.click(await within(panel).findByRole("button", { name: "Blend with Another 13" }));
    await waitFor(() => expect(sent(0)).toEqual({ message: "What can I layer with Another 13?", save: true }));
  });

  it("falls back to general suggestions when the member's own cannot be loaded", async () => {
    api.getAgentStarters.mockRejectedValue(new Error("offline"));
    await openPanel();
    expect(await screen.findByRole("button", { name: "Plan my week" })).toBeInTheDocument();
  });

  it("streams steps, text, cards and follow-ups, then folds the steps away", async () => {
    const stream = ndjson([
      opened(),
      { type: "tool_started", tool: "get_today_recommendations", label: "Checking today's weather…" },
      { type: "tool_finished", tool: "get_today_recommendations", detail: "Cloudy" },
      { type: "text_delta", delta: "Wear **Another" },
      { type: "text_delta", delta: " 13**." },
      { type: "card", card: { kind: "fragrance", data: fragranceSummary({ id: "f9", name: "Santal 33" }) } },
      { type: "suggestions", items: ["Plan the rest of my week"] },
      { type: "done", grounded: true },
    ], { hold: true });
    streams(stream.response, ndjson([opened("t1", "u2", "a2"), { type: "done" }]).response);
    const { user, field } = await openPanel();
    await user.type(field, "What today?{Enter}");
    expect(await screen.findByText("Another 13", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    stream.release();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByText("What I checked").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Cloudy")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Santal 33" })).toHaveAttribute("href", "/collection/f9");
    expect(screen.queryByText(/Answered without checking/)).not.toBeInTheDocument();
    // A follow-up continues the same saved chat.
    await user.click(screen.getByRole("button", { name: "Plan the rest of my week" }));
    await waitFor(() => expect(sent(1)).toEqual({ message: "Plan the rest of my week", save: true, thread_id: "t1" }));
  });

  it("says when an answer is general knowledge, and when the AI was unavailable", async () => {
    streams(
      ndjson([opened(), { type: "text_delta", delta: "EDP lasts longer." }, { type: "done", grounded: false }]).response,
      ndjson([opened("t1", "u2", "a2"), { type: "fallback", label: "The AI is resting." }, { type: "text_delta", delta: "Wear Alpha." }, { type: "done" }]).response,
    );
    const { user, field } = await openPanel();
    await user.type(field, "EDP or EDT?{Enter}");
    expect(await screen.findByText("Answered without checking your shelf or the catalog.")).toBeInTheDocument();
    await user.type(field, "And today?{Enter}");
    expect(await screen.findByText("The AI is resting.")).toBeInTheDocument();
  });

  it("asks about the fragrance it was opened from, once", async () => {
    streams(ndjson([opened(), { type: "done" }]).response);
    const { user, field } = await openPanel(true);
    expect(screen.getByText("About Another 13")).toBeInTheDocument();
    await user.type(field, "Is it good for work?{Enter}");
    await waitFor(() => expect(sent(0).message).toBe("About Another 13 by Le Labo: Is it good for work?"));
    expect(screen.getByText("Is it good for work?")).toBeInTheDocument();
    expect(screen.getByText("About Another 13 by Le Labo")).toBeInTheDocument();
    expect(screen.queryByText("About Another 13")).not.toBeInTheDocument();
  });

  it("keeps Shift+Enter as a new line and closes on Escape", async () => {
    const { user, field } = await openPanel();
    await user.type(field, "Line one{Shift>}{Enter}{/Shift}Line two");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(field).toHaveValue("Line one\nLine two");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps what had arrived when an answer is stopped", async () => {
    streams(ndjson([opened(), { type: "text_delta", delta: "Half an answer" }, { type: "done" }], { hold: true }).response);
    const { user, field } = await openPanel();
    await user.type(field, "Hello{Enter}");
    expect(await screen.findByText("Half an answer")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("This answer was stopped.")).toBeInTheDocument();
    expect(screen.getByText("Half an answer")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("retries an interrupted answer in place of the broken one", async () => {
    streams(
      ndjson([opened(), { type: "text_delta", delta: "Partial" }]).response,
      ndjson([opened("t1", "u2", "a2"), { type: "text_delta", delta: "Whole" }, { type: "done" }]).response,
    );
    const { user, field } = await openPanel();
    await user.type(field, "Hello{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Advisor response was interrupted. Please try again.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Whole")).toBeInTheDocument();
    expect(sent(1)).toEqual({ message: "Hello", save: true, thread_id: "t1", replace_message_id: "u1" });
    expect(screen.getAllByRole("article", { name: "Your question" })).toHaveLength(1);
    expect(screen.queryByText("Partial")).not.toBeInTheDocument();
  });

  it("does not ask the service to replace a question it never saved", async () => {
    streams(new Response("{}", { status: 503 }), ndjson([opened(), { type: "done" }]).response);
    const { user, field } = await openPanel();
    await user.type(field, "Hello{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Scentinel could not answer. Please try again.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(sent(1)).toEqual({ message: "Hello", save: true }));
  });

  it("replaces everything after an edited question and keeps the fragrance it was about", async () => {
    streams(
      ndjson([opened(), { type: "text_delta", delta: "First answer" }, { type: "done" }]).response,
      ndjson([opened("t1", "u2", "a2"), { type: "text_delta", delta: "Second answer" }, { type: "done" }]).response,
      ndjson([opened("t1", "u3", "a3"), { type: "text_delta", delta: "New answer" }, { type: "done" }]).response,
    );
    const { user, field } = await openPanel(true);
    await user.type(field, "For work?{Enter}");
    await screen.findByText("First answer");
    await user.type(field, "And dinner?{Enter}");
    await screen.findByText("Second answer");
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Edit" })[0]).toBeEnabled());
    await user.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    const editor = screen.getByLabelText("Edit your question");
    expect(editor).toHaveValue("For work?");
    await user.clear(editor);
    await user.type(editor, "For a wedding?{Enter}");
    expect(await screen.findByText("New answer")).toBeInTheDocument();
    expect(sent(2)).toEqual({ message: "About Another 13 by Le Labo: For a wedding?", save: true, thread_id: "t1", replace_message_id: "u1" });
    expect(screen.queryByText("And dinner?")).not.toBeInTheDocument();
    expect(screen.queryByText("Second answer")).not.toBeInTheDocument();
  });

  it("opens and closes with Ctrl K", async () => {
    const user = userEvent.setup();
    render(<AskProvider><Opener /></AskProvider>);
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog", { name: "Scentinel" })).toBeInTheDocument();
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("Scentinel page", () => {
  function renderPage(chatId: string | null = null) {
    path.current = "/agent";
    window.history.replaceState(null, "", chatId ? `/agent?chat=${chatId}` : "/agent");
    const user = userEvent.setup();
    render(<AskProvider><Opener /><AskPage chatId={chatId} /></AskProvider>);
    return { user, list: within(screen.getByRole("complementary", { name: "Chats" })) };
  }

  it("opens the chat in the address, and drops it for a new one", async () => {
    api.getAgentThreads.mockResolvedValue({ ok: true, data: [chat("t7", "Plan my week")] });
    api.getAgentThread.mockResolvedValue({ ok: true, data: { ...chat("t7", "Plan my week"), messages: [said("u", "user", "Plan it"), said("a", "assistant", "Seven light days.", { status: "pending" })] } });
    const { user, list } = renderPage("t7");
    expect(await screen.findByText("Seven light days.")).toBeInTheDocument();
    // Whoever was streaming it has gone, so it reads as stopped rather than spinning for ever.
    expect(screen.getByText("This answer was stopped.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Plan my week" })).toBeInTheDocument();
    expect(await list.findByRole("button", { name: "Plan my week" })).toHaveAttribute("aria-current", "true");
    await user.click(list.getByRole("button", { name: "New chat" }));
    expect(screen.getByRole("heading", { level: 1, name: "What should we decide?" })).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("puts a new chat at the top of the list and in the address", async () => {
    api.getAgentThreads.mockResolvedValue({ ok: true, data: [chat("t7", "Plan my week")] });
    streams(ndjson([opened("t8", "u1", "a1", "What today?"), { type: "done" }]).response);
    const { user, list } = renderPage();
    await list.findByRole("button", { name: "Plan my week" });
    await user.type(screen.getByLabelText("Ask Scentinel"), "What today?{Enter}");
    expect(await list.findByRole("button", { name: "What today?" })).toHaveAttribute("aria-current", "true");
    await waitFor(() => expect(window.location.search).toBe("?chat=t8"));
  });

  it("sends Ask to the composer already on the page", async () => {
    const { user } = renderPage();
    await user.click(screen.getByRole("button", { name: "Open Ask" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Ask Scentinel")).toHaveFocus();
  });

  it("lets go of an answer still streaming when another chat is opened", async () => {
    api.getAgentThreads.mockResolvedValue({ ok: true, data: [chat("t7", "Plan my week")] });
    api.getAgentThread.mockResolvedValue({ ok: true, data: { ...chat("t7", "Plan my week"), messages: [said("u", "user", "Plan it"), said("a", "assistant", "Seven light days.")] } });
    const stream = ndjson([opened("t8"), { type: "text_delta", delta: "Unfinished" }, { type: "done" }], { hold: true });
    streams(stream.response);
    const { user, list } = renderPage();
    await user.type(screen.getByLabelText("Ask Scentinel"), "Hello{Enter}");
    await screen.findByText("Unfinished");
    await user.click(list.getByRole("button", { name: "Plan my week" }));
    expect(await screen.findByText("Seven light days.")).toBeInTheDocument();
    await act(async () => stream.release());
    expect(screen.queryByText("Unfinished")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("renames a chat, deletes it only once confirmed, and deletes them all", async () => {
    api.getAgentThreads.mockResolvedValue({ ok: true, data: [chat("t1", "First"), chat("t2", "Second"), chat("t3", "Third")] });
    api.renameAgentThread.mockImplementation(async (id: string, title: string) => ({ ok: true, data: chat(id, title) }));
    api.deleteAgentThread.mockResolvedValue({ ok: true, data: null });
    api.deleteAllAgentThreads.mockResolvedValue({ ok: true, data: null });
    const { user, list } = renderPage();
    await user.click(await list.findByRole("button", { name: "Options for First" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const name = list.getByLabelText("Chat name");
    await user.clear(name);
    await user.type(name, "Winter{Enter}");
    expect(await list.findByRole("button", { name: "Winter" })).toBeInTheDocument();
    expect(api.renameAgentThread).toHaveBeenCalledWith("t1", "Winter");

    await user.click(list.getByRole("button", { name: "Options for Second" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(list.getByRole("button", { name: "Keep" })).toHaveFocus();
    expect(api.deleteAgentThread).not.toHaveBeenCalled();
    await user.click(list.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(list.queryByText("Second")).not.toBeInTheDocument());
    expect(api.deleteAgentThread).toHaveBeenCalledWith("t2");

    await user.click(list.getByRole("button", { name: "Delete all chats" }));
    expect(api.deleteAllAgentThreads).not.toHaveBeenCalled();
    await user.click(list.getByRole("button", { name: "Delete all" }));
    expect(await list.findByText("Your chats will appear here.")).toBeInTheDocument();
  });

  it("keeps a chat that could not be deleted", async () => {
    api.getAgentThreads.mockResolvedValue({ ok: true, data: [chat("t1", "First")] });
    api.deleteAgentThread.mockResolvedValue({ ok: false, error: "Could not delete that chat. Try again." });
    const { user, list } = renderPage();
    await user.click(await list.findByRole("button", { name: "Options for First" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await user.click(list.getByRole("button", { name: "Delete" }));
    expect(await list.findByRole("button", { name: "First" })).toBeInTheDocument();
  });

  it("offers to load the list again when it fails", async () => {
    api.getAgentThreads.mockResolvedValueOnce({ ok: false, error: "Could not load your chats." }).mockResolvedValueOnce({ ok: true, data: [chat("t1", "First")] });
    const { user, list } = renderPage();
    await user.click(await list.findByRole("button", { name: "Try again" }));
    expect(await list.findByRole("button", { name: "First" })).toBeInTheDocument();
  });
});

describe("Chat helpers", () => {
  it("groups chats by the member's own days", () => {
    const now = new Date(2026, 11, 22, 9);
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    const groups = groupChats([chat("a", "a", at(22, 0)), chat("b", "b", at(21, 23)), chat("c", "c", at(16, 1)), chat("d", "d", at(15, 23))], now);
    expect(groups.map(([label, items]) => [label, items.map((item) => item.id)])).toEqual([["Today", ["a"]], ["Yesterday", ["b"]], ["This week", ["c"]], ["Earlier", ["d"]]]);
  });

  it("splits a question from the fragrance it is about", () => {
    const prefix = contextPrefix({ fragranceId: "f", name: "Another 13", brand: "Le Labo" });
    expect(splitContext(`${prefix}Is it good: for work?`)).toEqual({ about: "Another 13 by Le Labo", question: "Is it good: for work?" });
    expect(splitContext("About time: what should I wear?")).toEqual({ about: null, question: "About time: what should I wear?" });
  });
});

describe("Scentinel result cards", () => {
  const recommendation = { id: "r1", score: 80.4, reasons: ["Clean musk for a cool day"], fragrance: fragranceSummary({ id: "f1", name: "Another 13" }), alternatives: [{ fragrance: fragranceSummary({ id: "f2", name: "Santal 33" }) }], context: { local_date: "2026-11-16", occasion: "work", daypart: "day" }, recommended_sprays: 3 };

  it("shows a pick with its reasons, alternatives and Wear it", async () => {
    const user = userEvent.setup();
    render(<AskResult card={{ kind: "recommendation", data: recommendation }} />);
    expect(screen.getByRole("link", { name: "Another 13" })).toHaveAttribute("href", "/collection/f1");
    expect(screen.getByText("Mon · Work")).toBeInTheDocument();
    expect(screen.getByText(/3 sprays · 80 match/)).toBeInTheDocument();
    expect(screen.getByText("Clean musk for a cool day")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Santal 33" })).toHaveAttribute("href", "/collection/f2");
    await user.click(screen.getByRole("button", { name: "Wear it" }));
    await waitFor(() => expect(wear).toHaveBeenCalledWith("r1", { selected_fragrance_id: "f1", sprays: 3, occasion: "work", setting: null, notes: null }));
    expect(await screen.findByRole("button", { name: "Worn" })).toBeDisabled();
  });

  it("shows a week as seven plates", () => {
    render(<AskResult card={{ kind: "week", data: { recommendations: [recommendation], gaps: ["No bottle for Sunday"] } }} />);
    const week = within(screen.getByRole("list", { name: "Your week" }));
    expect(week.getByText("Mon")).toBeInTheDocument();
    expect(week.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("No bottle for Sunday")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Week" })).toHaveAttribute("href", "/week");
  });

  it("shows a blend in the order it is sprayed, with Open in Blend", () => {
    const stack = { mode: "balanced", goal: "warmer", score: 0.78, verdict: "Strong fit", items: [{ fragrance: fragranceSummary({ id: "b", name: "Beta" }), application_order: 2, suggested_sprays: 1, role: "accent" }, { fragrance: fragranceSummary({ id: "a", name: "Alpha" }), application_order: 1, suggested_sprays: 2, role: "anchor" }] };
    render(<AskResult card={{ kind: "layering", data: [stack] }} />);
    expect(screen.getByText("Alpha + Beta")).toBeInTheDocument();
    expect(screen.getByText("78 fit · Strong fit")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["2 sprays of Alpha", "1 spray of Beta"]);
    expect(screen.getByTestId("blend-bottle")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Blend" })).toHaveAttribute("href", "/layering?stack=a%2Cb&mode=balanced&goal=warmer");
  });

  it("shows habits, neglected bottles, wears, suggestions and an empty shelf", () => {
    const show = (card: Parameters<typeof AskResult>[0]["card"]) => render(<AskResult card={card} />);
    let view = show({ kind: "insights", data: { owned_items: 22, total_wears: 42, most_worn: [{ fragrance_id: "f1", fragrance_name: "Another 13", wear_count: 1 }] } });
    expect(screen.getByText("Bottles owned").nextElementSibling).toHaveTextContent("22");
    expect(screen.getByText("1 wear")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Your taste" })).toHaveAttribute("href", "/insights");
    view.unmount();
    view = show({ kind: "insights", data: [{ fragrance_id: "f1", fragrance_name: "Alpha", last_worn_at: null }, { fragrance_id: "f2", fragrance_name: "Beta", last_worn_at: "2026-10-01T12:00:00Z" }] });
    expect(screen.getByText("Not worn yet")).toBeInTheDocument();
    expect(screen.getByText("Last worn 1 Oct 2026")).toBeInTheDocument();
    expect(screen.queryByText("Bottles owned")).not.toBeInTheDocument();
    view.unmount();
    view = show({ kind: "wears", data: [{ fragrance_name: "Another 13", worn_at: "2026-11-10T12:00:00Z" }] });
    expect(screen.getByText("Another 13").nextElementSibling).toHaveTextContent(/10 Nov/);
    view.unmount();
    view = show({ kind: "discover", data: [{ fragrance: fragranceSummary({ id: "d1", name: "Discovery" }), reasons: ["Adds something new"] }] });
    expect(screen.getByText("Adds something new")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Discover" })).toBeInTheDocument();
    view.unmount();
    show({ kind: "collection", data: [] });
    expect(screen.getByText("No matching results in your recorded data.")).toBeInTheDocument();
  });
});
