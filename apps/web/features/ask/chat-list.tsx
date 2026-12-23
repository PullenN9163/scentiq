"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal, SquarePen } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/atelier/button";
import type { AgentThreadSummary } from "@/types/agent";

import type { AskThread } from "./use-ask-thread";
import styles from "./chat-list.module.css";

const DAY = 86_400_000;

/** Chats under Today, Yesterday, This week and Earlier, by the member's own clock. */
export function groupChats(threads: readonly AgentThreadSummary[], now = new Date()): [label: string, threads: AgentThreadSummary[]][] {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: [string, AgentThreadSummary[]][] = [["Today", []], ["Yesterday", []], ["This week", []], ["Earlier", []]];
  for (const thread of threads) {
    const at = new Date(thread.updated_at).getTime();
    groups[at >= midnight ? 0 : at >= midnight - DAY ? 1 : at >= midnight - 6 * DAY ? 2 : 3][1].push(thread);
  }
  return groups.filter(([, items]) => items.length > 0);
}

function ChatRow({ thread, active, ask, onPick }: { thread: AgentThreadSummary; active: boolean; ask: AskThread; onPick?: () => void }) {
  const [mode, setMode] = useState<"row" | "rename" | "delete">("row");
  const [title, setTitle] = useState(thread.title);
  const [busy, setBusy] = useState(false);
  if (mode === "rename") {
    return (
      <form
        className={styles.rename}
        onSubmit={async (event) => {
          event.preventDefault();
          const next = title.trim();
          if (!next || busy) return;
          setBusy(true);
          if (next === thread.title || (await ask.rename(thread.id, next))) setMode("row");
          setBusy(false);
        }}
      >
        <label htmlFor={`chat-${thread.id}`} className="sr-only">Chat name</label>
        <input id={`chat-${thread.id}`} autoFocus maxLength={120} value={title} onFocus={(event) => event.target.select()} onChange={(event) => setTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setTitle(thread.title); setMode("row"); } }} />
        <Button size="sm" variant="soft" type="submit" disabled={busy || !title.trim()}>Save</Button>
      </form>
    );
  }
  if (mode === "delete") {
    return (
      <div className={styles.confirm} role="group" aria-label={`Delete ${thread.title}?`}>
        <span className={styles.confirmText}>Delete this chat?</span>
        <Button size="sm" variant="text" autoFocus onClick={() => setMode("row")}>Keep</Button>
        <Button size="sm" variant="danger" disabled={busy} onClick={async () => { setBusy(true); if (!(await ask.remove(thread.id))) { setBusy(false); setMode("row"); } }}>Delete</Button>
      </div>
    );
  }
  return (
    <div className={styles.row} data-active={active}>
      <button type="button" className={styles.open} aria-current={active ? "true" : undefined} onClick={() => { void ask.open(thread.id); onPick?.(); }}>{thread.title}</button>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className={styles.more} aria-label={`Options for ${thread.title}`}><MoreHorizontal aria-hidden="true" /></DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          {/* Focus moves to the field or the question that replaces this row, not back to the trigger. */}
          <DropdownMenu.Content className={styles.menu} align="end" sideOffset={4} collisionPadding={12} onCloseAutoFocus={(event) => event.preventDefault()}>
            <DropdownMenu.Item className={styles.menuItem} onSelect={() => { setTitle(thread.title); setMode("rename"); }}>Rename</DropdownMenu.Item>
            <DropdownMenu.Item className={styles.menuItem} data-danger onSelect={() => setMode("delete")}>Delete</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

/** Every saved chat, newest first, with rename and delete, and delete all at the end. */
export function ChatList({ ask, onPick }: { ask: AskThread; /** After a chat is opened or started, to close whatever holds this list. */ onPick?: () => void }) {
  const { threads, threadsError, thread, opening, loadThreads, startNew, removeAll } = ask;
  const [clearing, setClearing] = useState<"no" | "ask" | "busy">("no");
  const active = opening ?? thread?.id ?? null;
  return (
    <div className={styles.list}>
      <Button variant="soft" className={styles.start} onClick={() => { startNew(); onPick?.(); }}><SquarePen aria-hidden="true" />New chat</Button>
      <nav className={styles.groups} aria-label="Your chats">
        {threads === null && !threadsError ? <div className={styles.loading} aria-hidden="true"><span className="at-skeleton" /><span className="at-skeleton" /><span className="at-skeleton" /></div> : null}
        {threadsError ? <p className={styles.quiet}>{threadsError} <button type="button" className="at-link" onClick={() => void loadThreads()}>Try again</button></p> : null}
        {threads?.length === 0 ? <p className={styles.quiet}>Your chats will appear here.</p> : null}
        {threads ? groupChats(threads).map(([label, items]) => (
          <section key={label} aria-label={label}>
            <h3 className={styles.group}>{label}</h3>
            {items.map((item) => <ChatRow key={item.id} thread={item} active={item.id === active} ask={ask} onPick={onPick} />)}
          </section>
        )) : null}
      </nav>
      <div className={styles.foot}>
        {threads?.length ? clearing === "no" ? (
          <Button size="sm" variant="text" onClick={() => setClearing("ask")}>Delete all chats</Button>
        ) : (
          <div className={styles.confirm} role="group" aria-label="Delete all chats?">
            <span className={styles.confirmText}>Delete them all?</span>
            <Button size="sm" variant="text" autoFocus onClick={() => setClearing("no")}>Keep</Button>
            <Button size="sm" variant="danger" disabled={clearing === "busy"} onClick={async () => { setClearing("busy"); await removeAll(); setClearing("no"); }}>Delete all</Button>
          </div>
        ) : null}
        <p className="at-caption">Chats are saved to your account until you delete them. Questions, and the ScentIQ data needed to answer them, are processed by Microsoft Azure AI in the United States.</p>
      </div>
    </div>
  );
}
