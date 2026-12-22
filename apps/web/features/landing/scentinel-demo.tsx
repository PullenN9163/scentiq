"use client";

import { useEffect, useRef, useState } from "react";

import { Chip } from "@/components/atelier";
import { accordVars } from "@/lib/accord";

import { list, rankShelf, readBlend } from "./demo-scoring";
import { DEMO_SHELF, demoAccord, demoFragrance, packImage, type DemoFragrance } from "./demo-shelf";
import styles from "./landing.module.css";
import { useCalm } from "./use-calm";

type Answer = { question: string; checks: string[]; text: string; bottles: { fragrance: DemoFragrance; caption: string }[] };

/** Example answers, worked out from the same sample shelf as the demo above. */
export function scentinelAnswers(shelf: readonly DemoFragrance[]): Answer[] {
  const [tonight, runnerUp] = rankShelf(shelf, { celsius: 5, occasion: "dinner", daypart: "night" });
  const resting = [...shelf].sort((a, b) => b.sample.daysSinceWear - a.sample.daysSinceWear).slice(0, 3);
  const summer = shelf.filter((fragrance) => fragrance.seasons.summer >= 0.9);
  const winter = shelf.filter((fragrance) => fragrance.seasons.winter >= 0.9);
  const anchor = demoFragrance("grand-soir");
  const accent = demoFragrance("terre-dhermes");
  const blend = readBlend(anchor, accent);
  return [
    {
      question: "What should I wear to dinner tonight?",
      checks: ["Checking today's weather and plans", "Matching your occasion"],
      text: `${tonight.fragrance.name}. It is 41°F with dinner at eight, and this is your best match for a cold evening. ${tonight.sprays} sprays is plenty. If you would rather go another way, ${runnerUp.fragrance.name} is close behind.`,
      bottles: [{ fragrance: tonight.fragrance, caption: `Match ${tonight.score}` }, { fragrance: runnerUp.fragrance, caption: `Match ${runnerUp.score}` }],
    },
    {
      question: "What am I neglecting?",
      checks: ["Checking recent wears", "Comparing your rotation"],
      text: `${resting[0].name} has been waiting longest, at ${resting[0].sample.daysSinceWear} days. ${list(resting.slice(1).map((fragrance) => fragrance.name))} are next in line.`,
      bottles: resting.map((fragrance) => ({ fragrance, caption: `${fragrance.sample.daysSinceWear} days` })),
    },
    {
      question: "What goes with Grand Soir?",
      checks: ["Comparing your owned layering options"],
      text: `Try ${accent.name} over it. ${blend.summary} It also adds ${list(blend.adds)} accords, which keeps the amber from sitting too heavy.`,
      bottles: [{ fragrance: anchor, caption: "2 sprays first" }, { fragrance: accent, caption: "1 spray on top" }],
    },
    {
      question: "What should I buy next?",
      checks: ["Comparing your collection", "Looking for collection gaps"],
      text: `${winter.length} of your bottles peak in winter and ${summer.length} in summer. Another light one for the heat would earn its place. I can't see live prices, so check those yourself.`,
      bottles: summer.slice(0, 3).map((fragrance) => ({ fragrance, caption: "Summer" })),
    },
  ];
}

const ANSWERS = scentinelAnswers(DEMO_SHELF);
const CHECK_MS = 850;
const WORD_MS = 34;

/** A scripted conversation that shows what Scentinel checks and how it answers. */
export function ScentinelDemo() {
  const calm = useCalm();
  const [chosen, setChosen] = useState(0);
  const [checked, setChecked] = useState(0);
  const [words, setWords] = useState(0);
  const [started, setStarted] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const answer = ANSWERS[chosen];
  const all = answer.text.split(" ");
  const answering = checked >= answer.checks.length;
  const finished = calm || (answering && words >= all.length);

  // Wait until the conversation is on screen before the first answer plays.
  useEffect(() => {
    const element = root.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setStarted(true); observer.disconnect(); } }, { threshold: 0.35 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!started || finished) return;
    const timer = setTimeout(() => (answering ? setWords((value) => value + 1) : setChecked((value) => value + 1)), answering ? WORD_MS : CHECK_MS);
    return () => clearTimeout(timer);
  }, [started, finished, answering, checked, words]);

  function choose(index: number) {
    setChosen(index);
    setChecked(0);
    setWords(0);
    setStarted(true);
  }

  return (
    <div ref={root} className={styles.chat} data-glint>
      <div className={styles.chatBody}>
        <p className={styles.chatQuestion}>{answer.question}</p>
        <ul className={styles.chatChecks} aria-hidden="true">
          {answer.checks.map((check, index) => (
            <li key={check} data-state={calm || index < checked ? "done" : index === checked && started ? "now" : "next"}>{check}</li>
          ))}
        </ul>
        <p className={styles.chatAnswer} aria-hidden="true">
          {all.map((word, index) => <span key={`${chosen}-${index}`} data-on={calm || index < words}>{word} </span>)}
        </p>
        <p className="sr-only" role="status">{finished ? answer.text : ""}</p>
        <ul className={styles.chatBottles} data-on={finished}>
          {answer.bottles.map(({ fragrance, caption }) => (
            <li key={fragrance.slug} style={accordVars(demoAccord(fragrance))}>
              <span className={styles.chatPlate}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small static file with a fixed size */}
                <img src={packImage(fragrance.slug)} alt="" width={600} height={800} loading="lazy" decoding="async" />
              </span>
              <b>{fragrance.name}</b>
              <span>{caption}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.chatAsk} role="group" aria-label="Ask Scentinel an example question">
        {ANSWERS.map(({ question }, index) => (
          <Chip key={question} variant="choice" pressed={index === chosen} onClick={() => choose(index)}>{question}</Chip>
        ))}
      </div>
    </div>
  );
}
