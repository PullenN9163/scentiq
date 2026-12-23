"use client";

import { Layers, SprayCan, Star } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { FragranceCard, type QuickAction } from "@/components/atelier/fragrance-card";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { StandingBottle } from "@/components/atelier/standing-bottle";
import { ACCORD_LABELS, accordFor, accordVars } from "@/lib/accord";
import { cn } from "@/lib/utils";
import type { CollectionItem } from "@/types/api";

import { amountLeft, fractionLeft, isRetired, statusLine, wornLine, type ItemGroup } from "./collection-filters";
import styles from "./shelf-views.module.css";

export type ItemActions = { wear: (item: CollectionItem) => void; rate: (item: CollectionItem) => void; own: (item: CollectionItem) => void; pending: boolean };
type ViewProps = { items: CollectionItem[]; label: string; actions: ItemActions; now: number };

const DEFAULT_ML = { bottle: 100, decant: 30, sample: 12 } as const;

/** How big it stands beside a 100 ml bottle. Volume grows with the cube of height; the range is kept readable. */
export function standSize(item: Pick<CollectionItem, "bottle_size_ml" | "ownership_type">): number {
  const ml = item.bottle_size_ml ?? DEFAULT_ML[item.ownership_type];
  return Math.min(1.12, Math.max(0.62, Math.cbrt(ml / 100)));
}

function quickActions(item: CollectionItem, { wear, rate, own, pending }: ItemActions, icons: boolean): QuickAction[] {
  // Beside a labeled button there is room for icons only; on the shelf everything is an icon.
  const layer: QuickAction = { label: "Layer it", href: `/layering?a=${item.fragrance.id}`, icon: <Layers aria-hidden="true" /> };
  if (item.status === "wishlist") return [{ label: "I own this", onSelect: () => own(item), disabled: pending }, layer];
  const rating: QuickAction = { label: "Rate it", onSelect: () => rate(item), icon: <Star aria-hidden="true" /> };
  if (isRetired(item)) return [rating];
  return [{ label: "Wear it", onSelect: () => wear(item), icon: icons ? <SprayCan aria-hidden="true" /> : undefined }, layer, rating];
}

function statusOf(item: CollectionItem) {
  return item.status === "wishlist" ? "Wishlist" : statusLine(item);
}

/** How much is left, as a line and in words. Nothing when it was never recorded. */
function Level({ item }: { item: CollectionItem }) {
  const left = fractionLeft(item);
  const words = amountLeft(item);
  if (item.status !== "owned" || !words) return null;
  return (
    <span className={styles.level}>
      {left === null ? null : <span className={styles.meter} data-low={left <= 0.1} style={{ "--level": left } as CSSProperties} aria-hidden="true"><i /></span>}
      <span className="at-caption">{words}</span>
    </span>
  );
}

/** A stone shelf that things stand on, and that runs the width of the page however many rows it takes. */
export function Ledge({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <ul className={cn(styles.ledge, className)} aria-label={label}>{children}</ul>;
}

export function LedgeSpot({ index, style, children }: { index: number; style?: CSSProperties; children: ReactNode }) {
  return <li className={styles.spot} style={{ ...style, "--i": Math.min(index, 14) } as CSSProperties}>{children}</li>;
}

function ShelfSpot({ item, index, actions, children }: { item: CollectionItem; index: number; actions: ItemActions; children?: ReactNode }) {
  const accord = accordFor(item.fragrance);
  const fragrance = plateFragrance(item.fragrance);
  const left = isRetired(item) ? 0 : item.status === "wishlist" ? null : fractionLeft(item);
  return (
    <LedgeSpot index={index} style={accordVars(accord)}>
      {children}
      <FragranceCard
        className={styles.standing}
        fragrance={fragrance}
        accord={accord}
        href={`/collection/${item.fragrance.id}`}
        status={statusOf(item)}
        actions={quickActions(item, actions, true)}
        stand={<div className={styles.stand}><StandingBottle className={styles.bottle} fragrance={fragrance} accord={accord} left={left} size={standSize(item)} /></div>}
      />
    </LedgeSpot>
  );
}

/** Bottles standing on lit stone, true to size and as full as they were last recorded. */
export function ShelfRows({ items, label, actions }: ViewProps) {
  return <Ledge label={label}>{items.map((item, index) => <ShelfSpot key={item.id} item={item} index={index} actions={actions} />)}</Ledge>;
}

/** Groups share the shelf, with a sign where each one starts. */
export function GroupedShelf({ groups, actions }: { groups: ItemGroup[]; actions: ItemActions }) {
  return (
    <div className={cn(styles.ledge, styles.signed)}>
      {groups.map((group, before) => {
        const offset = groups.slice(0, before).reduce((sum, each) => sum + each.items.length, 0);
        return (
          <section key={group.key} className={styles.shared} aria-labelledby={`group-${group.key}`}>
            <ul className={styles.shared} aria-labelledby={`group-${group.key}`}>
              {group.items.map((item, index) => (
                <ShelfSpot key={item.id} item={item} index={offset + index} actions={actions}>
                  {index === 0 ? <h2 id={`group-${group.key}`} className={styles.sign}>{group.label} <span>{group.items.length}</span></h2> : null}
                </ShelfSpot>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function GridView({ items, label, actions }: ViewProps) {
  return (
    <ul className={styles.grid} aria-label={label}>
      {items.map((item) => (
        <li key={item.id}>
          <FragranceCard
            fragrance={plateFragrance(item.fragrance)}
            accord={accordFor(item.fragrance)}
            href={`/collection/${item.fragrance.id}`}
            layoutId={`plate-${item.fragrance.id}`}
            status={statusOf(item)}
            actions={quickActions(item, actions, false)}
            footer={<Level item={item} />}
          />
        </li>
      ))}
    </ul>
  );
}

export function ListView({ items, label, actions, now }: ViewProps) {
  return (
    <ul className={styles.list} aria-label={label}>
      {items.map((item) => {
        const { fragrance } = item;
        const accord = accordFor(fragrance);
        const wears = item.wear_count ?? 0;
        const status = statusOf(item);
        return (
          <li key={item.id} className={styles.row} data-testid="shelf-row">
            <Plate fragrance={plateFragrance(fragrance)} accord={accord} className={styles.rowPlate} decorative compact sizes="56px" />
            <div className={styles.rowName}>
              <Link href={`/collection/${fragrance.id}`} className={styles.rowLink}><span className="at-card-title">{fragrance.name}</span></Link>
              <span className="at-caption">{fragrance.brand.name}{status ? ` · ${status}` : ""}</span>
            </div>
            <span className={cn("at-caption", styles.rowAccord)}>{accord === "neutral" ? "" : <><i style={{ background: `var(--chart-${accord})` }} aria-hidden="true" />{ACCORD_LABELS[accord]}</>}</span>
            <div className={styles.rowLevel}><Level item={item} /></div>
            <span className={cn("at-caption", styles.rowWorn)}>{item.status === "wishlist" ? "" : <>{wornLine(item, now)}{wears > 0 ? <><br />{wears} {wears === 1 ? "wear" : "wears"}</> : null}</>}</span>
            <div className={styles.rowActions}>
              {item.status === "wishlist" ? <button type="button" disabled={actions.pending} onClick={() => actions.own(item)}>I own this</button> : (
                <button type="button" className={styles.rowRating} aria-label={item.user_rating ? `Your rating of ${fragrance.name}: ${item.user_rating} of 5. Change it` : `Rate ${fragrance.name}`} onClick={() => actions.rate(item)}><Star aria-hidden="true" data-on={item.user_rating !== null} />{item.user_rating ?? "Rate"}</button>
              )}
              {item.status === "owned" ? <button type="button" aria-label={`Wear ${fragrance.name}`} onClick={() => actions.wear(item)}>Wear</button> : null}
              {isRetired(item) ? null : <Link href={`/layering?a=${fragrance.id}`} className={styles.rowLayer} aria-label={`Layer ${fragrance.name}`}>Layer</Link>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
