import type { AccordKey } from "@/lib/accord";
import { generateBlendName } from "@/lib/blend-names";

/**
 * The name suggested for these bottles. It is drawn from the bottles themselves, so it stays the
 * same between the server and the browser, on every render, and in the save sheet.
 */
export function suggestedTitle(ids: readonly string[], accords: readonly AccordKey[]): string {
  let hash = 2166136261;
  for (const char of ids.join("|")) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return generateBlendName(accords, () => {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    return ((hash ^= hash >>> 16) >>> 0) / 4294967296;
  });
}
