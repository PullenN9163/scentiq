import {DiscoverAtelier} from "@/features/discover-atelier/discover-atelier";
import {CUTOUTS} from "./cutouts";
import type {DiscoveryResult,DiscoveryShelves,FragranceSummary} from "@/types/api";

const HOUSES = ["Maison Verre", "Atelier Nord", "Rue Sauvage", "Officina Alba", "Casa Lumen", "Harbour & Pine", "Nocturne", "Belle Rive"];
const NAMES = ["Salt Garden", "Ember Hour", "White Fig", "Cedar Letter", "Vanille Fumée", "Blue Tide", "Rose Encre", "Tonka Noir", "Neroli Sun", "Moss & Rain", "Oud Velours", "Pear Silk", "Iris Papier", "Smoked Tea"];
const ACCORDS = [["Aquatic", "Salty", "Fresh"], ["Amber", "Smoky", "Warm spicy"], ["Green", "Woody", "Lactonic"], ["Woody", "Earthy", "Aromatic"], ["Vanilla", "Smoky", "Amber"], ["Marine", "Citrus"], ["Rose", "Powdery", "Green"], ["Sweet", "Vanilla", "Almond"], ["Citrus", "White floral"], ["Mossy", "Earthy"], ["Oud", "Leather", "Warm spicy"], ["Fruity", "Musky"], ["Iris", "Powdery", "Woody"], ["Smoky", "Woody", "Green"]];

/** Invented fragrances, enough to fill shelves, with no photos so they show ScentIQ's own bottles. */
export function manyFragrances(base: FragranceSummary, count: number, from = 0): FragranceSummary[] {
  return Array.from({length: count}, (_, index) => {
    const at = index + from;
    const house = HOUSES[(at * 3) % HOUSES.length];
    return {...base, id: `dddddddd-0000-4000-8000-${String(at).padStart(12, "0")}`, name: NAMES[at % NAMES.length] + (at >= NAMES.length ? ` ${Math.floor(at / NAMES.length) + 1}` : ""), brand: {...base.brand, id: `house-${house}`, name: house, slug: house.toLowerCase().replace(/[^a-z]+/g, "-")}, top_accords: ACCORDS[at % ACCORDS.length], olfactory_family: null, image_url: null, rating_average: 3.8 + (at % 9) / 10, rating_count: 900 + at * 377, longevity_score: 3 + (at % 6), projection_level: (["intimate", "moderate", "strong"] as const)[at % 3]};
  });
}

export function shelvesFixture(shelf: FragranceSummary[]): DiscoveryShelves {
  const many = manyFragrances(shelf[0], 40, 20);
  const moods = [["cozy", "Cozy nights in", "Vanilla, amber and warm spice"], ["clean", "Clean and airy", "Soft musk, water and fresh air"], ["sun", "Sun on skin", "Coconut, salt and white flowers"], ["dark", "After dark", "Leather, oud and smoke"], ["garden", "Through the garden", "Rose, violet and green stems"], ["dessert", "Dessert first", "Caramel, cacao, coffee and almond"], ["woods", "Into the woods", "Cedar, moss and damp earth"], ["morning", "Bright mornings", "Citrus, ginger and herbs"]];
  return {
    like: [{owned: shelf[1], items: many.slice(0, 10)}],
    moods: moods.map(([key, title, blurb], index) => ({key, title, blurb, items: many.slice(index * 3, index * 3 + 10)})),
    houses: HOUSES.map((name, index) => ({name, slug: name.toLowerCase().replace(/[^a-z]+/g, "-"), fragrances: 12 + index * 31, cover: many[index]})),
    notes: ["Bergamot", "Vanilla", "Sandalwood", "Jasmine", "Tonka bean", "Pink pepper", "Orange blossom", "Vetiver", "Rose", "Cardamom", "Oakmoss", "Iris", "Saffron", "Fig", "Neroli", "Leather", "Black currant", "Incense"].map((name) => ({name, slug: name.toLowerCase().replaceAll(" ", "-")})),
  };
}

export function discoverFixture(shelf: FragranceSummary[], params: URLSearchParams) {
  const priced = (many: FragranceSummary[]) => params.has("prices") ? many.map((fragrance, index) => index % 4 === 3 ? fragrance : {...fragrance, price_from: (38 + index * 17.5).toFixed(2), price_from_shop: ["FragranceNet", "Jomashop", "Saks Fifth Avenue"][index % 3], price_from_ml: [100, 50, 7.5][index % 3]}) : many;
  const pictured = (many: FragranceSummary[]) => params.has("cutouts") ? many.map((fragrance, index) => ({...fragrance, ...CUTOUTS[index % CUTOUTS.length]})) : many;
  const suggested = [...(params.has("photos") ? shelf : []), ...priced(pictured(manyFragrances(shelf[0], 30)))];
  const results: DiscoveryResult[] = suggested.map((fragrance, index) => ({fragrance, taste_match: Math.max(.1, .85 - index * .03), collection_expansion: .3 + (index % 5) * .1, redundancy_risk: .2, score: 1 - index * .02, reasons: index === 0 ? ["Adds a fresh, airy side to your woody shelf"] : []}));
  return <DiscoverAtelier results={params.has("empty") ? [] : results} shelves={params.has("empty") ? undefined : shelvesFixture(shelf)} wishlistIds={[suggested[7].id]} query={params.get("q") ?? ""} catalogResults={params.get("q") ? suggested.slice(2, 16) : []}/>;
}
