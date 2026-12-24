"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore, type ReactNode } from "react";

import { AskProvider, useAsk } from "@/features/ask/ask-provider";
import { SegmentedControl } from "@/components/atelier/segmented-control";
import { GlintField } from "@/components/atmosphere/glint-field";
import { cn } from "@/lib/utils";

import { FragranceListProvider } from "@/features/fragrance/fragrance-list-context";
import { CATALOG_ATTRIBUTION } from "@/lib/attribution";

import { AccountMenu } from "./account-menu";
import { ATELIER_DESTINATIONS, activeDestination, isChatPath, isStudioPath } from "./navigation";
import styles from "./atelier-shell.module.css";

export { CATALOG_ATTRIBUTION };


const noSubscription = () => () => {};

/** "⌘K" on Apple devices, "Ctrl K" elsewhere and during server rendering. */
function useShortcutLabel() {
  return useSyncExternalStore(
    noSubscription,
    () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K"),
    () => "Ctrl K",
  );
}

/**
 * The Atelier navigation: a top bar from 700px (wordmark, the five
 * destinations, Ask, account) and, on phones, a header plus a floating dock
 * with Blend raised in the center.
 */
export function AtelierShell({ children, sheet }: { children: ReactNode; sheet?: ReactNode }) {
  return (
    <FragranceListProvider>
      <AskProvider>
        <ShellFrame sheet={sheet}>{children}</ShellFrame>
      </AskProvider>
    </FragranceListProvider>
  );
}

function ShellFrame({ children, sheet }: { children: ReactNode; sheet?: ReactNode }) {
  const ask = useAsk();
  const openAsk = () => ask(null);
  const pathname = usePathname() ?? "/";
  const active = activeDestination(pathname);
  const shortcut = useShortcutLabel();
  const chat = isChatPath(pathname);
  if (isStudioPath(pathname)) {
    // The studio is a dark room of its own: no top bar, no dock, no scrolling page.
    return (
      <div className={styles.shell} data-studio="true">
        <main className={styles.studioMain} id="main-content" tabIndex={-1}>{children}</main>
        {sheet}
      </div>
    );
  }
  return (
    <>
    <GlintField />
    <div className={styles.shell} data-chat={chat || undefined}>
      <a className={styles.skip} href="#main-content">Skip to content</a>
      <header className={styles.topBar}>
        <Link href="/dashboard" className={styles.wordmark}><span className="brand__mark" aria-hidden="true" />ScentIQ</Link>
        <SegmentedControl
          label="Primary navigation"
          className={styles.destinations}
          value={active}
          segments={ATELIER_DESTINATIONS.map((destination) => ({ value: destination.value, label: destination.label, href: destination.href }))}
        />
        <div className={styles.topActions}>
          <button type="button" className={styles.askField} onClick={openAsk}>
            <i className={styles.askDot} aria-hidden="true" />
            <span className={styles.askLong}>Ask Scentinel</span>
            <span className={styles.askShort}>Ask Scentinel</span>
            <kbd className={styles.kbd} aria-hidden="true">{shortcut}</kbd>
          </button>
          <AccountMenu />
        </div>
      </header>
      <header className={styles.phoneHeader}>
        <Link href="/dashboard" className={styles.wordmark}><span className="brand__mark" aria-hidden="true" />ScentIQ</Link>
        <div className={styles.topActions}>
          <button type="button" className={styles.askButton} onClick={openAsk}>
            <i className={styles.askDot} aria-hidden="true" />
            Ask Scentinel
          </button>
          <AccountMenu />
        </div>
      </header>
      <main className={styles.main} id="main-content" tabIndex={-1}>
        {children}
        {chat ? null : <footer className={cn("at-caption", styles.footer)}>{CATALOG_ATTRIBUTION}</footer>}
      </main>
      <nav className={styles.dock} aria-label="Dock navigation">
        {ATELIER_DESTINATIONS.map((destination) => (
          <Link
            key={destination.value}
            href={destination.href}
            className={cn(styles.dockItem, destination.value === "blend" && styles.dockBlend)}
            aria-current={active === destination.value ? "page" : undefined}
          >
            <span>{destination.label}</span>
          </Link>
        ))}
      </nav>
      {sheet}
    </div>
    </>
  );
}
