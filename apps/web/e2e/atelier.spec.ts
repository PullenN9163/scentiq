import { expect, test, type Page } from "@playwright/test";

/** Every Atelier fixture view. Each one must render with the Atelier tokens and fit the viewport. */
const views = [
  "landing-atelier", "sign-in-atelier", "sign-up-atelier", "waitlist-atelier",
  "today-atelier", "today-loading", "week-atelier", "collection-atelier", "blends",
  "discover-atelier", "discover-atelier-error", "discover-loading", "insights-atelier", "settings-atelier",
  "fragrance", "sheet", "ask", "agent-atelier", "blend",
] as const;
const widths = [390, 820, 1180, 1440] as const;
const themes = ["dark", "light"] as const;

/** The views worth a baseline screenshot at the phone and desktop widths. */
const snapshotViews = ["landing-atelier", "sign-in-atelier", "today-atelier", "collection-atelier", "blend"] as const;

async function expectFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

test.describe("Atelier views fit and use the Atelier tokens", () => {
  for (const view of views) {
    for (const theme of themes) {
      for (const width of widths) {
        test(`${view} fits ${width}px in ${theme}`, async ({ page }) => {
          const errors: string[] = [];
          page.on("pageerror", (error) => errors.push(error.message));
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ reducedMotion: "reduce" });
          await page.goto(`/?view=${view}&theme=${theme}`);
          await expect(page.locator("html")).toHaveAttribute("data-atelier", "true");
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
          await expectFits(page);
          expect(errors).toEqual([]);
        });
      }
    }
  }
});

/** iPad mini, 11-inch and 13-inch, held both ways. */
const tablets = [[744, 1133], [1133, 744], [834, 1210], [1210, 834], [1024, 1366], [1366, 1024]] as const;

test.describe("Public pages on iPad", () => {
  for (const view of ["landing-atelier", "sign-in-atelier", "sign-up-atelier", "waitlist-atelier"] as const) {
    for (const [width, height] of tablets) {
      test(`${view} fits an iPad at ${width} by ${height}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto(`/?view=${view}&theme=light`);
        await expectFits(page);
        // The first action must be on screen without scrolling.
        const action = view === "landing-atelier" ? page.getByRole("link", { name: "Request access" }).first() : page.getByRole("button", { name: "Continue", exact: true });
        await expect(action).toBeInViewport({ ratio: 1 });
      });
    }
  }
});

test.describe("Atelier baseline screenshots", () => {
  for (const view of snapshotViews) {
    for (const width of [390, 1440] as const) {
      test(`${view} at ${width}px matches its baseline`, async ({ page }) => {
        test.setTimeout(60000);
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.clock.install({ time: new Date("2026-10-13T16:00:00Z") });
        await page.goto(`/?view=${view}&theme=dark`);
        await expect(page.locator("html")).toHaveAttribute("data-atelier", "true");
        // The 3D bottle takes a moment to appear; a picture without it would prove nothing.
        if (view === "blend") await expect(page.locator("[data-bottle='ready']")).toBeVisible({ timeout: 30000 });
        // The home page is over 9,000 pixels tall, so comparing it takes longer than the default 5 seconds.
        await expect(page).toHaveScreenshot(`atelier-${view}-dark-${width}.png`, { fullPage: true, animations: "disabled", maxDiffPixelRatio: 0.005, timeout: 20000 });
      });
    }
  }
});
