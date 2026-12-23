"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/atelier/button";
import { FragranceRow } from "@/components/atelier/fragrance-row";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { Tilt } from "@/components/atmosphere/tilt";
import type { AgentCard } from "@/features/agent/stream";
import { BlendBottle } from "@/features/blend/blend-bottle";
import { accordFor, accordVars } from "@/lib/accord";
import { occasionLabel } from "@/lib/calendar";
import { wearRecommendation } from "@/lib/server/recommendation-actions";
import type { FragranceSummary } from "@/types/api";

import styles from "./results.module.css";

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue { return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {}; }
function rows(value: unknown): RecordValue[] { return Array.isArray(value) ? value.map(record) : []; }
function string(value: unknown): string { return typeof value === "string" ? value : ""; }
function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }
function number(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) ? value : null; }
function fragrance(value: unknown): FragranceSummary | null {
  const item = record(value);
  return typeof item.id === "string" && typeof item.name === "string" && typeof record(item.brand).name === "string" ? item as unknown as FragranceSummary : null;
}
const count = (value: number, word: string) => `${value} ${word}${value === 1 ? "" : "s"}`;

/** The first fragrance a card shows, which gives the page its color. */
export function firstFragrance(card: AgentCard): FragranceSummary | null {
  const data = record(card.data);
  const first = Array.isArray(card.data) ? record(card.data[0]) : Array.isArray(data.recommendations) ? record(data.recommendations[0]) : data;
  return fragrance(first.fragrance) ?? fragrance(rows(first.items)[0]?.fragrance) ?? fragrance(first);
}

function QuickWear({ recommendationId, item }: { recommendationId: string; item: RecordValue }) {
  const scent = fragrance(item.fragrance);
  const context = record(item.context);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!scent) return null;
  function wear() {
    startTransition(async () => {
      const result = await wearRecommendation(recommendationId, {
        selected_fragrance_id: scent!.id,
        sprays: number(item.recommended_sprays),
        occasion: (string(context.occasion) || null) as never,
        setting: string(context.setting) || null,
        notes: null,
      });
      if (!result.ok) { toast.error(result.error); return; }
      setDone(true);
      toast.success("Wear logged");
    });
  }
  return <Button size="sm" variant={done ? "soft" : "primary"} disabled={pending || done} onClick={wear}>{done ? "Worn" : pending ? "Saving…" : "Wear it"}</Button>;
}

function weekday(item: RecordValue): string {
  const date = string(record(item.context).local_date);
  return date ? new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }) : "";
}

function occasionOf(item: RecordValue): string {
  const context = record(item.context);
  const occasion = string(context.occasion);
  return occasion ? occasionLabel(occasion as Parameters<typeof occasionLabel>[0]) : string(context.daypart) === "night" ? "Tonight" : "";
}

function More({ href, children }: { href: string; children: ReactNode }) {
  return <Link className={styles.more} href={href}>{children}<ArrowUpRight aria-hidden="true" /></Link>;
}

/** One fragrance as the answer: a large plate that leans to the pointer, and why it was chosen. */
function Pick({ scent, caption, facts, reasons, action, after }: { scent: FragranceSummary; caption: string; facts: string[]; reasons: string[]; action?: ReactNode; after?: ReactNode }) {
  const accord = accordFor(scent);
  return (
    <section className={styles.pick} style={accordVars(accord)} data-glint>
      <Tilt className={styles.pickPlate}><Plate fragrance={plateFragrance(scent)} accord={accord} decorative sizes="220px" className={styles.fill} /></Tilt>
      <div className={styles.pickText}>
        <span className="at-caption">{caption}</span>
        <h3 className="at-title"><Link href={`/collection/${scent.id}`} className={styles.name}>{scent.name}</Link></h3>
        {facts.length ? <p className={styles.facts}>{facts.join(" · ")}</p> : null}
        {reasons.length ? <ul className={styles.reasons}>{reasons.slice(0, 3).map((reason) => <li key={reason}>{reason}</li>)}</ul> : null}
        {action}
        {after}
      </div>
    </section>
  );
}

function Recommendation({ item, wearable }: { item: RecordValue; wearable: boolean }) {
  const scent = fragrance(item.fragrance)!;
  const sprays = number(item.recommended_sprays);
  const score = number(item.score);
  const others = rows(item.alternatives).map((entry) => fragrance(entry.fragrance)).filter((entry): entry is FragranceSummary => entry !== null).slice(0, 2);
  return (
    <Pick
      scent={scent}
      caption={[weekday(item), occasionOf(item)].filter(Boolean).join(" · ") || scent.brand.name}
      facts={[scent.brand.name, sprays !== null ? count(sprays, "spray") : "", score !== null ? `${Math.round(score)} match` : ""].filter(Boolean)}
      reasons={strings(item.reasons)}
      action={wearable ? <QuickWear recommendationId={string(item.id)} item={item} /> : null}
      after={others.length ? <p className="at-caption">Or {others.map((other, index) => <span key={other.id}>{index ? " or " : ""}<Link className="at-link" href={`/collection/${other.id}`}>{other.name}</Link></span>)}</p> : null}
    />
  );
}

/** Plates in a row that scrolls sideways when they do not fit. */
function Strip({ label, children }: { label: string; children: ReactNode }) {
  return <ul className={styles.strip} aria-label={label}>{children}</ul>;
}

function StripItem({ scent, over, under }: { scent: FragranceSummary; over?: string; under?: string }) {
  const accord = accordFor(scent);
  return (
    <li>
      <Link href={`/collection/${scent.id}`} className={styles.stripItem} style={accordVars(accord)}>
        {over ? <span className={styles.over}>{over}</span> : null}
        <Plate fragrance={plateFragrance(scent)} accord={accord} decorative sizes="132px" className={styles.stripPlate} />
        <span className={styles.stripName}>{scent.name}</span>
        {under ? <span className="at-caption">{under}</span> : null}
      </Link>
    </li>
  );
}

function lastWorn(entry: RecordValue): string {
  const last = string(entry.last_worn_at);
  if (!last) return "Not worn yet";
  return `Last worn ${new Date(last).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
}

/** Result cards. The kinds and the data guards follow the service's own tools. */
export function AskResult({ card }: { card: AgentCard }) {
  const data = record(card.data);
  if (card.kind === "recommendation" || card.kind === "week") {
    const recommendations = Array.isArray(data.recommendations) ? rows(data.recommendations) : [data];
    const valid = recommendations.slice(0, card.kind === "week" ? 7 : 3).filter((item) => fragrance(item.fragrance) && typeof item.id === "string" && item.context);
    const gaps = strings(data.gaps);
    if (card.kind === "week") {
      return (
        <div className={styles.result}>
          {valid.length ? <Strip label="Your week">{valid.map((item) => <StripItem key={string(item.id)} scent={fragrance(item.fragrance)!} over={weekday(item)} under={occasionOf(item) || undefined} />)}</Strip> : <p className="at-caption">There is no week to plan from your current collection.</p>}
          {gaps.length ? <p className="at-caption">{gaps.join(" · ")}</p> : null}
          <More href="/week">Open Week</More>
        </div>
      );
    }
    const [first, ...rest] = valid;
    return (
      <div className={styles.result}>
        {first ? <Recommendation item={first} wearable={!Array.isArray(card.data)} /> : <p className="at-caption">No recommendation is available from your current collection.</p>}
        {rest.map((item) => {
          const scent = fragrance(item.fragrance)!;
          return <FragranceRow key={string(item.id)} fragrance={plateFragrance(scent)} accord={accordFor(scent)} caption={[weekday(item), occasionOf(item)].filter(Boolean).join(" · ") || scent.brand.name} href={`/collection/${scent.id}`} trailing={<QuickWear recommendationId={string(item.id)} item={item} />} />;
        })}
        {gaps.length ? <p className="at-caption">{gaps.join(" · ")}</p> : null}
        <More href="/dashboard">Open Today</More>
      </div>
    );
  }
  if (card.kind === "layering") {
    const stacks = Array.isArray(card.data) ? rows(card.data) : [data];
    return (
      <div className={styles.result}>
        {stacks.slice(0, 3).map((stack, index) => {
          const items = rows(stack.items).sort((a, b) => (number(a.application_order) ?? 0) - (number(b.application_order) ?? 0));
          const members = items.map((item) => ({ item, scent: fragrance(item.fragrance) })).filter((entry): entry is { item: RecordValue; scent: FragranceSummary } => entry.scent !== null);
          const params = new URLSearchParams({ stack: members.map((entry) => entry.scent.id).join(","), mode: string(stack.mode) || "balanced" });
          if (stack.goal) params.set("goal", string(stack.goal));
          const score = number(stack.score);
          const reasons = strings(stack.reasons);
          return (
            <section key={index} className={styles.stack} data-lead={index === 0} data-glint style={accordVars(members[0] ? accordFor(members[0].scent) : "neutral")}>
              <div className={styles.stackStage}><BlendBottle className={styles.stackBottle} layers={members.map(({ item, scent }) => ({ id: scent.id, accord: accordFor(scent), sprays: number(item.suggested_sprays) ?? 1 }))} /></div>
              <div className={styles.pickText}>
                <h3 className="at-subtitle">{members.map((entry) => entry.scent.name).join(" + ")}</h3>
                <p className={styles.facts}>{[score !== null ? `${Math.round(score * 100)} fit` : null, string(stack.verdict) || null].filter(Boolean).join(" · ")}</p>
                <ol className={styles.order}>
                  {members.map(({ item, scent }) => <li key={scent.id}>{count(number(item.suggested_sprays) ?? 1, "spray")} of {scent.name}</li>)}
                </ol>
                {index === 0 && reasons[0] ? <p className="at-caption">{reasons[0]}</p> : null}
                <Button asChild size="sm" variant={index === 0 ? "primary" : "soft"}><Link href={`/layering?${params.toString()}`}>Open in Blend</Link></Button>
              </div>
            </section>
          );
        })}
        {stacks.length === 0 ? <p className="at-caption">Add at least two owned fragrances to receive layering guidance.</p> : null}
      </div>
    );
  }
  if (card.kind === "insights") {
    // The neglected list arrives on its own, as plain rows.
    const neglected = Array.isArray(card.data);
    const entries = neglected ? rows(card.data) : rows(data.most_worn);
    const owned = number(data.owned_items);
    const wears = number(data.total_wears);
    const most = Math.max(1, ...entries.map((entry) => number(entry.wear_count) ?? 0));
    return (
      <div className={styles.result}>
        {!neglected && (owned !== null || wears !== null) ? (
          <dl className={styles.totals}>
            {owned !== null ? <div><dt>Bottles owned</dt><dd className="at-numeral">{owned}</dd></div> : null}
            {wears !== null ? <div><dt>Wears logged</dt><dd className="at-numeral">{wears}</dd></div> : null}
          </dl>
        ) : null}
        {entries.length > 0 ? (
          <ol className={styles.list}>
            {entries.slice(0, 5).map((entry, index) => {
              const worn = number(entry.wear_count) ?? 0;
              const id = string(entry.fragrance_id);
              const name = string(entry.fragrance_name);
              return (
                <li key={id || index}>
                  {id ? <Link href={`/collection/${id}`} className={styles.name}>{name}</Link> : <span>{name}</span>}
                  <span className="at-caption">{neglected ? lastWorn(entry) : count(worn, "wear")}</span>
                  {neglected ? null : <i style={{ width: `${(worn / most) * 100}%` }} aria-hidden="true" />}
                </li>
              );
            })}
          </ol>
        ) : neglected ? <p className="at-caption">Nothing on your shelf stands out as neglected.</p> : null}
        <More href="/insights">Open Your taste</More>
      </div>
    );
  }
  if (card.kind === "fragrance") {
    const scent = fragrance(card.data);
    if (!scent) return null;
    const accords = strings(data.top_accords);
    return <div className={styles.result}><Pick scent={scent} caption={scent.brand.name} facts={accords.slice(0, 4)} reasons={[]} action={<Button asChild size="sm" variant="soft"><Link href={`/collection/${scent.id}`}>See the full profile</Link></Button>} /></div>;
  }
  const entries = Array.isArray(card.data) ? rows(card.data) : [data];
  const scents = entries.map((entry) => ({ scent: fragrance(entry.fragrance ?? entry), reason: strings(entry.reasons)[0] })).filter((entry): entry is { scent: FragranceSummary; reason: string } => entry.scent !== null);
  const discover = card.kind === "discover";
  return (
    <div className={styles.result}>
      {scents.length ? (
        <Strip label={discover ? "Fragrances to consider" : "From your shelf"}>
          {scents.slice(0, 12).map(({ scent, reason }) => <StripItem key={scent.id} scent={scent} under={reason ?? scent.brand.name} />)}
        </Strip>
      ) : (
        <ul className={styles.list}>
          {entries.slice(0, 8).map((entry, index) => {
            const name = string(entry.fragrance_name);
            const when = string(entry.worn_at);
            return name ? <li key={index}><span>{name}</span>{when ? <span className="at-caption">{new Date(when).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</span> : null}</li> : null;
          })}
        </ul>
      )}
      {entries.length === 0 ? <p className="at-caption">No matching results in your recorded data.</p> : null}
      <More href={discover ? "/discover" : "/collection"}>{discover ? "Open Discover" : "Open Collection"}</More>
    </div>
  );
}
