"use server";

import { auth, clerkClient } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { ActionState } from "@/lib/action-state";
import { typedAmount } from "@/lib/price";
import { ApiError, apiClient } from "@/lib/server/api-client";
import type {
  FragranceSummary,
  LayeringMode,
  LayeringSuggestion,
} from "@/types/api";

/**
 * Refreshes the screens a collection or wear change affects.
 *
 * Reads are never cached, so this exists to make the router re-render the
 * affected routes rather than to clear a cache entry.
 */
function refreshCollectionScreens(): void {
  revalidatePath("/collection");
  revalidatePath("/insights");
  revalidatePath("/dashboard");
  revalidatePath("/discover");
  revalidatePath("/layering");
}

/** Refreshes the screens a profile or preference change affects. */
function refreshMemberScreens(): void {
  revalidatePath("/settings");
  revalidatePath("/dashboard");
}

function textOf(formData: FormData, field: string): string {
  const value = formData.get(field);
  return typeof value === "string" ? value : "";
}

/** Collects the submitted values so the form can be re-rendered unchanged. */
function echo(formData: FormData, fields: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    values[field] = textOf(formData, field);
  }
  return values;
}

function failureFrom(error: unknown, values: Record<string, string>): ActionState {
  if (error instanceof ApiError) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: error.fieldErrors.length > 0 ? error.fieldErrorMap() : undefined,
      values,
    };
  }
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    values,
  };
}

function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.join(".") || "form";
    fieldErrors[field] ??= issue.message;
  }
  return fieldErrors;
}

/** Empty string means "not provided", which the API expects as null. */
const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value));

/** "1.120" is $1,120 to some and $1.12 to others, and the API would quietly take the second. */
const optionalAmount = optionalText.refine((value) => value === null || !/\.\d{3,}$/.test(value), "Use at most two decimals, such as 1120 or 129.50");

const optionalNumber = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : Number(value)))
  .refine((value) => value === null || Number.isFinite(value), "Enter a number");

// --- profile and preferences -------------------------------------------

const profileSchema = z.object({
  display_name: z.string().trim().min(1, "Enter a display name").max(120),
});

export async function updateProfile(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = echo(formData, ["display_name"]);
  const parsed = profileSchema.safeParse({ display_name: textOf(formData, "display_name") });
  if (!parsed.success) {
    return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values };
  }

  try {
    await apiClient.patch("/api/v1/me", parsed.data);
  } catch (error) {
    return failureFrom(error, values);
  }

  refreshMemberScreens();
  return { status: "success", message: "Profile updated." };
}

const preferencesSchema = z.object({
  liked_notes: z.array(z.string().max(80)).max(50),
  disliked_notes: z.array(z.string().max(80)).max(50),
  liked_accords: z.array(z.string().max(80)).max(50),
  disliked_accords: z.array(z.string().max(80)).max(50),
  liked_families: z.array(z.string().max(80)).max(50),
  disliked_families: z.array(z.string().max(80)).max(50),
  excluded_fragrance_ids: z.array(z.string().uuid()).max(500),
  variety_preference: z.enum(["familiar", "balanced", "adventurous"]),
  calendar_ai_titles_enabled: z.boolean(),
  location: optionalText,
  temperature_unit: z.enum(["celsius", "fahrenheit"]).nullable(),
  preferred_season: z.enum(["spring", "summer", "fall", "winter"]).nullable(),
  preferred_occasion: z
    .enum(["work", "casual", "date", "dinner", "party", "formal", "gym", "travel", "other"])
    .nullable(),
  preferred_projection: z.enum(["intimate", "moderate", "strong"]).nullable(),
  preferred_longevity: optionalNumber,
  maximum_sprays: optionalNumber,
});

function nullableEnum(formData: FormData, field: string): string | null {
  const value = textOf(formData, field).trim();
  return value === "" ? null : value;
}

export async function updatePreferences(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const fields = [
    "liked_notes", "disliked_notes", "liked_accords", "disliked_accords",
    "liked_families", "disliked_families", "excluded_fragrance_ids", "variety_preference",
    "location",
    "temperature_unit",
    "preferred_season",
    "preferred_occasion",
    "preferred_projection",
    "preferred_longevity",
    "maximum_sprays",
  ];
  const values = echo(formData, fields);

  const parsed = preferencesSchema.safeParse({
    ...Object.fromEntries(["liked_notes", "disliked_notes", "liked_accords", "disliked_accords", "liked_families", "disliked_families", "excluded_fragrance_ids"].map(key => [key, textOf(formData, key).split(",").map(value => value.trim()).filter(Boolean)])),
    variety_preference: textOf(formData, "variety_preference") || "balanced",
    calendar_ai_titles_enabled: formData.get("calendar_ai_titles_enabled") === "on",
    location: textOf(formData, "location"),
    temperature_unit: nullableEnum(formData, "temperature_unit"),
    preferred_season: nullableEnum(formData, "preferred_season"),
    preferred_occasion: nullableEnum(formData, "preferred_occasion"),
    preferred_projection: nullableEnum(formData, "preferred_projection"),
    preferred_longevity: textOf(formData, "preferred_longevity"),
    maximum_sprays: textOf(formData, "maximum_sprays"),
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values };
  }

  try {
    await apiClient.patch("/api/v1/me/preferences", parsed.data);
  } catch (error) {
    return failureFrom(error, values);
  }

  refreshMemberScreens();
  return { status: "success", message: "Preferences saved." };
}

// --- custom fragrances -------------------------------------------------

const customFragranceSchema = z.object({
  brand_name: z.string().trim().min(1, "Enter a brand").max(120),
  name: z.string().trim().min(1, "Enter a fragrance name").max(255),
  concentration: z.string().trim().min(1, "Enter a concentration").max(40),
  release_year: optionalNumber,
  description: optionalText,
  projection_level: z.enum(["intimate", "moderate", "strong"]).nullable(),
});

export async function createCustomFragrance(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const fields = [
    "brand_name",
    "name",
    "concentration",
    "release_year",
    "description",
    "projection_level",
  ];
  const values = echo(formData, fields);

  const parsed = customFragranceSchema.safeParse({
    brand_name: textOf(formData, "brand_name"),
    name: textOf(formData, "name"),
    concentration: textOf(formData, "concentration"),
    release_year: textOf(formData, "release_year"),
    description: textOf(formData, "description"),
    projection_level: nullableEnum(formData, "projection_level"),
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values };
  }

  try {
    await apiClient.post("/api/v1/fragrances", parsed.data);
  } catch (error) {
    return failureFrom(error, values);
  }

  refreshCollectionScreens();
  return { status: "success", message: "Custom fragrance added." };
}

// --- collection --------------------------------------------------------

const addToCollectionSchema = z.object({
  fragrance_id: z.string().uuid("Choose a fragrance"),
  ownership_type: z.enum(["bottle", "decant", "sample"]),
  status: z.enum(["owned", "wishlist", "finished", "sold"]),
  bottle_size_ml: optionalNumber,
  remaining_ml: optionalNumber,
  purchase_price: optionalAmount,
  purchase_date: optionalText,
  user_rating: optionalNumber,
});

export async function addToCollection(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const fields = [
    "fragrance_id",
    "ownership_type",
    "status",
    "bottle_size_ml",
    "remaining_ml",
    "purchase_price",
    "purchase_date",
    "user_rating",
  ];
  const values = echo(formData, fields);

  const parsed = addToCollectionSchema.safeParse({
    fragrance_id: textOf(formData, "fragrance_id"),
    ownership_type: textOf(formData, "ownership_type") || "bottle",
    status: textOf(formData, "status") || "owned",
    bottle_size_ml: textOf(formData, "bottle_size_ml"),
    remaining_ml: textOf(formData, "remaining_ml"),
    purchase_price: typedAmount(textOf(formData, "purchase_price")),
    purchase_date: textOf(formData, "purchase_date"),
    user_rating: textOf(formData, "user_rating"),
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values };
  }

  try {
    await apiClient.post("/api/v1/collection", parsed.data);
  } catch (error) {
    return failureFrom(error, values);
  }

  refreshCollectionScreens();
  return { status: "success", message: "Added to your collection." };
}

export async function addToWishlist(formData: FormData): Promise<void> {
  const fragranceId = textOf(formData, "fragrance_id");
  const parsed = z.string().uuid().safeParse(fragranceId);
  if (!parsed.success) return;
  await apiClient.post("/api/v1/collection", {
    fragrance_id: parsed.data,
    ownership_type: "sample",
    status: "wishlist",
    bottle_size_ml: null,
    remaining_ml: null,
    purchase_price: null,
    purchase_date: null,
    user_rating: null,
  });
  refreshCollectionScreens();
}

export async function searchCatalogPage(
  query: string,
  offset = 0,
): Promise<FragranceSummary[]> {
  const parameters = new URLSearchParams({
    q: query.trim(),
    limit: "25",
    offset: String(Math.max(offset, 0)),
    sort: "relevance",
  });
  return apiClient.get<FragranceSummary[]>(`/api/v1/fragrances?${parameters.toString()}`);
}

export async function getLayeringPair(
  firstId: string,
  secondId: string,
  mode: LayeringMode,
): Promise<LayeringSuggestion | null> {
  const identifiers = z.array(z.string().uuid()).length(2).safeParse([firstId, secondId]);
  if (!identifiers.success || firstId === secondId) return null;
  const parameters = new URLSearchParams({
    first_id: firstId,
    second_id: secondId,
    mode,
    limit: "1",
  });
  const results = await apiClient.get<LayeringSuggestion[]>(
    `/api/v1/layering/suggestions?${parameters.toString()}`,
  );
  return results[0] ?? null;
}

const updateCollectionSchema = z.object({
  ownership_type: z.enum(["bottle", "decant", "sample"]).optional(),
  status: z.enum(["owned", "wishlist", "finished", "sold"]).optional(),
  bottle_size_ml: optionalNumber.optional(),
  remaining_ml: optionalNumber,
  purchase_price: optionalAmount,
  user_rating: optionalNumber,
});

export async function updateCollectionItem(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const itemId = textOf(formData, "item_id");
  const fields = ["ownership_type", "status", "bottle_size_ml", "remaining_ml", "purchase_price", "user_rating"];
  const values = echo(formData, fields);

  if (!itemId) {
    return { status: "error", message: "That collection item could not be identified.", values };
  }

  const submitted: Record<string, unknown> = {};
  const ownership = textOf(formData, "ownership_type").trim();
  const status = textOf(formData, "status").trim();
  if (ownership) submitted.ownership_type = ownership;
  if (status) submitted.status = status;
  // Not every form that edits an item asks for its size.
  if (formData.has("bottle_size_ml")) submitted.bottle_size_ml = textOf(formData, "bottle_size_ml");
  submitted.remaining_ml = textOf(formData, "remaining_ml");
  submitted.purchase_price = typedAmount(textOf(formData, "purchase_price"));
  submitted.user_rating = textOf(formData, "user_rating");

  const parsed = updateCollectionSchema.safeParse(submitted);
  if (!parsed.success) {
    return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values };
  }

  try {
    await apiClient.patch(`/api/v1/collection/${itemId}`, parsed.data);
  } catch (error) {
    return failureFrom(error, values);
  }

  refreshCollectionScreens();
  return { status: "success", message: "Collection item updated." };
}

// --- wear logging ------------------------------------------------------

const wearLogSchema = z.object({
  collection_item_id: z.string().uuid("Choose an item from your collection"),
  worn_at: z.string().min(1, "Choose when you wore it"),
  sprays: optionalNumber,
  occasion: z
    .enum(["work", "casual", "date", "dinner", "party", "formal", "gym", "travel", "other"])
    .nullable(),
  setting: optionalText,
  notes: optionalText,
});

export async function logWear(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const fields = ["collection_item_id", "worn_at", "sprays", "occasion", "setting", "notes"];
  const values = echo(formData, fields);

  const submittedWornAt = textOf(formData, "worn_at").trim();
  // The browser resolves its local input to an explicit instant. Invalid
  // values go through field validation instead of throwing during conversion.
  const timestamp = submittedWornAt ? new Date(submittedWornAt) : null;
  const wornAtIso = timestamp && Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : "";

  const parsed = wearLogSchema.safeParse({
    collection_item_id: textOf(formData, "collection_item_id"),
    worn_at: wornAtIso,
    sprays: textOf(formData, "sprays"),
    occasion: nullableEnum(formData, "occasion"),
    setting: textOf(formData, "setting"),
    notes: textOf(formData, "notes"),
  });
  if (!parsed.success) {
    return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values };
  }

  try {
    await apiClient.post("/api/v1/wear-logs", parsed.data);
  } catch (error) {
    return failureFrom(error, values);
  }

  refreshCollectionScreens();
  return { status: "success", message: "Wear logged." };
}

// --- account deletion --------------------------------------------------

/**
 * Phase one of deletion.
 *
 * ScentIQ is marked pending first, then the Clerk identity is deleted. If Clerk
 * refuses, the pending mark is rolled back so the account stays usable rather
 * than being stranded. The signed `user.deleted` webhook removes the data.
 */
export async function deleteAccount(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const confirmation = textOf(formData, "confirmation").trim();
  if (confirmation.toLowerCase() !== "delete") {
    return {
      status: "error",
      fieldErrors: { confirmation: 'Type "delete" to confirm' },
      values: { confirmation },
    };
  }

  const { userId } = await auth();
  if (!userId) {
    return { status: "error", message: "Your session has expired. Sign in again to continue." };
  }

  try {
    await apiClient.post("/api/v1/me/deletion");
  } catch (error) {
    return failureFrom(error, { confirmation });
  }

  try {
    const clerk = await clerkClient();
    await clerk.users.deleteUser(userId);
  } catch {
    // Roll the pending mark back; without this the account would be unusable
    // but never actually deleted.
    try {
      await apiClient.post("/api/v1/me/deletion/cancel");
    } catch {
      // Reconciliation will pick this up if the rollback itself fails.
    }
    refreshMemberScreens();
    return {
      status: "error",
      message: "We could not complete the deletion. Nothing was removed — please try again.",
      values: { confirmation },
    };
  }

  refreshMemberScreens();
  return { status: "success", message: "Your account is being deleted." };
}

// --- calendar connections ----------------------------------------------

function refreshCalendarScreens(): void {
  revalidatePath("/settings");
  revalidatePath("/dashboard");
  revalidatePath("/week");
}

const identifier = z.string().uuid();

/** Saves member corrections independently of provider-supplied event data. */
export async function updateCalendarEvent(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = z.object({
    event_id: identifier,
    occasion: z.enum(["work", "casual", "formal", "date", "party", "gym", "travel", "dinner", "other"]),
    formality: z.enum(["formal", "smart", "casual", ""]),
    setting: z.enum(["indoor", "outdoor", "mixed", ""]),
  }).safeParse(echo(formData, ["event_id", "occasion", "formality", "setting"]));
  if (!parsed.success) {
    return { status: "error", message: "Check the event details and try again." };
  }
  const { event_id, occasion, formality, setting } = parsed.data;
  try {
    await apiClient.patch(`/api/v1/calendar/events/${event_id}`, {
      occasion, formality: formality || null, setting: setting || null,
    });
  } catch (error) {
    return failureFrom(error, {});
  }
  refreshCalendarScreens();
  return { status: "success", message: "Event details saved." };
}

export async function setCalendarSelected(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const connectionId = identifier.safeParse(textOf(formData, "connection_id"));
  const sourceId = identifier.safeParse(textOf(formData, "source_id"));
  if (!connectionId.success || !sourceId.success) {
    return { status: "error", message: "That calendar could not be identified." };
  }
  try {
    await apiClient.patch(
      `/api/v1/calendar/connections/${connectionId.data}/sources/${sourceId.data}`,
      { is_selected: textOf(formData, "is_selected") === "true" },
    );
  } catch (error) {
    return failureFrom(error, {});
  }
  refreshCalendarScreens();
  return { status: "success", message: "Calendar choices saved." };
}

export async function syncCalendarConnection(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const connectionId = identifier.safeParse(textOf(formData, "connection_id"));
  if (!connectionId.success) {
    return { status: "error", message: "That connection could not be identified." };
  }
  try {
    await apiClient.post(`/api/v1/calendar/connections/${connectionId.data}/sync`);
  } catch (error) {
    return failureFrom(error, {});
  }
  refreshCalendarScreens();
  return { status: "success", message: "Calendar synced." };
}

export async function disconnectCalendar(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const connectionId = identifier.safeParse(textOf(formData, "connection_id"));
  if (!connectionId.success) {
    return { status: "error", message: "That connection could not be identified." };
  }
  try {
    await apiClient.delete(`/api/v1/calendar/connections/${connectionId.data}`);
  } catch (error) {
    return failureFrom(error, {});
  }
  refreshCalendarScreens();
  return { status: "success", message: "Calendar disconnected and its events removed." };
}
