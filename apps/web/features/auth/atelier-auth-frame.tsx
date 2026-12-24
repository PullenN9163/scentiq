import Link from "next/link";
import type { ReactNode } from "react";

import { GlintField } from "@/components/atmosphere/glint-field";
import { MistCanvas } from "@/components/atmosphere/mist-canvas";

import styles from "./auth.module.css";

const copy = {
  "sign-in": {
    title: "Welcome back.",
    body: "Your shelf held its breath. Sign in to see what to wear today.",
    aside: "Amber, for dinner at eight.",
    mist: "#e8a765",
    photo: "sign-in",
  },
  "sign-up": {
    title: "Start with what you own.",
    body: "Add the bottles you have and let your nose do the rest. More can join any time.",
    aside: "Fig, for the first warm afternoon.",
    mist: "#c5d8a4",
    photo: "sign-up",
  },
  waitlist: {
    title: "Ask for a place.",
    body: "ScentIQ is letting people in a few at a time. Leave your email, and once you are approved we will send a link to create your account.",
    aside: "Fig, for the first warm afternoon.",
    mist: "#c5d8a4",
    photo: "sign-up",
  },
} as const;

/**
 * Split layout for Clerk's sign-in, sign-up and request-access forms (Atelier interface).
 * The photograph is decorative; on phones it becomes a band above the form.
 */
export function AtelierAuthFrame({ mode, children }: { mode: keyof typeof copy; children: ReactNode }) {
  const { title, body, aside, mist, photo } = copy[mode];
  return (
    <main className={styles.frame} data-mode={mode}>
      <GlintField />
      <div className={styles.panel} data-theme="dark">
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative, art-directed background */}
        <img className={styles.photo} src={`/landing/auth-${photo}.webp`} alt="" fetchPriority="high" />
        <MistCanvas color={mist} strength={0.6} source={[0.5, 0.42]} />
        <Link href="/" className={styles.wordmark}><span className="brand__mark" aria-hidden="true" />ScentIQ</Link>
        <p className={styles.aside} aria-hidden="true">{aside}</p>
      </div>
      <div className={styles.column}>
        <div className={styles.form}>
          <h1>{title}</h1>
          <p className={styles.lede}>{body}</p>
          <div className={styles.clerk} data-glint>{children}</div>
        </div>
      </div>
    </main>
  );
}
