/**
 * Whether members see modeled replicas of real bottles, logos included. Off unless the variable is
 * "true". Bracket notation keeps this a runtime lookup, so it can be switched without a build.
 */
export function replicasEnabled(): boolean {
  return process.env["BOTTLE_REPLICAS_ENABLED"]?.toLowerCase() === "true";
}

/** Files stored for each bottle: cut-out pictures by width, the label's print, its metal mask, the design. */
export const BOTTLE_WIDTHS = [240, 480, 600] as const;
export type BottleFile = `${(typeof BOTTLE_WIDTHS)[number]}` | "ink" | "foil" | "design";

export function bottleUrl(code: string, file: BottleFile): string {
  return `/api/bottles/${code}/${file}`;
}
