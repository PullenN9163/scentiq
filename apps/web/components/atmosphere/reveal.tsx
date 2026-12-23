"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

import { motionTokens } from "@/lib/motion";

/** Content arriving: a short rise and fade, each `index` a beat after the last. */
export function Reveal({ index = 0, className, children }: { index?: number; className?: string; children: ReactNode }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...motionTokens.settle, duration: 0.5, delay: Math.min(index, 8) * 0.06 }}>
      {children}
    </motion.div>
  );
}
