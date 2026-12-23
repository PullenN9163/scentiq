/** "House: Fragrance" as a file name. */
export const slugOf = (name: string): string => name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
