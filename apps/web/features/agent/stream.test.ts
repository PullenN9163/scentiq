import { describe, expect, it } from "vitest";
import { readAgentStream } from "./stream";

function stream(chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({ start(controller) { chunks.forEach((chunk) => controller.enqueue(chunk)); controller.close(); } });
}

describe("Agent NDJSON reader", () => {
  it("preserves split lines and multibyte text across transport chunks", async () => {
    const bytes = new TextEncoder().encode('{"type":"text_delta","delta":"fresher 🌿"}\n{"type":"done"}\n');
    const events = [];
    for await (const event of readAgentStream(stream(Array.from(bytes, (byte) => new Uint8Array([byte]))))) events.push(event);
    expect(events).toEqual([{ type: "text_delta", delta: "fresher 🌿" }, { type: "done" }]);
  });
  it("reads the saved chat, what each step found, follow-ups and grounding", async () => {
    const thread = { id: "t1", title: "What today?", updated_at: "2026-12-01T10:00:00Z" };
    const lines = [
      { type: "thread", thread, user_message_id: "u1", message_id: "a1" },
      { type: "tool_started", tool: "get_week_plan", label: "Planning your week…" },
      { type: "tool_finished", tool: "get_week_plan", detail: "7 days" },
      { type: "suggestions", items: ["One", 2, "Two", "Three", "Four", "Five"] },
      { type: "done", grounded: false },
    ];
    const events = [];
    for await (const event of readAgentStream(stream([new TextEncoder().encode(lines.map((line) => JSON.stringify(line)).join("\n"))]))) events.push(event);
    expect(events).toEqual([
      { type: "thread", thread, userMessageId: "u1", messageId: "a1" },
      { type: "tool_started", tool: "get_week_plan", label: "Planning your week…" },
      { type: "tool_finished", tool: "get_week_plan", detail: "7 days" },
      { type: "suggestions", items: ["One", "Two", "Three", "Four"] },
      { type: "done", grounded: false },
    ]);
  });
  it("rejects malformed, unknown, and incomplete streams", async () => {
    for (const text of ['{"type":"secret","token":"x"}\n', '{"type":"text_delta"}\n', '{"type":"text_delta","delta":"partial"}\n', 'bad\n']) {
      const consume = async () => { for await (const event of readAgentStream(stream([new TextEncoder().encode(text)]))) void event; };
      await expect(consume()).rejects.toThrow();
    }
  });
});
