"use client";

import { Heart } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { addToWishlist } from "@/lib/server/actions";

import styles from "./discover-atelier.module.css";

export function useSaveToWishlist(fragranceId: string, onSaved: (id: string) => void) {
  const [pending, startTransition] = useTransition();
  const save = () => {
    const data = new FormData();
    data.set("fragrance_id", fragranceId);
    startTransition(async () => {
      try { await addToWishlist(data); onSaved(fragranceId); toast.success("Saved to wishlist"); }
      catch { toast.error("Could not save to your wishlist. Please try again."); }
    });
  };
  return { pending, save };
}

export function HeartButton({ fragranceId, name, saved, unavailable, onSaved }: { fragranceId: string; name: string; saved: boolean; unavailable: boolean; onSaved: (id: string) => void }) {
  const { pending, save } = useSaveToWishlist(fragranceId, onSaved);
  return (
    <button type="button" className={styles.heart} data-saved={saved ? "true" : "false"} aria-pressed={saved} aria-label={saved ? `${name} is on your wishlist` : `Add ${name} to wishlist`} disabled={pending || unavailable} onClick={() => { if (!saved) save(); }}>
      <Heart aria-hidden="true" />
    </button>
  );
}
