"use client";

import { History, Maximize2, SquarePen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { Sheet } from "@/components/atelier/sheet";

import { Conversation, QUESTION_ID } from "./ask-thread";
import { ChatList } from "./chat-list";
import { useAskThread, type AskContext, type AskThread } from "./use-ask-thread";
import styles from "./ask.module.css";

type AskApi = {
  open: (context?: AskContext | null) => void;
  ask: AskThread;
};

const AskContextValue = createContext<AskApi | null>(null);

/** Open the Ask panel, optionally about one fragrance. */
export function useAsk(): AskApi["open"] {
  const value = useContext(AskContextValue);
  return value?.open ?? (() => window.dispatchEvent(new Event("scentiq:command")));
}

/** The shared conversation (the /agent page uses the same one as the panel). */
export function useAskConversation(): AskThread | null {
  return useContext(AskContextValue)?.ask ?? null;
}

/**
 * Ask everywhere: a right panel (440px) at 1100px and up, a centered sheet on
 * iPad portrait and a bottom sheet on phones. The conversation lives here, so
 * it survives closing the panel and carries over to the full page. Ctrl/⌘ K
 * and the scentiq:command event open it; on the page itself they go to its composer.
 */
export function AskProvider({ children }: { children: ReactNode }) {
  const ask = useAskThread();
  const onPage = usePathname() === "/agent";
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState(false);
  const [context, setContext] = useState<AskContext | null>(null);

  const show = useCallback((next?: AskContext | null) => {
    if (onPage) { document.getElementById(QUESTION_ID)?.focus(); return; }
    setContext(next ?? null);
    setListing(false);
    setOpen(true);
  }, [onPage]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (onPage || !open) show(null);
        else setOpen(false);
      }
    };
    const onCommand = () => show(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scentiq:command", onCommand);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("scentiq:command", onCommand); };
  }, [show, onPage, open]);

  const api = useMemo(() => ({ open: show, ask }), [show, ask]);
  return (
    <AskContextValue value={api}>
      {children}
      <Sheet
        open={open && !onPage}
        onOpenChange={setOpen}
        title="Scentinel"
        panelWidth={440}
        className={styles.panel}
        toolbar={
          <>
            <button type="button" className={styles.icon} aria-label="Your chats" aria-pressed={listing} onClick={() => setListing((value) => !value)}><History aria-hidden="true" /></button>
            <button type="button" className={styles.icon} aria-label="New chat" onClick={() => { ask.startNew(); setListing(false); }}><SquarePen aria-hidden="true" /></button>
            <Link href="/agent" className={styles.icon} aria-label="Open full page" onClick={() => setOpen(false)}><Maximize2 aria-hidden="true" /></Link>
          </>
        }
      >
        {listing ? <ChatList ask={ask} onPick={() => setListing(false)} /> : <Conversation ask={ask} context={context} onClearContext={() => setContext(null)} autoFocus={open} note="Scentinel can make mistakes." />}
      </Sheet>
    </AskContextValue>
  );
}
