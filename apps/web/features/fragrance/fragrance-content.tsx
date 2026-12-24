"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { AccordStrip } from "@/components/atelier/accord-strip";
import { FragranceCard } from "@/components/atelier/fragrance-card";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { Rail } from "@/components/atelier/rail";
import { PageScene } from "@/components/atmosphere/page-scene";
import { Alcove, AlcoveSkeleton } from "@/features/bottle/alcove";
import { amountLeft, fractionLeft } from "@/features/collection-atelier/collection-filters";
import { CustomImageUpload } from "@/features/collection/custom-image-upload";
import { suitsFor } from "@/features/discover-atelier/suits-memory";
import { accordFor, accordVars } from "@/lib/accord";
import { CATALOG_ATTRIBUTION } from "@/lib/attribution";
import { cn } from "@/lib/utils";
import type { CollectionItem, FragrancePageData, WearLogEntry } from "@/types/api";

import { AskAboutThis, AskQuestions } from "./ask-about";
import { FragranceActions, ownershipOf } from "./fragrance-actions";
import { PerformanceScales, SeasonChart } from "./fragrance-charts";
import { personalLine, weeklyWears } from "./fragrance-copy";
import { dayShare, performanceScales, seasonBars } from "./fragrance-facts";
import { NotePyramid } from "./note-pyramid";
import { hasPrices, WhereToBuy } from "./where-to-buy";
import styles from "./fragrance.module.css";

/**
 * One fragrance, owned or from the catalog. Shared by the sheet and the full
 * page; sections with no data are left out.
 */
export function FragranceContent({
  data,
  variant,
  layersWell,
  back,
}: {
  data: FragrancePageData;
  variant: "sheet" | "page";
  /** "Layers well with", streamed in its own Suspense boundary. */
  layersWell?: ReactNode;
  back?: { href: string; label: string };
}) {
  const { fragrance, collection_item: item, recent_wears: wears } = data;
  const page = variant === "page";
  const accord = accordFor(fragrance);
  const line = personalLine(fragrance, item, wears);
  const ownership = ownershipOf(item);
  const owned = ownership === "owned" || ownership === "retired";
  const scales = performanceScales(fragrance.community);
  const seasons = seasonBars(fragrance.seasons);
  const about = { id: fragrance.id, name: fragrance.name, brand: fragrance.brand.name };
  const rating = fragrance.rating_average != null ? `${fragrance.rating_average.toFixed(1)} of 5${fragrance.rating_count ? ` from ${fragrance.rating_count.toLocaleString("en-GB")} ratings` : ""}` : null;
  const facts = [fragrance.concentration, fragrance.release_year ? String(fragrance.release_year) : null, rating].filter(Boolean).filter((fact) => !line?.includes(fact as string));
  const Name = page ? "h1" : "h2";
  const Heading = page ? "h2" : "h3";
  const headed = (id: string) => ({ id: `${fragrance.id}-${id}`, className: styles.heading });

  const content = (
    <article className={cn(styles.content, page ? styles.page : styles.sheet)} style={accordVars(accord)} data-testid="fragrance-content">
      {back ? <Link href={back.href} className={styles.back}>‹ {back.label}</Link> : null}
      <header className={styles.hero}>
        {page ? (
          <Alcove fragrance={plateFragrance(fragrance)} accord={accord} className={styles.heroPlate} layoutId={`plate-${fragrance.id}`}>
            {fragrance.is_custom ? <CustomImageUpload fragranceId={fragrance.id} hasImage={Boolean(fragrance.image_blob_path)} /> : null}
          </Alcove>
        ) : (
          <Plate fragrance={plateFragrance(fragrance)} accord={accord} className={styles.plate} layoutId={`plate-${fragrance.id}`} priority sizes="460px" />
        )}
        <div className={styles.heroText}>
          <p className="at-overline">{fragrance.brand.name}</p>
          <Name className={styles.name}>{fragrance.name}</Name>
          {line ? <p className={styles.line}>{line}</p> : null}
          {facts.length ? <ul className={styles.facts}>{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul> : null}
          <SuitsLine id={fragrance.id} />
          <FragranceActions fragrance={fragrance} item={item} compact={!page} />
          {page ? null : <AskAboutThis {...about} />}
        </div>
      </header>

      {owned && item ? <Yours item={item} wears={wears} heading={Heading} /> : null}

      {hasPrices(fragrance) ? (
        <section className={styles.section} data-area="prices" aria-labelledby={`${fragrance.id}-prices`}>
          <WhereToBuy key={fragrance.id} fragrance={fragrance} heading={(note) => <Heading {...headed("prices")}>Where to buy {note ? <span className="at-caption">{note}</span> : null}</Heading>} />
        </section>
      ) : null}

      <div className={styles.facets}>
        <div>
          {fragrance.notes.length > 0 ? (
            <section className={styles.section} data-area="notes" aria-labelledby={`${fragrance.id}-notes`}>
              <Heading {...headed("notes")}>Notes</Heading>
              <NotePyramid notes={fragrance.notes} />
            </section>
          ) : null}

          {fragrance.accords.length > 0 ? (
            <section className={styles.section} data-area="character" aria-labelledby={`${fragrance.id}-character`}>
              <Heading {...headed("character")}>Character</Heading>
              <AccordStrip accords={fragrance.accords.map((entry) => ({ label: entry.name, share: entry.weight }))} />
            </section>
          ) : null}
        </div>
        <div>
          {scales.length > 0 ? (
            <section className={styles.section} data-area="wears" aria-labelledby={`${fragrance.id}-performance`}>
              <Heading {...headed("performance")}>How it wears <span className="at-caption">From {Math.max(...scales.map((scale) => scale.votes)).toLocaleString("en-GB")} votes</span></Heading>
              <PerformanceScales scales={scales} />
            </section>
          ) : null}

          {seasons.length > 0 || dayShare(fragrance.community) !== null ? (
            <section className={styles.section} data-area="seasons" aria-labelledby={`${fragrance.id}-seasons`}>
              <Heading {...headed("seasons")}>When people wear it</Heading>
              <SeasonChart bars={seasons} community={fragrance.community} />
            </section>
          ) : null}
        </div>
      </div>

      {layersWell}

      {page ? (
        <section className={cn(styles.section, styles.ask)} aria-labelledby={`${fragrance.id}-ask`}>
          <Heading {...headed("ask")}>Ask Scentinel</Heading>
          <AskQuestions {...about} owned={ownership === "owned"} />
        </section>
      ) : null}

      {page && fragrance.similar.length > 0 ? (
        <Rail title="Smells like" note="The closest matches in the catalog" className={styles.similar}>
          {fragrance.similar.slice(0, 10).map((similar) => (
            <li key={similar.id}><FragranceCard fragrance={plateFragrance(similar)} accord={accordFor(similar)} href={`/collection/${similar.id}`} /></li>
          ))}
        </Rail>
      ) : null}

      <details className={cn(styles.section, styles.about)} open={page && Boolean(fragrance.description)}>
        <summary className={styles.heading}>About this fragrance <ChevronDown aria-hidden="true" /></summary>
        <div className={styles.aboutBody}>
          {fragrance.description ? <p>{fragrance.description}</p> : null}
          {fragrance.perfumers.length > 0 ? <p><b>Perfumers</b> {fragrance.perfumers.map((perfumer) => perfumer.name).join(", ")}</p> : null}
          {fragrance.occasions.length > 0 ? <p><b>Occasions</b> {fragrance.occasions.map((entry) => entry.occasion[0].toUpperCase() + entry.occasion.slice(1)).join(", ")}</p> : null}
          {fragrance.sources.length > 0 ? (
            <p className="at-caption">
              Sources: {fragrance.sources.map((source, index) => (
                <span key={`${source.source}-${source.url ?? index}`}>{index ? ", " : ""}{source.url ? <a href={source.url} rel="noreferrer" target="_blank">{source.source}</a> : source.source}</span>
              ))}
            </p>
          ) : null}
          {/* The page's own footer already says so. */}
          {page || fragrance.is_custom ? null : <p className="at-caption">{CATALOG_ATTRIBUTION}</p>}
        </div>
      </details>
    </article>
  );
  return page ? <PageScene accord={accord} tall><div className="at-page">{content}</div></PageScene> : content;
}

/** The member's own bottle: what is left, their rating, and twelve weeks of wears. */
function Yours({ item, wears, heading: Heading }: { item: CollectionItem; wears: WearLogEntry[]; heading: "h2" | "h3" }) {
  const weeks = weeklyWears(wears);
  const total = weeks.reduce((sum, count) => sum + count, 0);
  const peak = Math.max(1, ...weeks);
  const words = item.status === "owned" ? amountLeft(item) : null;
  const left = fractionLeft(item);
  if (total === 0 && !words && !item.user_rating) return null;
  const id = `${item.id}-yours`;
  return (
    <section className={cn(styles.section, styles.yours)} data-area="yours" aria-labelledby={id}>
      <Heading id={id} className={styles.heading}>{item.status === "owned" ? "Your bottle" : "Your history"}</Heading>
      <dl className={styles.mine}>
        {words ? <div><dt>Left</dt><dd>{words.replace(/ left$/, "")}{left === null ? null : <span className={styles.meter} style={{ "--level": left } as CSSProperties} aria-hidden="true"><i /></span>}</dd></div> : null}
        {item.user_rating ? <div><dt>Your rating</dt><dd>{item.user_rating} of 5</dd></div> : null}
        {total > 0 ? (
          <div className={styles.recent}>
            <dt>Your wears</dt>
            <dd>
              {total} in 12 weeks
              <span className={styles.bars} aria-hidden="true">
                {weeks.map((count, index) => <i key={index} title={`${count} ${count === 1 ? "wear" : "wears"}, ${index === 11 ? "this week" : `${11 - index} ${index === 10 ? "week" : "weeks"} ago`}`} style={{ height: `${Math.max(6, (count / peak) * 100)}%` }} data-on={count > 0} />)}
              </span>
            </dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

export function FragranceSkeleton({ variant = "sheet" }: { variant?: "sheet" | "page" }) {
  const words = (
    <div className={styles.heroText}>
      <span className="at-skeleton" style={{ width: 110, height: 14 }} />
      <span className="at-skeleton" style={{ width: "72%", height: variant === "page" ? 84 : 36, margin: "12px 0 16px" }} />
      <span className="at-skeleton" style={{ width: "50%", height: 16, marginBottom: 20 }} />
      <span className="at-skeleton" style={{ width: 220, height: 44, borderRadius: 999 }} />
    </div>
  );
  const body = (
    <div className={cn(styles.content, variant === "page" ? styles.page : styles.sheet)} aria-busy="true">
      <span className="sr-only" role="status">Loading fragrance</span>
      <div className={styles.hero}>
        {variant === "page" ? <AlcoveSkeleton className={styles.heroPlate} /> : <span className={cn("at-skeleton", styles.plate)} />}
        {words}
      </div>
    </div>
  );
  return variant === "page" ? <PageScene tall><div className="at-page">{body}</div></PageScene> : body;
}

/** Discovery scores as words, when the sheet was opened from Discover. */
function SuitsLine({ id }: { id: string }) {
  const words = suitsFor(id);
  if (words.length === 0) return null;
  return <p className={styles.suits}><span className="at-label">Why it suits you</span> {words.join(" · ")}</p>;
}
