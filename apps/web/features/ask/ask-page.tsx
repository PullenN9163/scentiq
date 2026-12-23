"use client";

import { PanelLeft, SquarePen } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Sheet } from "@/components/atelier/sheet";
import { Scene } from "@/components/atmosphere/scene";
import { accordFor, type AccordKey } from "@/lib/accord";
import { CATALOG_ATTRIBUTION } from "@/lib/attribution";

import { firstFragrance } from "./ask-results";
import { Conversation } from "./ask-thread";
import { useAskConversation } from "./ask-provider";
import { ChatList } from "./chat-list";
import { useAskThread, type AskTurn } from "./use-ask-thread";
import styles from "./ask.module.css";

/** The room takes the color of the last fragrance Scentinel showed. */
function roomAccord(turns: readonly AskTurn[]): AccordKey {
  for (const turn of [...turns].reverse()) {
    for (const card of turn.cards) {
      const scent = firstFragrance(card);
      const accord = scent ? accordFor(scent) : "neutral";
      if (accord !== "neutral") return accord;
    }
  }
  return "amber";
}

/** Scentinel at full size: saved chats beside the conversation, which the side panel shares. */
export function AskPage({ chatId = null }: { chatId?: string | null }) {
  const shared = useAskConversation();
  const local = useAskThread();
  const ask = shared ?? local;
  const [listOpen, setListOpen] = useState(false);
  const { open, thread, opening, turns } = ask;

  const requested = useRef(chatId);
  useEffect(() => { if (requested.current) void open(requested.current); requested.current = null; }, [open]);
  // Keep the address on the open chat, so a reload comes back to it.
  const id = opening ?? thread?.id ?? null;
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.pathname !== "/agent" || url.searchParams.get("chat") === id) return;
    if (id) url.searchParams.set("chat", id);
    else url.searchParams.delete("chat");
    window.history.replaceState(null, "", url);
  }, [id]);

  const empty = turns.length === 0 && !opening;
  return (
    <div className={styles.page}>
      <Scene accord={roomAccord(turns)} quiet={!empty} />
      <aside className={styles.sidebar} aria-label="Chats"><ChatList ask={ask} /></aside>
      <div className={styles.stage}>
        <div className={styles.stageBar}>
          <button type="button" className={styles.barButton} onClick={() => setListOpen(true)}><PanelLeft aria-hidden="true" />Chats</button>
          {!empty ? <h1 className={styles.stageTitle}>{thread?.title ?? "New chat"}</h1> : null}
          {!empty ? <button type="button" className={styles.barButton} onClick={ask.startNew}><SquarePen aria-hidden="true" />New</button> : null}
        </div>
        <div className={styles.scroller}>
          <Conversation ask={ask} layout="page" autoFocus note={<>Scentinel can make mistakes. {empty ? CATALOG_ATTRIBUTION : null}</>} />
        </div>
      </div>
      <Sheet open={listOpen} onOpenChange={setListOpen} title="Chats"><ChatList ask={ask} onPick={() => setListOpen(false)} /></Sheet>
    </div>
  );
}
