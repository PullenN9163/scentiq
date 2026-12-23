import type { CSSProperties } from "react";

import type { FragranceDetail } from "@/types/api";

import { notesByStage } from "./fragrance-copy";
import styles from "./note-pyramid.module.css";

const WHEN: Record<string, string> = { Top: "At first", Heart: "As it settles", Base: "What stays" };
/** How wide the pyramid is at its flat top. */
const CROWN = 0.5;

/** Its notes from the first minutes down to the drydown, each stage wider than the one before. */
export function NotePyramid({ notes }: { notes: FragranceDetail["notes"] }) {
  const groups = notesByStage(notes);
  const width = (edge: number) => CROWN + ((1 - CROWN) * edge) / groups.length;
  return (
    <dl className={styles.pyramid} data-staged={groups.some((group) => group.label in WHEN)}>
      {groups.map((group, index) => (
        <div key={group.label} className={styles.stage} data-stage={group.label.toLowerCase()} style={{ "--from": width(index), "--to": width(index + 1), "--i": index } as CSSProperties}>
          <dt>{group.label}{WHEN[group.label] ? <span>{WHEN[group.label]}</span> : null}</dt>
          <dd>{group.notes.map((note) => <span key={note}>{note}</span>)}</dd>
        </div>
      ))}
    </dl>
  );
}
