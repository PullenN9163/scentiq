import { ExternalLink } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { accordFor, accordVars } from "@/lib/accord";
import type { BlendAnalysis, BlendLink, LayeringStackSuggestion } from "@/types/layering";

import { GOAL_LABELS, scoreOf } from "./blend-copy";
import { SprayZones } from "./spray-zones";
import styles from "./why-it-works.module.css";

const PHASES: Record<BlendAnalysis["timeline"][number]["phase"], { name: string; when: string }> = {
  opening: { name: "Opening", when: "First minutes" },
  heart: { name: "Heart", when: "Next few hours" },
  drydown: { name: "Drydown", when: "What stays on skin" },
};
const SOURCE_KINDS: Record<BlendAnalysis["sources"][number]["kind"], string> = { editorial: "Magazine or guide", brand: "From the brand", community: "Wearer's report" };

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function listed(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** A length for a bar, as a custom property the styles animate. */
function level(percent: number): CSSProperties {
  return { "--level": Math.max(0, Math.min(100, percent)) / 100 } as CSSProperties;
}

/**
 * Why this blend scored what it did, from the numbers the score used. Blends saved before those
 * numbers were kept show the reasons that were saved with them.
 */
export function WhyItWorks({ suggestion }: { suggestion: LayeringStackSuggestion }) {
  const { analysis } = suggestion;
  const zones = suggestion.items.some((item) => (item.zones ?? []).length > 0);
  if (!analysis) {
    return (
      <div className={styles.why}>
        <Lines title="Why they fit" items={suggestion.explanation.why_they_fit} />
        <Lines title="What changes" items={suggestion.explanation.what_changes} />
        {zones ? <Section title="Where to spray"><SprayZones stack={suggestion} /></Section> : null}
        <Lines title="Known pairings" items={suggestion.pairing_evidence ?? []} />
        <Lines title="How your preset shaped it" items={suggestion.filter_effects ?? []} />
        <Lines title="Watch out for" items={[...new Set([...suggestion.explanation.watch_out_for, ...suggestion.warnings])]} />
        <p className="at-caption">{suggestion.evidence_summary}</p>
      </div>
    );
  }

  const { confidence, goal_effect: effect } = analysis;
  const accords = new Map(suggestion.items.map((item) => [item.fragrance.id, accordFor(item.fragrance)]));
  // The engine words each clash first, then anything else to watch for.
  const cautions = suggestion.warnings.slice(analysis.clashes.length);
  // Published recommendations come before up to three sentences about the connections listed below.
  const reasons = suggestion.explanation.why_they_fit;
  const recommended = analysis.sources.length ? reasons.slice(0, reasons.length - Math.min(3, analysis.connections.length)) : [];
  return (
    <div className={styles.why}>
      <section className={styles.summary} aria-label="Score">
        <p className={styles.score}><strong>{scoreOf(suggestion.score)}</strong><span>out of 100<br />{suggestion.verdict}</span></p>
        <div className={styles.scale} style={level(scoreOf(suggestion.score))} aria-hidden="true"><i /><b /></div>
        <p className={styles.typical} aria-hidden="true">50 · typical</p>
        <p className="at-caption">
          50 is a typical combination. {effect ? "With a preset on, most of the score is how far the blend leans that way." : "Higher means perfumers combine scents like these more often, and they wear well together."}
        </p>
        <dl className={styles.confidence}>
          <dt>Confidence</dt>
          <dd>
            <strong>{confidence.label}</strong>
            <span>{confidence.missing.length ? confidence.missing.join(" ") : "Notes, seasons, strength and longevity are all recorded."}</span>
            {confidence.own_ratings ? <span>Includes your {confidence.own_ratings === 1 ? "rating" : `${confidence.own_ratings} ratings`} of this blend.</span> : null}
          </dd>
        </dl>
      </section>

      {effect ? (
        <Section title={`What ${GOAL_LABELS[effect.goal]} changed`}>
          <div className={styles.shift} style={{ "--from": effect.before_percent / 100, "--to": effect.after_percent / 100 } as CSSProperties}>
            <div className={styles.shiftTrack} aria-hidden="true"><i /><b /></div>
            <p><span>Before <strong>{effect.before_percent}</strong></span><span>After <strong>{effect.after_percent}</strong></span></p>
          </div>
          {effect.changes.length ? <ul className={styles.lines}>{effect.changes.map((change) => <li key={change}>{change}</li>)}</ul> : <p className={styles.plain}>Your bottles and sprays already suit it best.</p>}
        </Section>
      ) : null}

      <Section title="What each one brings">
        <ul className={styles.shares}>
          {analysis.shares.map((share) => (
            <li key={share.fragrance_id} style={accordVars(accords.get(share.fragrance_id) ?? "neutral")}>
              <p className={styles.shareName}><strong>{share.name}</strong><span>{share.percent}% of what you smell</span></p>
              <div className={styles.bar} data-tinted="true" style={level(share.percent)} aria-hidden="true"><i /></div>
              {share.brings.length ? <p className={styles.plain}>{sentence(listed(share.brings))}</p> : null}
              {share.only_here.length ? <p className={styles.quiet}>Only here: {listed(share.only_here)}</p> : null}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="From opening to drydown">
        <ol className={styles.timeline}>
          {analysis.timeline.map((phase) => (
            <li key={phase.phase}>
              <p className={styles.phase}><strong>{PHASES[phase.phase].name}</strong><span>{PHASES[phase.phase].when}</span></p>
              {phase.traits.length ? (
                <ul className={styles.traits}>
                  {phase.traits.map((trait) => (
                    <li key={trait.label}>
                      <span>{sentence(trait.label)}</span><span>{trait.percent}%</span>
                      <div className={styles.bar} style={level(trait.percent)} aria-hidden="true"><i /></div>
                    </li>
                  ))}
                </ul>
              ) : <p className={styles.quiet}>No notes recorded</p>}
            </li>
          ))}
        </ol>
      </Section>

      <Section title="What connects them">
        {analysis.connections.length || recommended.length ? (
          <ul className={styles.links}>
            {recommended.map((reason) => <li key={reason}><p className={styles.plain}>{reason}</p></li>)}
            {analysis.connections.map((link) => <Link key={`${link.first}-${link.second}-${link.first_name}-${link.second_name}`} link={link} />)}
          </ul>
        ) : reasons.map((reason) => <p key={reason} className={styles.plain}>{reason}</p>)}
      </Section>

      <Section title="What might clash">
        {analysis.clashes.length ? <ul className={styles.links}>{analysis.clashes.map((link) => <Link key={`${link.first}-${link.second}-${link.first_name}-${link.second_name}`} link={link} />)}</ul> : <p className={styles.plain}>Nothing here is unusual to combine.</p>}
        {cautions.length ? <ul className={styles.lines}>{cautions.map((caution) => <li key={caution}>{caution}</li>)}</ul> : null}
      </Section>

      {zones ? <Section title="Where to spray"><SprayZones stack={suggestion} /></Section> : null}

      <Section title="How the score adds up">
        <ul className={styles.measures}>
          {analysis.measures.map((measure) => (
            <li key={measure.key}>
              <span>{measure.label}</span><span>{measure.percent}</span>
              <div className={styles.bar} style={level(measure.percent)} aria-hidden="true"><i /></div>
              <p className={styles.quiet}>{measure.detail}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Sources">
        {analysis.sources.length ? (
          <ul className={styles.sources}>
            {analysis.sources.map((source) => (
              <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer"><span><strong>{source.title}</strong><span>{SOURCE_KINDS[source.kind]}</span></span><ExternalLink aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a></li>
            ))}
          </ul>
        ) : null}
        <p className={styles.quiet}>Compared with the note lists of {analysis.formulas.toLocaleString("en-US")} perfumes in the catalog. These are patterns in how perfumes are made, not a smell test, so your nose has the last word.</p>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className={styles.section}><h3 className="at-subtitle">{title}</h3>{children}</section>;
}

function Lines({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return <Section title={title}><ul className={styles.lines}>{items.map((item) => <li key={item}>{item}</li>)}</ul></Section>;
}

/** Two qualities that meet, whose bottle each is in, and how perfumers treat the pair. */
function Link({ link }: { link: BlendLink }) {
  const shared = link.kind === "shared";
  return (
    <li>
      <p className={styles.pair} data-kind={link.kind}>
        <strong>{sentence(link.first)}</strong>
        {shared ? null : <><i aria-hidden="true" /><span className="sr-only">with</span><strong>{sentence(link.second)}</strong></>}
      </p>
      <p className={styles.quiet}>{shared ? `In both ${link.first_name} and ${link.second_name}` : `${link.first_name} with ${link.second_name}`}</p>
      {link.ratio ? <p className={styles.plain}>{link.kind === "clash" ? `Combined ${link.ratio} times less often than chance` : `Combined ${link.ratio} times as often as chance`}</p> : null}
    </li>
  );
}
