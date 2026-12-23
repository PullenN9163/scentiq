"use client";

import Link from "next/link";
import { Search } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { accordFor } from "@/lib/accord";
import type { FragranceSummary } from "@/types/api";
import { detailHref } from "../discover-atelier/discover-copy";
import styles from "./catalog-input.module.css";

export function CatalogInput({ query, matches, label, className, pictures = false, onChange, onEnter, children }: {
  query: string;
  matches: FragranceSummary[];
  label: string;
  className: string;
  /** Show each suggestion's bottle. */
  pictures?: boolean;
  onChange?: (value: string) => void;
  onEnter?: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = matches.slice(0, pictures ? 6 : 5);
  const expanded = open && !!query.trim() && options.length > 0;
  function close() {
    setOpen(false);
    setActive(-1);
  }

  return (
    <div className={className} style={{ position: "relative", minWidth: 0 }}>
      <Search size={18} aria-hidden="true" />
      <input
        name="q" type="text" inputMode="search" role="combobox" autoComplete="off"
        aria-label={label} aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-activedescendant={expanded && options[active] ? `${id}-${active}` : undefined}
        value={query} maxLength={120} placeholder="Search by brand, fragrance or concentration"
        onFocus={() => setOpen(true)}
        onBlur={close}
        onChange={(event) => {
          setActive(-1);
          setOpen(true);
          onChange?.(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            close();
          } else if (event.key === "Enter") {
            if (expanded && options[active]) {
              event.preventDefault();
              document.getElementById(`${id}-${active}`)?.click();
            } else onEnter?.();
            close();
          } else if (options.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setOpen(true);
            const next = event.key === "ArrowDown" ? (active + 1) % options.length
              : active <= 0 ? options.length - 1 : active - 1;
            setActive(next);
            document.getElementById(`${id}-${next}`)?.scrollIntoView?.({ block: "nearest" });
          }
        }}
      />
      {children}
      {expanded && (
        <div className={styles.list} id={id} role="listbox" aria-label="Suggested fragrances">
          {options.map((item, index) => (
            <Link key={item.id} id={`${id}-${index}`} className={pictures ? styles.pictured : undefined} role="option" tabIndex={-1}
              aria-selected={active === index} href={detailHref(item.id, query)} prefetch={false}
              onMouseDown={(event) => event.preventDefault()} onClick={close}>
              {pictures ? <Plate fragrance={plateFragrance(item)} accord={accordFor(item)} className={styles.picture} decorative compact sizes="48px" /> : null}
              <strong>{item.name}</strong>
              <span>{item.brand.name}{item.concentration && ` · ${item.concentration.replaceAll("_", " ")}`}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
