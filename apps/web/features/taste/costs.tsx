"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState, type CSSProperties } from "react";
import { toast } from "sonner";

import { Button } from "@/components/atelier/button";
import { Field, TextInput } from "@/components/atelier/field";
import { FragranceRow } from "@/components/atelier/fragrance-row";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { Sheet } from "@/components/atelier/sheet";
import { itemForm } from "@/features/fragrance/item-form";
import { accordFor, accordFromLabel } from "@/lib/accord";
import { idleState } from "@/lib/action-state";
import { dollars } from "@/lib/price";
import { updateCollectionItem } from "@/lib/server/actions";
import type { CollectionItem, CostAnalysis, CostEntry, CostSlice } from "@/types/api";

import { segmentColor } from "./accord-ring";
import styles from "./costs.module.css";

const ROWS = 6;
const bottles = (count: number) => `${count} ${count === 1 ? "bottle" : "bottles"}`;

/** The largest few, with everything after them added together. */
export function topSlices(slices: readonly CostSlice[], most = ROWS): CostSlice[] {
  if (slices.length <= most) return [...slices];
  const rest = slices.slice(most - 1);
  return [...slices.slice(0, most - 1), { label: `${rest.length} others`, total: rest.reduce((sum, slice) => sum + Number(slice.total), 0).toFixed(2), bottles: rest.reduce((sum, slice) => sum + slice.bottles, 0) }];
}

/** "9 bottles, 3 of them estimated" */
export function costCaption({ cost, estimated }: Pick<CostAnalysis, "cost" | "estimated">): string {
  if (estimated.bottles === 0) return bottles(cost.bottles);
  return estimated.bottles === cost.bottles ? `${bottles(cost.bottles)}, estimated` : `${bottles(cost.bottles)}, ${estimated.bottles} estimated`;
}

/** The lowest cost per ml first. Gifts are left out, since they cost nothing. */
export function bestValue(entries: readonly CostEntry[]): CostEntry[] {
  return entries.filter((entry) => Number(entry.cost) > 0 && entry.per_ml).sort((a, b) => Number(a.per_ml) - Number(b.per_ml));
}

/**
 * What the shelf cost, what it would cost today, and where the money went. `items` are by their own
 * id, since a member can have a bottle and a decant of one fragrance.
 */
export function Costs({ costs, items }: { costs: CostAnalysis; items: ReadonlyMap<string, CollectionItem> }) {
  const [paying, setPaying] = useState<CostEntry | null>(null);
  const [all, setAll] = useState(false);
  const known = costs.entries.filter((entry) => Number(entry.cost) > 0);
  const unpaid = costs.entries.filter((entry) => entry.estimated || entry.cost === null);
  const totals = [
    { label: costs.estimated.bottles > 0 ? "What it cost" : "What you paid", value: dollars(costs.cost.total), note: costCaption(costs), shown: costs.cost.bottles > 0 },
    { label: "Buying them today", value: dollars(costs.today.total), note: `${bottles(costs.today.bottles)} with a shop price`, shown: costs.today.bottles > 0 },
    { label: "Left in the bottles", value: dollars(costs.left.total), note: `${bottles(costs.left.bottles)} with a level`, shown: costs.left.bottles > 0 },
    { label: "Average bottle", value: dollars(costs.average_per_bottle), note: costs.average_per_ml ? `${dollars(costs.average_per_ml)} per ml` : "", shown: costs.average_per_bottle !== null },
  ].filter((total) => total.shown);
  const row = (entry: CostEntry, trailing: React.ReactNode, caption: string) => {
    const fragrance = items.get(entry.collection_item_id)?.fragrance;
    return (
      <FragranceRow
        key={entry.collection_item_id}
        className={styles.row}
        fragrance={fragrance ? plateFragrance(fragrance) : { id: entry.fragrance_id, name: entry.fragrance_name, brand: entry.brand_name, imageUrl: null }}
        accord={fragrance ? accordFor(fragrance) : accordFromLabel(null)}
        caption={caption}
        href={`/collection/${entry.fragrance_id}`}
        trailing={trailing}
      />
    );
  };
  const source = (entry: CostEntry) => [entry.size_ml ? `${entry.size_ml} ml` : null, entry.estimated ? `Estimated, ${entry.shop}` : null].filter(Boolean).join(" · ") || entry.brand_name;

  return (
    <section className={styles.costs} aria-labelledby="costs">
      <h2 id="costs" className={styles.title}>What your shelf cost</h2>
      {totals.length > 0 ? (
        <dl className={styles.totals}>
          {totals.map((total) => <div key={total.label}><dt>{total.label}</dt><dd>{total.value}<span>{total.note}</span></dd></div>)}
        </dl>
      ) : <p className={styles.note}>Add what you paid for a bottle and your costs appear here.</p>}

      {known.length > 1 ? (
        <>
          <div className={styles.columns}>
            <Bars title="By house" slices={topSlices(costs.by_house)} />
            <Bars title="By accord" slices={topSlices(costs.by_accord)} colored />
          </div>
          <div className={styles.columns}>
            <div>
              <h3 className={styles.subtitle}>Most expensive</h3>
              {known.slice(0, 4).map((entry) => row(entry, <b className={styles.amount}>{dollars(entry.cost)}</b>, source(entry)))}
            </div>
            <div>
              <h3 className={styles.subtitle}>Best value</h3>
              {bestValue(known).slice(0, 4).map((entry) => row(entry, <b className={styles.amount}>{dollars(entry.per_ml)} per ml</b>, source(entry)))}
            </div>
          </div>
        </>
      ) : null}

      {unpaid.length > 0 ? (
        <div className={styles.unpaid}>
          <h3 className={styles.subtitle}>Prices to add</h3>
          <div className={styles.list}>
            {(all ? unpaid : unpaid.slice(0, 4)).map((entry) => row(
              entry,
              <Button size="sm" variant="outline" aria-label={`Add what you paid for ${entry.fragrance_name}`} disabled={!items.has(entry.collection_item_id)} onClick={() => setPaying(entry)}>Add what you paid</Button>,
              entry.estimated ? `${dollars(entry.cost)} estimated, ${entry.shop}` : entry.size_ml ? "No shop price for this size" : "Size not recorded",
            ))}
          </div>
          {unpaid.length > 4 && !all ? <Button variant="text" onClick={() => setAll(true)}>Show all {unpaid.length}</Button> : null}
        </div>
      ) : null}
      <p className={styles.note}>In US dollars, for bottles you own. An estimate is the lowest shop price found for the same size.{costs.paid.bottles > 0 ? " Prices you entered are read as dollars, so change any you typed in another currency." : ""}</p>
      {paying && items.get(paying.collection_item_id) ? <PaidSheet item={items.get(paying.collection_item_id)!} onClose={() => setPaying(null)} /> : null}
    </section>
  );
}

/** One bar for each label with its amount printed beside it, so nothing has to be read off an axis. */
function Bars({ title, slices, colored = false }: { title: string; slices: CostSlice[]; colored?: boolean }) {
  const most = Math.max(1, ...slices.map((slice) => Number(slice.total)));
  return (
    <div>
      <h3 className={styles.subtitle}>{title}</h3>
      <ul className={styles.bars}>
        {slices.map((slice, index) => (
          <li key={slice.label} title={`${slice.label}: ${dollars(slice.total)} for ${bottles(slice.bottles)}`} style={{ "--share": Number(slice.total) / most, "--i": index, ...(colored ? { "--bar": segmentColor(accordFromLabel(slice.label)) } : {}) } as CSSProperties}>
            <span>{slice.label}</span>
            <b>{dollars(slice.total)}</b>
            <i aria-hidden="true" />
          </li>
        ))}
      </ul>
    </div>
  );
}

function PaidSheet({ item, onClose }: { item: CollectionItem; onClose: () => void }) {
  const id = useId();
  const router = useRouter();
  const [state, save, pending] = useActionState(
    async (previous: typeof idleState, data: FormData) =>
      updateCollectionItem(previous, itemForm(item, { purchase_price: String(data.get("purchase_price") ?? ""), bottle_size_ml: String(data.get("bottle_size_ml") ?? "") })),
    idleState,
  );
  useEffect(() => {
    if (state.status !== "success") return;
    toast.success("Saved");
    router.refresh();
    onClose();
    // Only when a save finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }} title={`What you paid for ${item.fragrance.name}`}
      footer={<div className={styles.actions}><Button type="submit" form={id} disabled={pending}>{pending ? "Saving…" : "Save"}</Button><Button variant="text" onClick={onClose}>Cancel</Button></div>}>
      <form id={id} action={save} className={styles.form} noValidate>
        {state.status === "error" && state.message ? <p className="at-error" role="alert">{state.message}</p> : null}
        <Field label="What you paid, in US dollars" htmlFor={`${id}-price`} hint="Enter 0 for a gift." error={state.fieldErrors?.purchase_price}>
          <TextInput id={`${id}-price`} name="purchase_price" inputMode="decimal" defaultValue={state.values?.purchase_price ?? item.purchase_price ?? ""} />
        </Field>
        <Field label="Bottle size (ml)" htmlFor={`${id}-size`} error={state.fieldErrors?.bottle_size_ml}>
          <TextInput id={`${id}-size`} name="bottle_size_ml" type="number" inputMode="decimal" min={0} step={0.01} defaultValue={state.values?.bottle_size_ml ?? item.bottle_size_ml?.toString() ?? ""} />
        </Field>
      </form>
    </Sheet>
  );
}
