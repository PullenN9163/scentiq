// Captures the app screens on the public page from the browser fixtures.
// Start the fixtures first: node e2e/fixtures/server.mjs (in apps/web). Then, from apps/web:
//   node ../../scripts/renders/screens.mjs <output folder for PNGs>
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");
const out = process.argv[2];
if (!out) throw new Error("Name an output folder");

const SCREENS = {
  collection: "view=collection-atelier",
  week: "view=week-atelier",
  taste: "view=insights-atelier",
  blend: "view=blend&shell=atelier&a=d0000000-0000-4000-8000-000000000008&stack=d0000000-0000-4000-8000-000000000008,d0000000-0000-4000-8000-000000000000",
  discover: "view=discover-atelier",
};

// Phones get their own crop, scrolled to the part worth seeing.
const PHONE = { blend: { width: 600 }, collection: { scroll: 330 }, discover: { scroll: 250 } };

const browser = await chromium.launch();
await Promise.all(["light", "dark"].map(async (theme) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 832 }, deviceScaleFactor: 1.25, colorScheme: theme });
  for (const [name, query] of Object.entries(SCREENS)) {
    await page.goto(`http://127.0.0.1:3100/?${query}&demo=1&theme=${theme}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    await page.screenshot({ path: path.join(out, `screen-${name}-${theme}.png`) });
  }
  await page.close();
  for (const [name, query] of Object.entries(SCREENS)) {
    const { width = 390, scroll = 0 } = PHONE[name] ?? {};
    const phone = await browser.newPage({ viewport: { width, height: Math.round(width * 540 / 390) }, deviceScaleFactor: 780 / width, colorScheme: theme });
    await phone.goto(`http://127.0.0.1:3100/?${query}&demo=1&theme=${theme}`, { waitUntil: "networkidle" });
    await phone.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), scroll);
    await phone.waitForTimeout(1500);
    await phone.screenshot({ path: path.join(out, `screen-${name}-${theme}-phone.png`) });
    await phone.close();
  }
}));

// The link preview is the top of the page itself, without its buttons.
const share = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
await share.goto("http://127.0.0.1:3100/?view=landing-atelier&theme=dark", { waitUntil: "networkidle" });
await share.addStyleTag({ content: "header nav, header a:not(:first-child), section:first-of-type a, [data-still] { visibility: hidden !important }" });
await share.screenshot({ path: path.join(out, "share.png") });
await browser.close();
