"use client";

import { ArrowUp } from "lucide-react";

import { Button } from "@/components/atelier/button";
import { useAsk, useAskConversation } from "@/features/ask/ask-provider";
import { contextPrefix } from "@/features/ask/use-ask-thread";

import styles from "./fragrance.module.css";

type About = { id: string; name: string; brand: string };

export function AskAboutThis({ id, name, brand }: About) {
  const ask = useAsk();
  return <Button size="sm" variant="text" className={styles.askAbout} onClick={() => ask({ fragranceId: id, name, brand })}>Ask Scentinel about this</Button>;
}

/** Questions worth asking about one fragrance, a tap away from an answer. */
export function AskQuestions({ id, name, brand, owned }: About & { owned: boolean }) {
  const open = useAsk();
  const conversation = useAskConversation();
  const questions = owned
    ? ["When should I wear this next?", "What should I layer it with?", "What else do I own that smells close to it?"]
    : ["Would this suit me?", "Is it close to anything I own?", "When would I wear it?"];
  function ask(question: string) {
    const context = { fragranceId: id, name, brand };
    open(context);
    if (conversation && !conversation.streaming) void conversation.send(contextPrefix(context) + question);
  }
  return (
    <ul className={styles.questions}>
      {questions.map((question) => <li key={question}><button type="button" onClick={() => ask(question)}>{question}<ArrowUp aria-hidden="true" /></button></li>)}
    </ul>
  );
}
