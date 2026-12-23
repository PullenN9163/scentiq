"use client";

import { Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/atelier/button";
import { Sheet } from "@/components/atelier/sheet";
import { idleState } from "@/lib/action-state";
import { updateCollectionItem } from "@/lib/server/actions";
import type { CollectionItem, CollectionStatus } from "@/types/api";

import styles from "./fragrance.module.css";
import { itemForm } from "./item-form";

const WORDS = ["Not for me", "It's fine", "I like it", "I love it", "A favorite"];

/** Rate an item from 1 to 5. */
export function RateSheet({ item, status, open, onOpenChange }: { item: CollectionItem; /** When it changed since the item was read. */ status?: CollectionStatus | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [rating, setRating] = useState<number | null>(item.user_rating);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    if (rating === null) return;
    startTransition(async () => {
      const result = await updateCollectionItem(idleState, itemForm(item, { user_rating: String(rating), status: status ?? item.status })).catch(() => null);
      if (!result || result.status === "error") return setError(result?.message ?? "Could not save your rating. Try again.");
      setError(null);
      onOpenChange(false);
      toast.success("Rating saved");
      router.refresh();
    });
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Rate ${item.fragrance.name}`}
      footer={<div className={styles.sheetActions}><Button disabled={pending || rating === null} onClick={save}>{pending ? "Saving…" : "Save rating"}</Button><Button variant="text" onClick={() => onOpenChange(false)}>Cancel</Button></div>}
    >
      <div className={styles.stars} role="group" aria-label="Your rating out of 5">
        {WORDS.map((word, index) => (
          <button key={word} type="button" aria-label={`${index + 1} of 5: ${word}`} aria-pressed={rating === index + 1} data-on={rating !== null && index < rating} onClick={() => setRating(index + 1)}><Star aria-hidden="true" /></button>
        ))}
      </div>
      <p className={styles.starWord} aria-live="polite">{rating ? WORDS[rating - 1] : "Tap a star"}</p>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </Sheet>
  );
}
