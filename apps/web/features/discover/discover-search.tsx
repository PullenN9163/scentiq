"use client";

import { CatalogInput } from "./catalog-input";
import type { FragranceSummary } from "@/types/api";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function DiscoverSearch({ query = "", matches = [], onChange, onSubmit, onClear }: {
  query?: string;
  matches?: FragranceSummary[];
  onChange?: (value: string) => void;
  onSubmit?: () => void;
  onClear?: () => void;
}) {
  return (
    <form className="discover-search" role="search" onSubmit={(event) => {
      event.preventDefault();
      onSubmit?.();
    }}>
      <CatalogInput query={query} matches={matches} label="Search the fragrance catalog"
        className="search-field" onChange={onChange} />
      <Button type="submit">Search catalog</Button>
      {query.trim() && (
        <Button asChild variant="ghost">
          <Link href="/discover" onClick={(event) => { event.preventDefault(); onClear?.(); }}>
            Clear search
          </Link>
        </Button>
      )}
    </form>
  );
}
