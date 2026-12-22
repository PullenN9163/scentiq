"use client";

import { useState } from "react";

import { BottlePhoto } from "./bottle-photo";
import styles from "./landing.module.css";

const PEOPLE = [
  { who: "The collector", bottle: "aventus", line: "Forty bottles, three favorites.", body: "See what you have stopped wearing, and give the other thirty-seven their turn." },
  { who: "The newcomer", bottle: "philosykos", line: "One bottle and a lot of questions.", body: "Learn which notes you actually like before you spend more on the wrong ones." },
  { who: "The full calendar", bottle: "blanche", line: "Standup at nine, dinner at eight.", body: "Get a pick for each, planned around the forecast and the room you will be in." },
  { who: "The layerer", bottle: "spicebomb", line: "Never wears one thing at a time.", body: "Test a pair on paper first, save the good ones, and remember how they wore." },
] as const;

/** Who ScentIQ is for. Pointing at or opening a row brings out its bottle. */
export function Audience() {
  const [active, setActive] = useState(0);
  return (
    <div className={styles.audience}>
      <ul className={styles.people}>
        {PEOPLE.map((person, index) => (
          <li key={person.who} data-active={index === active}>
            <button type="button" aria-pressed={index === active} onClick={() => setActive(index)} onFocus={() => setActive(index)} onPointerEnter={(event) => { if (event.pointerType === "mouse") setActive(index); }}>
              <span className={styles.personWho}>{person.who}</span>
              <span className={styles.personLine}>{person.line}</span>
            </button>
            <p>{person.body}</p>
          </li>
        ))}
      </ul>
      <div className={styles.audiencePhoto} data-glint>
        <BottlePhoto slug={PEOPLE[active].bottle} sizes="(max-width: 899px) 92vw, 480px" />
      </div>
    </div>
  );
}
