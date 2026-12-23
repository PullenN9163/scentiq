import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

const BOTTLE = readFileSync(new URL("../public/bottles/slab-amber.webp", import.meta.url));

/** Stands in for the catalog site, so the tests do not depend on it. Returns what was asked for. */
async function serve(page: Page, answers = true): Promise<string[]> {
  const asked: string[] = [];
  await page.route("https://fimgs.net/**", (route) => {
    asked.push(route.request().url());
    return answers ? route.fulfill({ contentType: "image/webp", body: BOTTLE }) : route.fulfill({ status: 404, body: "" });
  });
  return asked;
}

test.describe.configure({ timeout: 60_000 });

test.describe("Cut-out bottles", () => {
  test("a fragrance shows its bottle still, with nothing to turn", async ({ page }) => {
    const asked = await serve(page);
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.goto("/?view=fragrance&cutouts");
    const stage = page.getByTestId("bottle-stage");
    await expect(stage.locator("[data-shows]")).toHaveAttribute("data-shows", "cutout");
    await expect.poll(() => stage.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(stage.locator("canvas")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Turn the bottle|3D/ })).toHaveCount(0);
    expect(asked.every((url) => url.includes("/perfume-thumbs/dark-375x500."))).toBe(true);
  });

  test("every bottle's foot meets the stone, however its picture is framed", async ({ page }) => {
    await serve(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/?view=collection-atelier&cutouts");
    const bottles = page.locator("[data-shows='cutout']");
    expect(await bottles.count()).toBeGreaterThan(5);
    const gaps = await bottles.evaluateAll((all) => all.map((bottle) => {
      const foot = Number(getComputedStyle(bottle).getPropertyValue("--foot"));
      const box = bottle.getBoundingClientRect();
      return { foot, gap: Math.abs(bottle.parentElement!.getBoundingClientRect().bottom - (box.top + box.height * foot)) };
    }));
    for (const { gap } of gaps) expect(gap).toBeLessThan(1);
    expect(new Set(gaps.map(({ foot }) => foot)).size).toBeGreaterThan(1);
  });

  test("the bottle a page is about stands on the floor of its alcove", async ({ page }) => {
    await serve(page);
    for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      for (const query of ["view=fragrance&cutouts", "view=fragrance&nophoto"]) {
        await page.goto(`/?${query}`);
        const plate = page.getByTestId("bottle-stage").locator("[data-shows]");
        await expect(plate).toBeVisible();
        const above = await plate.evaluate((niche) => {
          const frame = (niche.querySelector(":scope > img") ?? niche.querySelector("img")!).getBoundingClientRect();
          const floor = niche.getBoundingClientRect();
          return (floor.bottom - (frame.top + frame.height * Number(getComputedStyle(niche).getPropertyValue("--foot")))) / floor.height;
        });
        expect(above).toBeGreaterThan(0.04);
        expect(above).toBeLessThan(0.08);
      }
    }
  });

  test("a picture that cannot be loaded gives way to a labeled bottle", async ({ page }) => {
    await serve(page, false);
    await page.goto("/?view=fragrance&cutouts");
    await expect(page.getByTestId("bottle-stage").getByTestId("plate-fallback")).toBeVisible();
  });

  for (const view of ["collection-atelier", "discover-atelier", "today-atelier", "week-atelier", "insights-atelier", "fragrance"]) {
    test(`${view} fits every width with cut-outs`, async ({ page }) => {
      await serve(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const [width, height] of [[390, 844], [820, 1180], [1180, 820], [1440, 900]] as const) {
        await page.setViewportSize({ width, height });
        await page.goto(`/?view=${view}&cutouts`);
        await expect(page.locator("[data-shows='cutout'] img, img[data-shows='cutout'], [data-shows='cutout']").first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      }
    });
  }
});
