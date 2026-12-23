/**
 * Turns bottle designs into triangles and label art for `render.py`.
 *
 *   node scripts/bottles/build.mjs OUT FONTS [--houses] [slug ...]
 *
 * With `--houses` it builds the unbranded bottles every other fragrance gets, with blank labels.
 *
 * FONTS holds one .ttf for each kind of lettering in `spec.ts`, named after it. See README.md.
 * Needs Node 24 or later and the Playwright browser that the web app's tests use.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { pieces } from "../../apps/web/features/bottle/solid.ts";
import { HOUSE_SHAPES, LIQUIDS, houseBottle } from "../../apps/web/features/bottle/generated.ts";
import { slugOf } from "./slug.ts";

const houses = process.argv.includes("--houses");
const [out, fonts, ...wanted] = process.argv.slice(2).filter((argument) => argument !== "--houses");
if (!out || !fonts) throw new Error("Usage: build.mjs OUT FONTS [slug ...]");
mkdirSync(out, { recursive: true });
const DESIGNS = houses
  ? Object.fromEntries(HOUSE_SHAPES.flatMap((shape) => [
      ...Object.keys(LIQUIDS).map((accord) => [`${shape} ${accord}`, houseBottle(shape, accord)]),
      // The glass alone, which shows above the liquid in a bottle that has been used.
      [`${shape} empty`, { ...houseBottle(shape, "neutral"), liquid: undefined }],
    ]))
  : (await import("./designs/index.ts")).DESIGNS;

const FAMILIES = ["serif", "didone", "sans", "wide", "condensed", "bold", "script", "slab", "type", "arabic"];
const WEIGHTS = { wide: 600 };
const { chromium } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("@playwright/test");
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
const page = await browser.newPage();
const source = stripTypeScriptTypes(readFileSync(new URL("../../apps/web/features/bottle/art.ts", import.meta.url), "utf8"));
await page.setContent("<canvas></canvas>");
await page.addScriptTag({ type: "module", content: `${source}\nwindow.drawArt = drawArt;` });
await page.evaluate(async (faces) => {
  for (const [name, data] of faces) {
    const face = new FontFace(`art-${name}`, `url(data:font/ttf;base64,${data})`, { weight: "100 900" });
    document.fonts.add(await face.load());
  }
}, FAMILIES.map((name) => [name, readFileSync(join(fonts, `${name}.ttf`)).toString("base64")]));
await page.waitForFunction(() => "drawArt" in window);
const faces = Object.fromEntries(FAMILIES.map((name) => [name, `${WEIGHTS[name] ?? 500} {size} "art-${name}"`]));

const names = Object.keys(DESIGNS).filter((name) => !wanted.length || wanted.includes(slugOf(name)));
for (const name of names) {
  const slug = slugOf(name);
  const spec = DESIGNS[name];
  const art = { ink: null, foil: null };
  if (spec.art?.length) {
    for (const kind of ["ink", "foil"]) {
      if (kind === "foil" && !spec.art.some((each) => each.foil)) continue;
      const data = await page.evaluate(([bottle, families, foil]) => {
        const canvas = document.querySelector("canvas");
        window.drawArt(canvas, bottle, families, 16, foil);
        return canvas.toDataURL("image/png");
      }, [spec, faces, kind === "foil"]);
      art[kind] = `${slug}.${kind}.png`;
      writeFileSync(join(out, art[kind]), Buffer.from(data.split(",")[1], "base64"));
    }
  }
  writeFileSync(join(out, `${slug}.json`), JSON.stringify({ name, slug, spec, art, pieces: pieces(spec) }));
}
await browser.close();
console.log(`${names.length} bottles`);
