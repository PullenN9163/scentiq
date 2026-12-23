// Captures the app screens on the public page from the browser fixtures.
// Start the fixtures first: node e2e/fixtures/server.mjs (in apps/web). Then, from apps/web:
//   node ../../scripts/renders/screens.mjs <output folder for PNGs> [screen names, or "share"]
// With no names it captures everything. Set BROWSER_CHANNEL=chrome to use an installed Chrome.
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");
const out = process.argv[2];
if (!out) throw new Error("Name an output folder");
const origin = `http://127.0.0.1:${process.env.FIXTURE_PORT || 3100}`;
const only = process.argv.slice(3);
const wanted = (name) => only.length === 0 || only.includes(name);

const SCREENS = {
  collection: "view=collection-atelier",
  week: "view=week-atelier",
  taste: "view=insights-atelier",
  blend: "view=blend&shell=atelier&a=d0000000-0000-4000-8000-000000000008&stack=d0000000-0000-4000-8000-000000000008,d0000000-0000-4000-8000-000000000000",
  discover: "view=discover-atelier",
};

// Phones get their own crop, scrolled to the part worth seeing.
const PHONE = { blend: { width: 600 }, collection: { scroll: 330 }, discover: { scroll: 250 }, taste: { scroll: 290 } };

// Desktop shots are all 1600 pixels wide. The studio needs a larger window to show its controls.
const DESKTOP = { blend: 1440 };

// Photos have loaded and, in the studio, the liquid has poured in and come to rest.
async function settled(page, name, pause) {
  await page.waitForFunction(() => [...document.images].every((image) => image.loading === "lazy" || image.complete));
  if (name === "blend") await page.waitForSelector('[data-bottle="ready"]', { timeout: 30_000 });
  await page.waitForTimeout(name === "blend" ? 7000 : pause);
}

const screens = Object.entries(SCREENS).filter(([name]) => wanted(name));
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
await Promise.all(["light", "dark"].map(async (theme) => {
  for (const [name, query] of screens) {
    const wide = DESKTOP[name] ?? 1280;
    const page = await browser.newPage({ viewport: { width: wide, height: Math.round(wide * 0.65) }, deviceScaleFactor: 1600 / wide, colorScheme: theme });
    await page.goto(`${origin}/?${query}&demo=1&theme=${theme}`, { waitUntil: "networkidle" });
    await settled(page, name, 1800);
    await page.screenshot({ path: path.join(out, `screen-${name}-${theme}.png`) });
    await page.close();
  }
  for (const [name, query] of screens) {
    const { width = 390, scroll = 0 } = PHONE[name] ?? {};
    const phone = await browser.newPage({ viewport: { width, height: Math.round(width * 540 / 390) }, deviceScaleFactor: 780 / width, colorScheme: theme });
    await phone.goto(`${origin}/?${query}&demo=1&theme=${theme}`, { waitUntil: "networkidle" });
    await phone.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), scroll);
    await settled(phone, name, 1500);
    await phone.screenshot({ path: path.join(out, `screen-${name}-${theme}-phone.png`) });
    await phone.close();
  }
}));

// The link preview is the top of the page itself, without its buttons.
if (wanted("share")) {
  const share = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
  await share.goto(`${origin}/?view=landing-atelier&theme=dark`, { waitUntil: "networkidle" });
  await share.addStyleTag({ content: "header nav, header a:not(:first-child), section:first-of-type a, [data-still] { visibility: hidden !important }" });
  await share.screenshot({ path: path.join(out, "share.png") });
}
await browser.close();
