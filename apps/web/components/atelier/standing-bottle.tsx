"use client";

import { useState, type CSSProperties } from "react";

import { useRemoteImagesEnabled } from "@/components/catalog-image";
import { houseLabel, houseStand, houseStill } from "@/features/bottle/house";
import type { AccordKey } from "@/lib/accord";
import { cutoutOf } from "@/lib/cutout";
import { reportFailed } from "@/lib/image-failed";
import { cn } from "@/lib/utils";

import type { PlateFragrance } from "./plate-fragrance";
import styles from "./standing-bottle.module.css";

/** A cut-out says nothing about its bottle's height, so the frame gets that of a common one, in mm. */
const CUTOUT_TALL = 146;

/**
 * A bottle on its own, cut out and standing on whatever is under it. Set `--mm` to the size of a
 * millimetre. A photo the member took stands as a print, and a fragrance nobody has a picture of
 * gets an unbranded bottle with its name on the label.
 */
export function StandingBottle({ fragrance, accord, size = 1, className }: { fragrance: PlateFragrance; accord: AccordKey; /** 1 is a 100 ml bottle. */ size?: number; className?: string }) {
  const pictures = useRemoteImagesEnabled();
  const [failed, setFailed] = useState<string | null>(null);
  const { name, brand, imageUrl } = fragrance;
  const own = imageUrl?.startsWith("/api/fragrances/") && failed !== imageUrl ? imageUrl : null;
  const cutout = pictures ? cutoutOf(fragrance) : null;
  const place = (tall: number, foot: number) => ({ "--tall": tall * size, "--foot": foot }) as CSSProperties;

  if (own) {
    return (
      <span className={cn(styles.bottle, className)} style={place(112, 1)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={own} ref={reportFailed(() => setFailed(own))} className={styles.print} src={own} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(own)} />
      </span>
    );
  }
  if (cutout && failed !== cutout.src) {
    return (
      <span className={cn(styles.bottle, className)} style={place(CUTOUT_TALL, cutout.foot)} data-shows="cutout">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={cutout.src} ref={reportFailed(() => setFailed(cutout.src))} src={cutout.src} srcSet={cutout.srcSet} referrerPolicy="no-referrer" sizes="180px" alt="" width={375} height={500} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(cutout.src)} />
      </span>
    );
  }
  const { tall, foot } = houseStand(brand);
  const label = houseLabel(brand);
  return (
    <span className={cn(styles.bottle, className)} style={place(tall, foot / 100)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={houseStill(accord, brand)} alt="" width={480} height={640} loading="lazy" decoding="async" draggable={false} />
      <span className={styles.label} aria-hidden="true" style={{ left: `${label.left}%`, top: `${label.top}%`, width: `${label.width}%`, height: `${label.height}%` }}>
        <b>{name}</b>
        <small>{brand}</small>
      </span>
    </span>
  );
}
