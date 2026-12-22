"use client";

import { AnimatePresence, motion } from "motion/react";

import { cn } from "@/lib/utils";

import { setImage } from "./demo-shelf";
import styles from "./landing.module.css";
import { useCalm } from "./use-calm";

/** A rendered bottle on its set. The new photo opens from the bottle outward. */
export function BottlePhoto({ slug, sizes, className }: { slug: string; sizes: string; className?: string }) {
  const calm = useCalm();
  return (
    <div className={cn(styles.photo, className)} aria-hidden="true" data-bottle={slug}>
      <AnimatePresence initial={false}>
        <motion.img
          key={slug}
          src={setImage(slug, 600)}
          srcSet={`${setImage(slug, 600)} 600w, ${setImage(slug, 1200)} 1200w`}
          sizes={sizes}
          alt=""
          loading="lazy"
          decoding="async"
          initial={calm ? false : { clipPath: "circle(0% at 50% 62%)", scale: 1.06 }}
          animate={{ clipPath: "circle(115% at 50% 62%)", scale: 1 }}
          exit={calm ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0.999, transition: { duration: 0.9 } }}
          transition={{ duration: calm ? 0 : 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      </AnimatePresence>
    </div>
  );
}
