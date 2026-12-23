"use client";

import { motion, useMotionValue, useSpring, useTransform } from "motion/react";
import type { PointerEvent, ReactNode } from "react";

import { effectsReduced } from "@/components/atelier/mist";
import { motionTokens } from "@/lib/motion";

/** Leans towards the pointer, like a card held in the hand. A mouse only; touch and reduced effects stay flat. */
export function Tilt({ degrees = 6, className, children }: { degrees?: number; className?: string; children: ReactNode }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotateX = useSpring(useTransform(y, (value) => -value * degrees), motionTokens.springSoft);
  const rotateY = useSpring(useTransform(x, (value) => value * degrees), motionTokens.springSoft);
  function lean(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || effectsReduced()) return;
    const box = event.currentTarget.getBoundingClientRect();
    x.set(((event.clientX - box.left) / box.width) * 2 - 1);
    y.set(((event.clientY - box.top) / box.height) * 2 - 1);
  }
  return (
    <motion.div className={className} style={{ rotateX, rotateY, transformPerspective: 900 }} onPointerMove={lean} onPointerLeave={() => { x.set(0); y.set(0); }}>
      {children}
    </motion.div>
  );
}
