import type { ComponentProps, CSSProperties, ReactNode } from "react";

import { cn } from "@/lib/utils";

import styles from "./ledge.module.css";
import { StandingBottle } from "./standing-bottle";

/**
 * A stone shelf that things stand on, running the width of the page however many rows it takes.
 * `signed` leaves room above the bottles for `LedgeSign`s; `days` keeps everything in one row,
 * which scrolls sideways on narrow pages.
 */
export function Ledge({ label, as: Tag = "ul", signed = false, days = false, className, children }: { label?: string; as?: "ul" | "ol" | "div"; signed?: boolean; /** One row of this many places. */ days?: number | false; className?: string; children: ReactNode }) {
  return <Tag className={cn(styles.ledge, signed && styles.signed, days !== false && styles.days, className)} style={days ? ({ "--count": days } as CSSProperties) : undefined} aria-label={label}>{children}</Tag>;
}

/** One place on the shelf. It must not make a stacking context, or its stone would cover its neighbors. */
export function LedgeSpot({ index, as: Tag = "li", className, style, children }: { index: number; as?: "li" | "div"; className?: string; style?: CSSProperties; children: ReactNode }) {
  return <Tag className={cn(styles.spot, className)} style={{ ...style, "--i": Math.min(index, 14) } as CSSProperties}>{children}</Tag>;
}

export function LedgeStand({ className, children }: { className?: string; children?: ReactNode }) {
  return <span className={cn(styles.stand, className)}>{children}</span>;
}

export function LedgeBottle(props: Omit<ComponentProps<typeof StandingBottle>, "className">) {
  return <LedgeStand><StandingBottle {...props} className={styles.bottle} /></LedgeStand>;
}

/** Words above a bottle, with a line down to the stone where something new begins. */
export function LedgeSign({ as: Tag = "span", id, className, children }: { as?: "h2" | "h3" | "span"; id?: string; className?: string; children: ReactNode }) {
  return <Tag id={id} className={cn(styles.sign, className)}>{children}</Tag>;
}
