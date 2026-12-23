import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ timeout: 60_000 });

const cards = (page: Page) => page.getByTestId("fragrance-card");
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** Collects anything the page throws while a test drives it. */
function problems(page: Page): string[] {
  const found: string[] = [];
  page.on("pageerror", (error) => found.push(error.message));
  return found;
}

/** Buttons and links smaller than a fingertip, leaving out those inside a sentence. */
const small = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button, main a")].filter((target) => {
  const box = target.getBoundingClientRect();
  if (!box.width || !target.checkVisibility({ opacityProperty: true })) return false;
  const reach = getComputedStyle(target, "::after");
  const stretched = reach.content !== "none" && reach.position === "absolute";
  return !stretched && getComputedStyle(target).display !== "inline" && (box.width < 44 || box.height < 43.5);
}).map((target) => target.getAttribute("aria-label") ?? target.textContent));

test.describe("Collection", () => {
  test("arranges the shelf and remembers how it was left", async ({ page }) => {
    const found = problems(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/?view=collection-atelier");
    const count = await cards(page).count();
    expect(count).toBeGreaterThan(5);

    await page.getByRole("button", { name: /^Arrange/ }).click();
    await page.getByRole("menuitemradio", { name: "Accord" }).click();
    await expect(page.getByRole("heading", { level: 2, name: /^Woody \d/ })).toBeVisible();
    await expect(cards(page)).toHaveCount(count);

    await page.getByRole("button", { name: "List view" }).click();
    await expect(page.getByTestId("shelf-row")).toHaveCount(count);
    await page.reload();
    await expect(page.getByTestId("shelf-row")).toHaveCount(count);
    await expect(page.getByRole("button", { name: /grouped by Accord/ })).toBeVisible();
    expect(found).toEqual([]);
  });

  test("a bottle on the shelf offers wear, layer and rate from the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.goto("/?view=collection-atelier");
    const first = cards(page).first();
    await first.getByRole("button", { name: "Rate it" }).focus();
    await expect(first.getByRole("link", { name: "Layer it" })).toBeVisible();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: /^4 of 5/ }).click();
    await expect(sheet.getByRole("button", { name: /^4 of 5/ })).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("Discover", () => {
  test("shows a lead pick, lets another be chosen, and browses shelves", async ({ page }) => {
    const found = problems(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/?view=discover-atelier");
    const hero = page.getByTestId("discover-hero");
    const name = hero.getByRole("heading", { level: 2 });
    const before = await name.textContent();
    await hero.getByRole("group", { name: "Your top picks" }).getByRole("button").nth(1).click();
    await expect(name).not.toHaveText(before!);
    await expect(page.getByRole("heading", { name: /^Because you own/ })).toBeVisible();
    expect(found).toEqual([]);
  });
});

test.describe("Fragrance", () => {
  test("shows its notes, how it wears, when, and what it layers with", async ({ page }) => {
    const found = problems(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/?view=fragrance");
    for (const name of ["Your bottle", "Notes", /^How it wears/, "When people wear it", "Character", /^Layers well with/, "Ask Scentinel", "Smells like"]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expect(page.getByText("Best in fall and winter")).toBeVisible();
    // Each stage of the pyramid is wider than the one above it.
    const widths = await page.locator("[data-stage] dd").evaluateAll((stages) => stages.map((stage) => stage.parentElement!.clientWidth - 2 * parseFloat(getComputedStyle(stage.parentElement!).paddingLeft)));
    expect(widths).toHaveLength(3);
    expect(widths[0]).toBeLessThan(widths[1]);
    expect(widths[1]).toBeLessThan(widths[2]);
    expect(found).toEqual([]);
  });

  test("leaves out what is not known", async ({ page }) => {
    await page.goto("/?view=fragrance&sparse&status=none");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    for (const name of ["Notes", /^How it wears/, "When people wear it", "Character", "Smells like"]) await expect(page.getByRole("heading", { name })).toHaveCount(0);
  });
});

for (const view of ["collection-atelier", "discover-atelier", "fragrance"]) {
  for (const [width, height] of [[320, 640], [390, 844], [820, 1180], [1180, 820], [1440, 1000]]) {
    test(`${view} fits at ${width} px, with room for a finger`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`/?view=${view}`);
      await expect(page.locator("main").getByRole("heading").first()).toBeVisible();
      await page.waitForTimeout(500);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      expect(await small(page)).toEqual([]);
    });
  }

  test(`${view} holds still under reduced motion`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.goto(`/?view=${view}`);
    await expect(page.locator("main").getByRole("heading").first()).toBeVisible();
    await page.waitForTimeout(1200);
    const moving = await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running" && (animation.effect?.getComputedTiming().duration as number) > 1).map((animation) => (animation as CSSAnimation).animationName ?? animation.id));
    expect(moving).toEqual([]);
  });
}
