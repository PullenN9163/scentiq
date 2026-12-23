import { expect, test, type Page } from "@playwright/test";

import { houseBottle } from "../features/bottle/generated";

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const stage = (page: Page) => page.getByTestId("bottle-stage");
const alive = (page: Page) => expect(stage(page)).toHaveAttribute("data-live", "true", { timeout: 25_000 });
const picture = (page: Page) => stage(page).locator("canvas").screenshot();

/** Answers for one matched bottle, in place of the private picture route. */
async function serve(page: Page, code: string, design = true) {
  await page.route(`**/api/bottles/${code}/*`, (route) => {
    if (route.request().url().endsWith("/design")) return design ? route.fulfill({ json: { spec: houseBottle("flask", "floral", "Matched", "House") } }) : route.fulfill({ status: 404, body: "" });
    return route.fulfill({ contentType: "image/png", body: PIXEL });
  });
}

test.describe.configure({ timeout: 60_000 });

test.describe("3D bottle", () => {
  test("a matched bottle comes alive, and turns by drag and by button", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await serve(page, "matched-1a2b3c4d");
    await page.goto("/?view=fragrance&bottle=matched-1a2b3c4d");
    await alive(page);
    await expect(stage(page)).toContainText("sizes are estimates");

    const front = await picture(page);
    const box = (await stage(page).locator("canvas").boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 90, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await picture(page)).equals(front)).toBe(false);

    // Back to the front, then on by a button.
    await page.mouse.dblclick(x, y);
    await expect.poll(async () => (await picture(page)).equals(front)).toBe(true);
    await page.getByRole("button", { name: "Turn the bottle right" }).click();
    await expect.poll(async () => (await picture(page)).equals(front)).toBe(false);
    expect(problems).toEqual([]);
  });

  test("holds still under reduced motion and sways otherwise", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/?view=fragrance&nophoto");
    await alive(page);
    const resting = await picture(page);
    await page.waitForTimeout(900);
    expect((await picture(page)).equals(resting)).toBe(true);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.reload();
    await alive(page);
    const before = await picture(page);
    await page.waitForTimeout(1500);
    expect((await picture(page)).equals(before)).toBe(false);
  });

  test("an unmatched photo stays until the 3D bottle is asked for, and gives its graphics memory back after", async ({ page }) => {
    await page.goto("/?view=fragrance");
    await expect(stage(page).locator("canvas")).toHaveCount(0);
    await page.getByRole("button", { name: "3D bottle" }).click();
    await alive(page);
    await expect(stage(page)).toContainText("unbranded ScentIQ bottle");
    const context = await stage(page).locator("canvas").evaluateHandle((canvas: HTMLCanvasElement) => canvas.getContext("webgl2")!);
    await page.getByRole("button", { name: "Photo" }).click();
    await expect(stage(page).locator("canvas")).toHaveCount(0);
    await expect.poll(() => context.evaluate((gl) => gl.isContextLost()), { timeout: 10_000 }).toBe(true);
  });

  test("a design that cannot be loaded leaves the picture in place", async ({ page }) => {
    await serve(page, "missing-1a2b3c4d", false);
    await page.goto("/?view=fragrance&bottle=missing-1a2b3c4d");
    await expect(stage(page).locator("img").first()).toBeVisible();
    await page.waitForTimeout(500);
    await expect(stage(page).locator("canvas")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Turn the bottle/ })).toHaveCount(0);
  });

  for (const [width, height] of [[390, 844], [820, 1180], [1180, 820], [1440, 900]] as const) {
    test(`fits at ${width} px, with a picture for a fragrance that has none`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/?view=fragrance&nophoto");
      const still = stage(page).getByTestId("plate-fallback").locator("img");
      await expect.poll(() => still.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
      await alive(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      for (const name of ["Turn the bottle left", "Turn the bottle right"]) {
        const box = (await page.getByRole("button", { name }).boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
    });
  }
});
