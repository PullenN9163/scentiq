import type { ReactNode } from "react";

import { PageScene } from "@/components/atmosphere/page-scene";
import { houseEmpty } from "@/features/bottle/generated";
import { cn } from "@/lib/utils";

import styles from "./states.module.css";

/** An empty glass bottle in its alcove: a place kept for something that is not here yet. */
export function EmptyNiche({ className }: { className?: string }) {
  return (
    <span className={cn(styles.niche, className)} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={houseEmpty("ScentIQ")} alt="" width={480} height={640} decoding="async" draggable={false} />
    </span>
  );
}

/** A serif line, one sentence and one action. `art` stands an empty bottle beside them. */
export function AtelierEmpty({
  title,
  children,
  action,
  headingLevel = 2,
  art = false,
  className,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  headingLevel?: 1 | 2 | 3;
  art?: boolean;
  className?: string;
}) {
  const Heading = `h${headingLevel}` as "h1" | "h2" | "h3";
  return (
    <section className={cn(styles.state, art && styles.withArt, className)}>
      <div className={styles.words}>
        <Heading className={cn("at-title", headingLevel === 1 && styles.pageTitle)}>{title}</Heading>
        {children ? <p className={styles.body}>{children}</p> : null}
        {action}
      </div>
      {art ? <EmptyNiche /> : null}
    </section>
  );
}

/** What happened and what to do, in danger with a word, inline where it occurred. */
export function AtelierError({
  title = "Something went wrong",
  message,
  retry,
  className,
}: {
  title?: string;
  message: string;
  retry?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn(styles.state, className)} role="alert">
      <div className={styles.words}>
        <h2 className="at-title">{title}</h2>
        <p className={styles.danger}>{message}</p>
        {retry}
      </div>
    </section>
  );
}

/** A whole page with nothing on it yet. */
export function AtelierEmptyPage(props: Omit<Parameters<typeof AtelierEmpty>[0], "headingLevel" | "art">) {
  return <PageScene tall><div className="at-page"><AtelierEmpty {...props} headingLevel={1} art className={cn(styles.page, props.className)} /></div></PageScene>;
}

/** A whole page that did not load. */
export function AtelierErrorPage({ title = "Something went wrong", message, retry }: { title?: string; message: string; retry?: ReactNode }) {
  return (
    <PageScene tall>
      <div className="at-page">
        <section className={cn(styles.state, styles.withArt, styles.page)} role="alert">
          <div className={styles.words}>
            <h1 className={cn("at-title", styles.pageTitle)}>{title}</h1>
            <p className={styles.body}>{message}</p>
            {retry}
          </div>
          <EmptyNiche />
        </section>
      </div>
    </PageScene>
  );
}

/** Route-level error for pages when the service is unreachable. */
export function AtelierUnavailable({ retry }: { retry?: ReactNode }) {
  return <AtelierErrorPage title="ScentIQ is unavailable" message="ScentIQ could not reach the service. Your data is unchanged; try again in a moment." retry={retry} />;
}
