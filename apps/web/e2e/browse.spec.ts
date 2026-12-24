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
  const stretched = ["::before", "::after"].some((part) => { const reach = getComputedStyle(target, part); return reach.content !== "none" && reach.position === "absolute"; });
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

test.describe("Week", () => {
  test("opens a day from the shelf by click and by arrow key", async ({ page }) => {
    const found = problems(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/?view=week-atelier");
    const days = page.getByRole("listbox", { name: "Days" }).getByRole("option");
    await expect(days).toHaveCount(7);
    const name = page.getByTestId("recommendation-hero").getByRole("heading").first();
    const before = await name.textContent();
    await days.nth(1).click();
    await expect(days.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(name).not.toHaveText(before!);
    await page.keyboard.press("ArrowRight");
    await expect(days.nth(2)).toHaveAttribute("aria-selected", "true");
    expect(found).toEqual([]);
  });
});

test.describe("Your taste", () => {
  test("names an accord as the ring or its list is pointed at, and lists its bottles", async ({ page }) => {
    const found = problems(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/?view=insights-atelier");
    const profile = page.getByRole("region", { name: "Accord profile" });
    const fresh = profile.getByRole("button", { name: /^Fresh/ });
    await fresh.hover();
    await expect(fresh).toHaveAttribute("aria-pressed", "true");
    for (const name of ["What you reach for", "Overlooked", "Season coverage"]) await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    await fresh.click();
    await expect(page.getByRole("dialog", { name: "Fresh on your shelf" })).toBeVisible();
    expect(found).toEqual([]);
  });
});

test.describe("Prices", () => {
  test("Discover names the shop with the lowest price", async ({ page }) => {
    await page.goto("/?view=discover-atelier&prices");
    await expect(page.getByTestId("discover-hero")).toContainText("From $38 for 100 ml at FragranceNet");
    await expect(cards(page).filter({ hasText: /From \$[\d.]+ for [\d.]+ ml at \w/ }).first()).toBeVisible();
  });

  test("a fragrance lists its shops by size, lowest first", async ({ page }) => {
    await page.goto("/?view=fragrance");
    const section = page.getByRole("region", { name: /^Where to buy/ });
    const shops = section.getByRole("listitem");
    await expect(shops.first()).toContainText("FragranceNet");
    await expect(shops).toHaveCount(6);
    await section.getByRole("button", { name: "Show all 7 shops" }).click();
    await expect(shops).toHaveCount(7);
    await section.getByRole("button", { name: "50 ml" }).click();
    await expect(shops).toHaveCount(1);
    await page.goto("/?view=fragrance&sparse");
    await expect(page.getByText("No current price found.")).toBeVisible();
  });

  test("Your taste shows costs before any wear is logged, and keeps a price that did not save", async ({ page }) => {
    const found = problems(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?view=insights-atelier&nowears");
    const costs = page.getByRole("region", { name: "What your shelf cost" });
    await expect(costs).toContainText("6 bottles, 3 estimated");
    await expect(page.getByText(/per wear|a wear/i)).toHaveCount(0);
    await costs.getByRole("button", { name: /^Add what you paid for/ }).first().click();
    const sheet = page.getByRole("dialog");
    await sheet.getByLabel("What you paid, in US dollars").fill("180");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet.getByRole("alert")).toBeVisible();
    await expect(sheet.getByLabel("What you paid, in US dollars")).toHaveValue("180");
    expect(found).toEqual([]);
  });
});

test.describe("Settings", () => {
  test("a phone goes from the list into a section and back", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?view=settings-atelier");
    await page.getByRole("button", { name: "Appearance" }).click();
    await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  });
});

for (const view of ["collection-atelier", "discover-atelier", "fragrance", "today-atelier", "week-atelier", "insights-atelier", "settings-atelier", "settings-atelier&section=taste", "settings-atelier&section=appearance", "insights-atelier&nothing", "discover-atelier&prices", "fragrance&sparse", "week-atelier&unavailable"]) {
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
