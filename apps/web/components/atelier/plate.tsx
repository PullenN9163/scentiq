"use client";

import Image from "next/image";
import { motion } from "motion/react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { useRemoteImagesEnabled } from "@/components/catalog-image";
import { houseLabel, houseStand, houseStill } from "@/features/bottle/house";
import { accordVars, type AccordKey } from "@/lib/accord";
import { cutoutOf } from "@/lib/cutout";
import { reportFailed } from "@/lib/image-failed";
import { cn } from "@/lib/utils";

import type { PlateFragrance } from "./plate-fragrance";

import styles from "./plate.module.css";

export type { PlateFragrance };

/**
 * The tinted plate a bottle sits on. In order of preference it shows the member's own photo, the
 * bottle cut out of its background, the catalog photo (blended with multiply so its white background
 * takes the accord color), and last an unbranded bottle with the name on its label.
 */
export function Plate({
  fragrance,
  accord,
  className,
  sizes,
  priority = false,
  decorative = false,
  layoutId,
  style,
  compact = false,
  children,
}: {
  fragrance: PlateFragrance;
  accord: AccordKey;
  className?: string;
  sizes?: string;
  priority?: boolean;
  /** True when the name is printed beside the plate, so the photo needs no alt text. */
  decorative?: boolean;
  /** Shared-element id, so the plate can travel between views. */
  layoutId?: string;
  style?: CSSProperties;
  /** Small plates (rows, strips) leave the unbranded bottle's label blank. */
  compact?: boolean;
  children?: ReactNode;
}) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const remoteEnabled = useRemoteImagesEnabled();
  const { imageUrl } = fragrance;
  const privateImage = imageUrl?.startsWith("/api/fragrances/") ?? false;
  const cutout = remoteEnabled && !privateImage ? cutoutOf(fragrance) : null;
  const shows = cutout && !failed.includes(cutout.src) ? "cutout" : imageUrl && (remoteEnabled || privateImage) && !failed.includes(imageUrl) ? "photo" : "house";
  const fail = (url: string) => setFailed((before) => (before.includes(url) ? before : [...before, url]));
  const alt = decorative ? "" : `${fragrance.name} by ${fragrance.brand}`;
  // How far down its frame the bottle's base is, for a plate that has a floor to stand it on.
  const foot = shows === "cutout" && cutout ? cutout.foot : houseStand(fragrance.brand).foot / 100;
  const fits = sizes ?? "(max-width: 700px) 45vw, (max-width: 1100px) 24vw, 240px";
  return (
    <motion.div
      layoutId={layoutId}
      className={cn(styles.plate, className)}
      data-accord={accord}
      data-photo={shows === "photo" ? "true" : "false"}
      data-shows={shows}
      style={{ ...accordVars(accord), "--foot": foot, ...style } as CSSProperties}
    >
      {shows === "cutout" && cutout ? (
        // Already served in the two widths there are, so the image component has nothing to add.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={cutout.src}
          ref={reportFailed(() => fail(cutout.src))}
          className={styles.bottle}
          src={cutout.src}
          srcSet={cutout.srcSet}
          referrerPolicy="no-referrer"
          sizes={fits}
          alt={alt}
          width={375}
          height={500}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
          draggable={false}
          onError={() => fail(cutout.src)}
        />
      ) : shows === "photo" && imageUrl ? (
        <Image
          className={styles.photo}
          src={imageUrl}
          alt={alt}
          width={375}
          height={500}
          sizes={fits}
          priority={priority}
          unoptimized={privateImage}
          onError={() => fail(imageUrl)}
        />
      ) : (
        <HouseBottle fragrance={fragrance} accord={accord} decorative={decorative} compact={compact} />
      )}
      {children}
    </motion.div>
  );
}

function HouseBottle({ fragrance, accord, decorative, compact }: { fragrance: PlateFragrance; accord: AccordKey; decorative: boolean; compact: boolean }) {
  const place = houseLabel(fragrance.brand);
  return (
    <span className={styles.house} data-testid="plate-fallback">
      <span className={styles.frame}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={houseStill(accord, fragrance.brand)} alt="" width={480} height={640} loading="lazy" decoding="async" draggable={false} />
        {compact ? null : (
          <span className={styles.label} aria-hidden="true" style={{ left: `${place.left}%`, top: `${place.top}%`, width: `${place.width}%`, height: `${place.height}%` }}>
            <b>{fragrance.name}</b>
            <small>{fragrance.brand}</small>
          </span>
        )}
      </span>
      {decorative ? null : <span className="sr-only">{`${fragrance.name} by ${fragrance.brand}`}</span>}
    </span>
  );
}
