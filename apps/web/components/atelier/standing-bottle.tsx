"use client";

import { useState, type CSSProperties } from "react";

import { useBottleReplicas } from "@/components/bottle-replicas";
import { houseEmpty, houseLabel, houseStand, houseStill } from "@/features/bottle/generated";
import type { AccordKey } from "@/lib/accord";
import { BOTTLE_WIDTHS, bottleUrl } from "@/lib/bottle-replicas";
import { cn } from "@/lib/utils";

import type { PlateFragrance } from "./plate-fragrance";
import styles from "./standing-bottle.module.css";

/** A matched picture says nothing about its bottle's size, so it gets the height of a common one. */
const MATCHED = { tall: 146, foot: 97.6 };

/**
 * A bottle on its own, cut out and standing on whatever is under it. Heights are true to one
 * another: set `--mm` to the size of a millimetre. ScentIQ's own bottles also show how much is
 * left; matched ones are pictured full. A photo the member took stands as a print.
 */
export function StandingBottle({ fragrance, accord, left = null, size = 1, className }: { fragrance: PlateFragrance; accord: AccordKey; /** 0 to 1, or null when it is not known. */ left?: number | null; /** 1 is a 100 ml bottle. */ size?: number; className?: string }) {
  const replicas = useBottleReplicas();
  const [failed, setFailed] = useState<string | null>(null);
  const { name, brand, imageUrl, bottleCode } = fragrance;
  const own = imageUrl?.startsWith("/api/fragrances/") && failed !== imageUrl ? imageUrl : null;
  const code = replicas && bottleCode && failed !== bottleCode ? bottleCode : null;
  const place = (tall: number, foot: number) => ({ "--tall": tall * size, "--foot": foot / 100 }) as CSSProperties;

  if (own) {
    return (
      <span className={cn(styles.bottle, className)} style={place(112, 100)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.print} src={own} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(own)} />
      </span>
    );
  }
  if (code) {
    return (
      <span className={cn(styles.bottle, className)} style={place(MATCHED.tall, MATCHED.foot)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={bottleUrl(code, "480")} srcSet={BOTTLE_WIDTHS.map((width) => `${bottleUrl(code, `${width}`)} ${width}w`).join(", ")} sizes="180px" alt="" width={480} height={640} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(code)} />
      </span>
    );
  }
  const { tall, foot, surface } = houseStand(brand, left ?? 1);
  const label = houseLabel(brand);
  return (
    <span className={cn(styles.bottle, className)} style={place(tall, foot)}>
      {/* The full bottle, from the surface down, over the same glass standing empty. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {left === null || left >= 1 ? null : <img src={houseEmpty(brand)} alt="" width={480} height={640} loading="lazy" decoding="async" draggable={false} />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {left !== null && left <= 0 ? null : <img src={houseStill(accord, brand)} alt="" width={480} height={640} loading="lazy" decoding="async" draggable={false} style={left === null || left >= 1 ? undefined : { clipPath: `inset(${surface}% 0 0 0)` }} />}
      <span className={styles.label} aria-hidden="true" style={{ left: `${label.left}%`, top: `${label.top}%`, width: `${label.width}%`, height: `${label.height}%` }}>
        <b>{name}</b>
        <small>{brand}</small>
      </span>
    </span>
  );
}
