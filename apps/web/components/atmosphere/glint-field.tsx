"use client";

import { useEffect } from "react";

import { effectsReduced } from "@/components/atelier/mist";

import "./atmosphere.module.css";

/** How far from an edge the pointer starts to light it. */
const REACH = 140;

/** One pointer listener that lights the edge of every nearby `data-glint` element. */
export function GlintField() {
  useEffect(() => {
    if (effectsReduced() || !window.matchMedia?.("(hover: hover)").matches) return;
    let handle = 0;
    let x = 0;
    let y = 0;
    const paint = () => {
      handle = 0;
      for (const element of document.querySelectorAll<HTMLElement>("[data-glint]")) {
        const box = element.getBoundingClientRect();
        const lit = x > box.left - REACH && x < box.right + REACH && y > box.top - REACH && y < box.bottom + REACH;
        element.dataset.lit = String(lit);
        if (!lit) continue;
        element.style.setProperty("--gx", `${x - box.left}px`);
        element.style.setProperty("--gy", `${y - box.top}px`);
      }
    };
    const move = (event: PointerEvent) => {
      x = event.clientX;
      y = event.clientY;
      if (!handle) handle = requestAnimationFrame(paint);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      if (handle) cancelAnimationFrame(handle);
    };
  }, []);
  return null;
}
