"use client";

import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, Pencil, RotateCcw, Square, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { Button } from "@/components/atelier/button";
import { Chip } from "@/components/atelier/chip";
import { Reveal } from "@/components/atmosphere/reveal";
import { motionTokens } from "@/lib/motion";
import { cn } from "@/lib/utils";

import { AskResult } from "./ask-results";
import { Markdown, plainText } from "./markdown";
import { OrbMark, ScentinelOrb } from "./orb";
import { contextPrefix, MAX_QUESTION, splitContext, type AskContext, type AskStep, type AskThread, type AskTurn } from "./use-ask-thread";
import styles from "./ask.module.css";

export const QUESTION_ID = "ask-question";

/** Shown until the member's own suggestions arrive, or if they cannot be loaded. */
const STARTERS = [
  { label: "What should I wear today?", question: "What should I wear today?" },
  { label: "Plan my week", question: "Plan my week for me" },
  { label: "What am I not wearing?", question: "Which bottles am I not wearing enough?" },
  { label: "Find me a blend", question: "Suggest a blend from my shelf" },
];

/** The nearest ancestor that scrolls: the page's own column, or the sheet around the panel. */
function scrollerOf(element: Element | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

function scrollToEnd(end: HTMLElement | null, behavior: ScrollBehavior = "auto") {
  const scroller = scrollerOf(end);
  scroller?.scrollTo?.({ top: scroller.scrollHeight, behavior });
}

/** Follows an answer as it grows, unless the member has scrolled up to read. */
function useFollow(end: RefObject<HTMLElement | null>, content: unknown, threadId: string | null) {
  const [away, setAway] = useState(false);
  const following = useRef(true);
  useEffect(() => {
    const scroller = scrollerOf(end.current);
    if (!scroller) return;
    let top = scroller.scrollTop;
    const onScroll = () => {
      // Only moving up counts as leaving: the answer growing below is not the member's doing.
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80) following.current = true;
      else if (scroller.scrollTop < top) following.current = false;
      top = scroller.scrollTop;
      setAway(!following.current);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // Pictures and cards settle after the words do.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { if (following.current) scrollToEnd(end.current); });
    if (end.current?.parentElement) observer?.observe(end.current.parentElement);
    return () => { scroller.removeEventListener("scroll", onScroll); observer?.disconnect(); };
  }, [end]);
  // A chat that was just opened starts at its end, wherever the last one was left.
  useEffect(() => { following.current = true; }, [threadId]);
  useEffect(() => { if (following.current) scrollToEnd(end.current); }, [content, threadId, end]);
  /** Goes to the end, and follows from there. */
  function toEnd(behavior?: ScrollBehavior) {
    following.current = true;
    scrollToEnd(end.current, behavior);
  }
  return { away, toEnd };
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button type="button" className={styles.tool} onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined); }}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/** What Scentinel looked at: live while it works, then folded away under the answer. */
function Trail({ steps, live }: { steps: AskStep[]; live: boolean }) {
  const list = (
    <ul className={styles.steps}>
      {steps.map((step, index) => (
        <li key={index} data-state={step.detail || !live ? "done" : "now"}>
          <span>{step.label.replace(/…$/, "")}</span>
          {step.detail && step.detail !== "Done" ? <span className={styles.found}>{step.detail}</span> : null}
        </li>
      ))}
    </ul>
  );
  if (live) return steps.length ? list : <p className={styles.thinking}>Thinking</p>;
  if (!steps.length) return null;
  return (
    <details className={styles.trail}>
      <summary>What I checked<ChevronDown aria-hidden="true" /></summary>
      {list}
    </details>
  );
}

function Question({ turn, busy, onEdit }: { turn: AskTurn; busy: boolean; onEdit: (text: string) => void }) {
  const { about, question } = splitContext(turn.text);
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null) {
    const send = () => { if (!draft.trim() || busy) return; onEdit(about ? `About ${about}: ${draft.trim()}` : draft); setDraft(null); };
    return (
      <form className={styles.editing} onSubmit={(event) => { event.preventDefault(); send(); }}>
        <label htmlFor={`edit-${turn.id}`} className="sr-only">Edit your question</label>
        <textarea
          id={`edit-${turn.id}`}
          autoFocus
          rows={2}
          maxLength={MAX_QUESTION - (about ? about.length + 8 : 0)}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") { event.stopPropagation(); setDraft(null); }
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
          }}
        />
        <div className={styles.editActions}>
          <span className="at-caption">Later messages are replaced.</span>
          <Button size="sm" variant="text" onClick={() => setDraft(null)}>Cancel</Button>
          <Button size="sm" type="submit" disabled={!draft.trim() || busy}>Send</Button>
        </div>
      </form>
    );
  }
  return (
    <>
      {about ? <span className={cn("at-caption", styles.about)}>About {about}</span> : null}
      <p className={styles.userText}>{question}</p>
      <div className={styles.tools}>
        <button type="button" className={styles.tool} disabled={busy} onClick={() => setDraft(question)}><Pencil aria-hidden="true" /><span>Edit</span></button>
        <CopyButton text={question} />
      </div>
    </>
  );
}

function Answer({ turn, last, busy, onRetry, onAsk }: { turn: AskTurn; last: boolean; busy: boolean; onRetry: () => void; onAsk: (question: string) => void }) {
  const live = turn.status === "pending";
  return (
    <>
      <OrbMark thinking={live} />
      <div className={styles.answerBody}>
        <Trail steps={turn.steps} live={live && !turn.text} />
        {turn.text ? <div className={cn("at-body-lg", styles.answer)} data-live={live}><Markdown text={turn.text} /></div> : null}
        {turn.cards.map((card, index) => <Reveal key={index} index={index}><AskResult card={card} /></Reveal>)}
        {turn.error ? <p className={styles.error} role="alert">{turn.error}</p> : null}
        {turn.status === "stopped" && !turn.error ? <p className="at-caption">This answer was stopped.</p> : null}
        {turn.status === "fallback" ? <p className="at-caption">{turn.fallback ?? "The AI was unavailable, so this came straight from ScentIQ's own engine."}</p> : null}
        {turn.status === "complete" && !turn.grounded ? <p className="at-caption">General knowledge, not from your shelf or the catalog.</p> : null}
        {!live ? (
          <div className={styles.tools}>
            {turn.text ? <CopyButton text={plainText(turn.text)} /> : null}
            {last ? <button type="button" className={styles.tool} disabled={busy} onClick={onRetry}><RotateCcw aria-hidden="true" /><span>Try again</span></button> : null}
          </div>
        ) : null}
        {last && !live && turn.suggestions.length > 0 ? (
          <div className={styles.followUps} role="group" aria-label="Follow-up questions">
            {turn.suggestions.map((suggestion) => <Chip key={suggestion} variant="choice" pressed={false} disabled={busy} onClick={() => onAsk(suggestion)}>{suggestion}</Chip>)}
          </div>
        ) : null}
      </div>
    </>
  );
}

/**
 * The conversation itself, on the page and in the panel. Before the first question the composer
 * sits in the middle under the orb; after it, answers fill the space and the composer moves down.
 */
export function Conversation({ ask, context, onClearContext, autoFocus = false, layout = "panel", note }: {
  ask: AskThread;
  context?: AskContext | null;
  onClearContext?: () => void;
  autoFocus?: boolean;
  layout?: "panel" | "page";
  note?: ReactNode;
}) {
  const { turns, streaming, opening, announcement, starters, prepare, send, stop, retry, edit, thread } = ask;
  const [draft, setDraft] = useState("");
  const composer = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const empty = turns.length === 0 && !opening;
  const { away, toEnd } = useFollow(end, turns, thread?.id ?? null);
  useEffect(() => { prepare(); }, [prepare]);
  useEffect(() => { if (autoFocus) composer.current?.focus(); }, [autoFocus]);

  function submit(question: string) {
    if (!question.trim() || streaming || opening) return;
    const prefix = context ? contextPrefix(context) : "";
    setDraft("");
    onClearContext?.();
    toEnd();
    void send(`${prefix}${question.trim()}`);
    composer.current?.focus();
  }

  const limit = MAX_QUESTION - (context ? contextPrefix(context).length : 0);
  const lastAnswer = turns.findLast((turn) => turn.role === "assistant");
  return (
    <div className={styles.conversation} data-layout={layout} data-empty={empty}>
      {empty ? (
        <div className={styles.hero}>
          <ScentinelOrb className={styles.heroOrb} />
          {layout === "page" ? <h1 className={styles.heading}>What should we decide?</h1> : <h2 className={styles.heading}>What should we decide?</h2>}
        </div>
      ) : (
        <div className={styles.thread} role="region" aria-label="Conversation with Scentinel" aria-busy={streaming || Boolean(opening)}>
          {opening ? <div className={styles.loading}><span className="at-skeleton" /><span className="at-skeleton" /><span className="at-skeleton" /><span className="sr-only">Opening chat</span></div> : null}
          {opening ? null : turns.map((turn) => turn.role === "user" ? (
            <article key={turn.id} className={styles.user} aria-label="Your question"><Question turn={turn} busy={streaming} onEdit={(text) => { toEnd(); void edit(turn, text); }} /></article>
          ) : (
            <article key={turn.id} className={styles.assistant} aria-label="Scentinel's answer"><Answer turn={turn} last={turn === lastAnswer} busy={streaming} onRetry={retry} onAsk={submit} /></article>
          ))}
        </div>
      )}
      <motion.div layout="position" transition={motionTokens.springSoft} className={styles.dockedComposer}>
        {away && !empty ? <button type="button" className={styles.latest} aria-label="Go to the latest message" onClick={() => toEnd("smooth")}><ArrowDown aria-hidden="true" /></button> : null}
        <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); submit(draft); }} data-glint>
          {context ? (
            <span className={styles.context}>
              <Chip>About {context.name}</Chip>
              {onClearContext ? <button type="button" className={styles.clearContext} aria-label={`Stop asking about ${context.name}`} onClick={onClearContext}><X aria-hidden="true" /></button> : null}
            </span>
          ) : null}
          <div className={styles.field}>
            <label htmlFor={QUESTION_ID} className="sr-only">Ask Scentinel</label>
            <textarea
              ref={composer}
              id={QUESTION_ID}
              rows={1}
              maxLength={limit}
              value={draft}
              placeholder={empty ? "Ask about your shelf or any scent" : "Ask a follow-up"}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(draft); }
              }}
            />
            {streaming ? (
              <button type="button" className={styles.send} aria-label="Stop" onClick={stop}><Square aria-hidden="true" /></button>
            ) : (
              <button type="submit" className={styles.send} aria-label="Send" disabled={!draft.trim() || Boolean(opening)}><ArrowUp aria-hidden="true" /></button>
            )}
          </div>
        </form>
        {draft.length > limit - 200 ? <p className={cn("at-caption", styles.count)}>{limit - draft.length} characters left</p> : null}
      </motion.div>
      {empty ? (
        <div className={styles.starters} role="group" aria-label="Suggested questions">
          {(starters?.length ? starters : starters ? STARTERS : []).map(({ label, question }, index) => (
            <Reveal key={label} index={index}>
              <button type="button" className={styles.starter} data-glint disabled={streaming} onClick={() => submit(question)}>{label}</button>
            </Reveal>
          ))}
        </div>
      ) : null}
      {note ? <p className={cn("at-caption", styles.note)}>{note}</p> : null}
      <div ref={end} />
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
    </div>
  );
}
