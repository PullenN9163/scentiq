"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import styles from "./rail.module.css";

/**
 * A shelf that runs off the page: swipe, scroll or use the arrows. Children are `<li>`s. The title
 * is a level two heading, so a page of rails reads as a page of sections.
 */
export function Rail({ title, note, action, children, className, itemWidth }: { title: ReactNode; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; /** Card width at 700px and up. Defaults to 196px. */ itemWidth?: number }) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });
  const measure = useCallback(() => {
    const box = list.current;
    if (!box) return;
    const start = box.scrollLeft <= 4;
    const end = box.scrollLeft + box.clientWidth >= box.scrollWidth - 4;
    setEnds((before) => (before.start === start && before.end === end ? before : { start, end }));
  }, []);
  useEffect(() => {
    measure();
    if (!list.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [measure, children]);
  const page = (direction: 1 | -1) => list.current?.scrollBy({ left: direction * list.current.clientWidth * 0.82, behavior: document.documentElement.dataset.effects === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  return (
    <section className={cn(styles.rail, className)} aria-labelledby={id} style={itemWidth ? { ["--rail-item" as string]: `${itemWidth}px` } : undefined}>
      <div className={styles.head}>
        <div className={styles.words}>
          <h2 id={id} className={styles.title}>{title}</h2>
          {note ? <p className={styles.note}>{note}</p> : null}
        </div>
        {action ? <div className={styles.action}>{action}</div> : null}
        {ends.start && ends.end ? null : (
          <div className={styles.arrows}>
            <button type="button" aria-label="Scroll back" disabled={ends.start} onClick={() => page(-1)}><ChevronLeft aria-hidden="true" /></button>
            <button type="button" aria-label="Scroll on" disabled={ends.end} onClick={() => page(1)}><ChevronRight aria-hidden="true" /></button>
          </div>
        )}
      </div>
      <ul ref={list} className={styles.list} aria-labelledby={id} onScroll={measure}>{children}</ul>
    </section>
  );
}
