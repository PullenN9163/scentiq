/** Catalog records whose cut-outs differ most: tall, narrow, square, and wide ones that stand higher up. */
export const CUTOUTS = [[9828], [14982, .892], [410], [5294, .924], [39681], [25324], [1018], [31861], [23184, .788]].map(([record, foot]) => ({image_url: `https://fimgs.net/mdimg/perfume/375x500.${record}.jpg`, cutout_foot: foot ?? null}));
