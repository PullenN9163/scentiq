"use client";

import { ArrowUpRight } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Chip } from "@/components/atelier/chip";
import { dollars } from "@/lib/price";
import type { FragranceDetail, ShopOffer } from "@/types/api";

import styles from "./where-to-buy.module.css";

const SHOWN = 6;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The listing itself, or a search for it at that shop when the listing has no address of its own. */
export function offerHref(offer: ShopOffer, fragrance: Pick<FragranceDetail, "name" | "brand">): string {
  if (offer.url?.startsWith("https://")) return offer.url;
  return `https://www.google.com/search?${new URLSearchParams({ udm: "28", q: `${fragrance.brand.name} ${fragrance.name} ${offer.size_ml} ml ${offer.shop}` })}`;
}

/** Whether shops were ever searched for it. Until then there is nothing true to say about its price. */
export const hasPrices = (fragrance: FragranceDetail) => !fragrance.is_custom && Boolean(fragrance.prices_checked_at || fragrance.offers?.length);

/** What shops ask for it, cheapest first, one size at a time. */
export function WhereToBuy({ fragrance, heading }: { fragrance: FragranceDetail; heading: (note: string | null) => ReactNode }) {
  const offers = fragrance.offers ?? [];
  const sizes = [...new Set(offers.map((offer) => offer.size_ml))].sort((a, b) => a - b);
  // The size most shops sell says the most about what it costs, and of two alike, the full bottle.
  const usual = sizes.reduce((best, size) => (count(offers, size) >= count(offers, best) ? size : best), sizes[0]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const size = chosen ?? usual;
  const shown = offers.filter((offer) => offer.size_ml === size);

  if (!hasPrices(fragrance)) return null;
  if (offers.length === 0) {
    return (
      <>
        {heading(null)}
        <p className={styles.none}>No current price found. <span className="at-caption">Last checked {day(fragrance.prices_checked_at!)}.</span></p>
      </>
    );
  }
  return (
    <>
      {heading(`Seen ${day(offers[0].seen_at)}`)}
      {sizes.length > 1 ? (
        <div className={styles.sizes} role="group" aria-label="Bottle size">
          {sizes.map((each) => <Chip key={each} variant="choice" pressed={each === size} onClick={() => { setChosen(each); setAll(false); }}>{each} ml</Chip>)}
        </div>
      ) : null}
      <ul className={styles.offers} aria-label={`Shops selling ${size} ml`}>
        {(all ? shown : shown.slice(0, SHOWN)).map((offer, index) => (
          <li key={offer.shop}>
            <a href={offerHref(offer, fragrance)} target="_blank" rel="noreferrer nofollow">
              <span className={styles.shop}>
                <b>{offer.shop}</b>
                <span className="at-caption">{size} ml{index === 0 && shown.length > 1 ? " · Lowest" : ""}</span>
              </span>
              <span className={styles.price}>
                <b>{dollars(offer.price)}</b>
                <span className="at-caption">{dollars(offer.price_per_ml)} per ml</span>
              </span>
              <ArrowUpRight aria-hidden="true" />
              <span className="sr-only">Opens in a new tab</span>
            </a>
          </li>
        ))}
      </ul>
      {shown.length > SHOWN && !all ? <button type="button" className={styles.more} onClick={() => setAll(true)}>Show all {shown.length} shops</button> : null}
      <p className={styles.note}>In US dollars, before delivery and tax. Check the price with the shop.</p>
    </>
  );
}

function count(offers: readonly ShopOffer[], size: number): number {
  return offers.filter((offer) => offer.size_ml === size).length;
}
