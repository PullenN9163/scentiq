import { Moon, Sun } from "lucide-react";
import type { CSSProperties } from "react";

import { dayShare, seasonLine, type Scale, type SeasonBar } from "./fragrance-facts";
import styles from "./fragrance-charts.module.css";

/** One marker on a labeled line for each thing its wearers voted on. */
export function PerformanceScales({ scales }: { scales: Scale[] }) {
  return (
    <dl className={styles.scales}>
      {scales.map((scale, index) => (
        <div key={scale.key} title={`${scale.label}: ${scale.word.toLowerCase()}, from ${scale.votes.toLocaleString("en-GB")} votes`} style={{ "--at": scale.at, "--i": index } as CSSProperties}>
          <dt>{scale.label}</dt>
          <dd>{scale.word}</dd>
          <span className={styles.track} aria-hidden="true">
            {Array.from({ length: scale.steps }, (_, step) => <i key={step} style={{ left: `${(step / (scale.steps - 1)) * 100}%` }} />)}
            <b />
          </span>
          <span className={styles.ends} aria-hidden="true"><span>{scale.low}</span><span>{scale.high}</span></span>
        </div>
      ))}
    </dl>
  );
}

/** Which seasons people wear it in, and whether by day or by night. */
export function SeasonChart({ bars, community }: { bars: SeasonBar[]; community: Parameters<typeof dayShare>[0] }) {
  const day = dayShare(community);
  const percent = (share: number) => `${Math.round(share * 100)}%`;
  return (
    <div className={styles.seasons}>
      {bars.length ? (
        <figure>
          <figcaption>{seasonLine(bars)}</figcaption>
          <ul>
            {bars.map((bar, index) => (
              <li key={bar.season} data-strong={bar.strong} title={bar.share === 1 ? `${bar.label}: its strongest season` : `${bar.label}: ${percent(bar.share)} as strong as its best season`} style={{ "--share": bar.share, "--i": index } as CSSProperties}>
                <i aria-hidden="true" />
                <span>{bar.label}<span className="sr-only">, {bar.share === 1 ? "strongest" : percent(bar.share)}</span></span>
              </li>
            ))}
          </ul>
        </figure>
      ) : null}
      {day === null ? null : (
        <p className={styles.day}>
          <span className={styles.dayBar} aria-hidden="true"><i style={{ flexGrow: day }} /><i style={{ flexGrow: 1 - day }} /></span>
          <span><Sun aria-hidden="true" />Day {percent(day)}</span>
          <span><Moon aria-hidden="true" />Night {percent(1 - day)}</span>
        </p>
      )}
    </div>
  );
}
