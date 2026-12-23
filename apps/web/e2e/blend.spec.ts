import { expect, test, type Page } from "@playwright/test";

const DUSK = "&saved=aaaaaaaa-0000-4000-8000-000000000001";
const THREE = "&stack=11111111-1111-4111-8111-111111111111,44444444-4444-4444-8444-444444444444,55555555-5555-4555-8555-555555555555";

/** The 3D bottle has drawn and placed its pump. Without a GPU the first frame takes a while. */
async function drawn(page: Page) {
  await expect.poll(async () => (await page.getByTestId("pump").boundingBox())?.width ?? 0, { timeout: 25_000 }).toBeGreaterThanOrEqual(44);
}

async function open(page: Page, query = "") {
  await page.goto(`/?view=blend&theme=dark${query}`);
  await expect(page.getByRole("button", { name: "Spray preview" })).toBeVisible();
}

/** Notes every server action the studio calls from here on. */
async function watchActions(page: Page) {
  await page.evaluate(() => {
    const scope = globalThis as unknown as { __calls: string[]; __scentiqFixtures: Record<string, (...args: unknown[]) => Promise<unknown>> };
    scope.__calls = [];
    const actions = scope.__scentiqFixtures;
    for (const [name, action] of Object.entries(actions)) actions[name] = (...args) => { scope.__calls.push(name); return action(...args); };
  });
  return () => page.evaluate(() => (globalThis as unknown as { __calls: string[] }).__calls);
}

const status = (page: Page) => page.getByRole("button", { name: "Spray preview" });
/** How far down the page the pump's head is: it sinks as it is pressed. */
const headAt = async (page: Page) => (await page.getByTestId("pump").boundingBox())!.y;

// Two WebGL pages at once is as much as software rendering keeps up with.
test.describe.configure({ timeout: 60_000 });

test.describe("Blend Studio spray", () => {
  test("the pump and the button press the same atomizer, and nothing is saved or worn", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, DUSK);
    const calls = await watchActions(page);
    const pump = page.getByTestId("pump");
    await drawn(page);
    const rest = await headAt(page);
    const box = (await pump.boundingBox())!;

    // On the bottle: a quick tap, then a hold that survives the pointer slipping off.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(status(page)).toHaveAttribute("data-status", /tap|hold/);
    await page.mouse.up();
    await expect(status(page)).toHaveAttribute("data-status", "idle");
    await page.mouse.down();
    await expect(status(page)).toHaveAttribute("data-status", "hold");
    await page.mouse.move(box.x + 220, box.y + 160, { steps: 4 });
    await expect(status(page)).toHaveAttribute("data-status", "hold");
    expect(await headAt(page)).toBeGreaterThan(rest);
    await page.mouse.up();
    await expect(status(page)).toHaveAttribute("data-status", "idle");
    await expect.poll(async () => Math.abs((await headAt(page)) - rest)).toBeLessThan(0.6);

    // From the button, the pump on the bottle goes down too.
    await status(page).hover();
    await page.mouse.down();
    await expect(status(page)).toHaveAttribute("data-status", "hold");
    await expect.poll(() => headAt(page)).toBeGreaterThan(rest + 1);
    await page.mouse.up();
    await expect(status(page)).toHaveAttribute("data-status", "idle");
    expect(await calls()).toEqual([]);
  });

  test("keys tap and hold, and leaving the button or window lets go", async ({ page }) => {
    await open(page, DUSK);
    await drawn(page);
    await status(page).focus();
    for (const key of ["Space", "Enter"]) {
      await page.keyboard.down(key);
      await expect(status(page)).toHaveAttribute("data-status", "hold");
      await page.keyboard.up(key);
      await expect(status(page)).toHaveAttribute("data-status", "idle");
    }
    await page.keyboard.down("Space");
    await page.keyboard.press("Tab");
    await expect(status(page)).toHaveAttribute("data-status", "idle");
    await page.keyboard.up("Space");

    await status(page).hover();
    await page.mouse.down();
    await expect(status(page)).toHaveAttribute("data-status", "hold");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(status(page)).toHaveAttribute("data-status", "idle");
    // Coming back does not resume it.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(300);
    await expect(status(page)).toHaveAttribute("data-status", "idle");
    await page.mouse.up();
  });

  test("choosing a scent pours it in without spraying", async ({ page }) => {
    await open(page);
    await expect(status(page)).toBeDisabled();
    const seen: string[] = [];
    await page.exposeFunction("noteStatus", (value: string) => seen.push(value));
    await status(page).evaluate((button) => new MutationObserver(() => (window as unknown as { noteStatus(v: string): void }).noteStatus(button.getAttribute("data-status") ?? "")).observe(button, { attributes: true, attributeFilter: ["data-status"] }));
    await page.getByRole("button", { name: "Add Another 13" }).click();
    await page.getByRole("button", { name: "Add By the Fireplace" }).click();
    await expect(page.getByText("Strong fit", { exact: true })).toBeVisible();
    await expect(status(page)).toBeEnabled();
    expect(seen).toEqual([]);
  });

  test("draws the bottle flat, and answers quickly, on a computer without a graphics chip", async ({ page }) => {
    await page.addInitScript(() => {
      const real = WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getParameter = function (name) { return name === 0x9246 ? "ANGLE (Google, SwiftShader driver)" : real.call(this, name); };
    });
    await open(page, "&software");
    await expect(page.locator("canvas")).toHaveCount(0);
    const shelf = page.getByRole("list", { name: "Your shelf" }).getByRole("button");
    for (const index of [0, 1]) await shelf.nth(index).click();
    await expect(page.getByRole("button", { name: "Why it works" })).toBeVisible({ timeout: 3_000 });
  });

  test("works without WebGL, as a drawing with the same recipe and button", async ({ page }) => {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
        return kind.startsWith("webgl") ? null : (real as (...args: unknown[]) => unknown).call(this, kind, ...rest);
      } as typeof real;
    });
    await open(page, DUSK);
    await expect(page.locator("canvas")).toHaveCount(0);
    const drawing = page.locator("svg[data-spraying]");
    await expect(drawing).toBeVisible();
    await expect(page.getByTestId("flask-label")).toHaveText(/Amber\s*Dusk/);
    await expect(page.getByRole("list", { name: "Recipe, in application order" })).toContainText("2 sprays");
    await status(page).hover();
    await page.mouse.down();
    await expect(drawing).toHaveAttribute("data-spraying", "hold");
    await page.mouse.up();
    await expect(drawing).toHaveAttribute("data-spraying", "idle");
  });

  test("says what the spray is doing when motion is reduced, and the pump stays still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, DUSK);
    await drawn(page);
    const rest = await headAt(page);
    await status(page).hover();
    await page.mouse.down();
    await expect(page.getByRole("status").filter({ hasText: "Spraying continuously" })).toHaveCount(1);
    expect(Math.abs((await headAt(page)) - rest)).toBeLessThan(0.1);
    await page.mouse.up();
    await expect(page.getByRole("status").filter({ hasText: "Spray stopped" })).toHaveCount(1);
  });
});

test.describe("Blend Studio by touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("a held finger sprays, a second finger is ignored, and a cancelled touch lets go", async ({ page }) => {
    await open(page, DUSK);
    await drawn(page);
    const box = (await status(page).boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchEnd" | "touchCancel", points: { x: number; y: number; id: number }[]) => client.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    await touch("touchStart", [{ ...at, id: 1 }]);
    await expect(status(page)).toHaveAttribute("data-status", "hold");
    await touch("touchStart", [{ ...at, id: 1 }, { x: at.x + 8, y: at.y, id: 2 }]);
    await expect(status(page)).toHaveAttribute("data-status", "hold");
    await touch("touchCancel", []);
    await expect(status(page)).toHaveAttribute("data-status", "idle");
    await page.touchscreen.tap(at.x, at.y);
    await expect(status(page)).toHaveAttribute("data-status", "idle");
  });

  test("the shelf stays in reach over a long recipe, and everything can be scrolled clear of it", async ({ page }) => {
    await open(page, THREE);
    const shelf = page.getByRole("region", { name: "Shelf" });
    await expect(shelf).toBeInViewport({ ratio: 0.98 });
    const wear = page.getByRole("button", { name: "Save and wear" });
    await wear.focus();
    const covered = await wear.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.bottom - 4);
      return !button.contains(top);
    });
    expect(covered).toBe(false);
    await expect(shelf).toBeInViewport({ ratio: 0.98 });
  });
});

test.describe("Blend Studio recipe", () => {
  test("a fourth scent asks what to replace, and undo brings the old one back", async ({ page }) => {
    await open(page, THREE);
    const recipe = page.getByRole("list", { name: "Recipe, in application order" });
    await page.getByRole("button", { name: "Add Wood Sage & Sea Salt" }).click();
    const dialog = page.getByRole("dialog", { name: "Which one should it replace?" });
    await dialog.getByRole("button", { name: "Replace By the Fireplace" }).click();
    await expect(recipe).toContainText("Wood Sage & Sea Salt");
    await expect(recipe).not.toContainText("By the Fireplace");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(recipe).toContainText("By the Fireplace");
  });

  test("a scent dragged from the shelf to the bottle joins the blend", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const bottle = (await page.getByRole("button", { name: "Add Another 13" }).boundingBox())!;
    await page.mouse.move(bottle.x + 40, bottle.y + 40);
    await page.mouse.down();
    await page.mouse.move(340, 380, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Remove Another 13" })).toBeVisible();
    // Dropped anywhere else, it goes back.
    const second = (await page.getByRole("button", { name: "Add By the Fireplace" }).boundingBox())!;
    await page.mouse.move(second.x + 40, second.y + 40);
    await page.mouse.down();
    await page.mouse.move(1100, 420, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Add By the Fireplace" })).toBeVisible();
  });

  test("a pair's whole recipe shows above the shelf on a phone with its browser bars", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await open(page, DUSK);
    const shelf = (await page.getByRole("region", { name: "Shelf" }).boundingBox())!;
    const second = (await page.getByRole("button", { name: /out of the blend$/ }).nth(1).boundingBox())!;
    expect(second.y + second.height).toBeLessThanOrEqual(shelf.y);
  });

  for (const [name, width, height] of [["phone", 390, 844], ["short phone", 375, 600], ["narrow phone", 360, 740], ["smallest phone", 320, 640], ["phone with browser bars", 390, 664], ["upright tablet", 768, 1024], ["wide tablet", 1024, 768], ["desktop", 1440, 900]] as const) {
    test(`the bottle, pump and controls fit a ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, THREE);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const pump = page.getByTestId("pump");
      await drawn(page);
      const [head, stage, button, title] = await Promise.all([pump.boundingBox(), page.locator("canvas").first().boundingBox(), status(page).boundingBox(), page.getByRole("heading", { level: 2 }).boundingBox()]);
      // The touch target may reach past the drawn head, but its middle is on the stage.
      expect(head!.y + head!.height / 2).toBeGreaterThan(stage!.y);
      expect(button!.height).toBeGreaterThanOrEqual(44);
      // The button never covers the pump, and on one column the title starts below the stage.
      expect(button!.x > head!.x + head!.width || button!.y > head!.y + head!.height).toBe(true);
      // Nor the glass: the body reaches about a fifth of the stage height either side of the pump.
      expect(button!.x).toBeGreaterThanOrEqual(head!.x + head!.width / 2 + stage!.height * 0.2);
      if (width < 900) expect(title!.y).toBeGreaterThanOrEqual(stage!.y + stage!.height - 1);
    });
  }
});

test.describe("Blend Studio presets", () => {
  const recipe = (page: Page) => page.getByRole("list", { name: "Recipe, in application order" });
  /** Presets sit beside the recipe on a large screen and in the Tune sheet elsewhere. */
  async function choose(page: Page, name: string) {
    const tune = page.getByRole("button", { name: "Tune" });
    if (await tune.isVisible()) await tune.click();
    await page.getByRole("group", { name: "Make it" }).filter({ visible: true }).getByRole("button", { name, exact: true }).click();
  }

  for (const [name, width, height] of [["phone", 390, 844], ["upright tablet", 820, 1180], ["wide tablet", 1180, 820], ["desktop", 1440, 900]] as const) {
    test(`a preset swaps an unlocked bottle and undo brings it back on a ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, THREE);
      const lock = page.getByRole("button", { name: "Lock By the Fireplace" });
      const box = (await lock.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      await lock.click();
      await expect(lock).toHaveAttribute("aria-pressed", "true");
      await choose(page, "Fresher");
      await expect(page.getByText(/Fresher went from 13 to 84/).filter({ visible: true }).first()).toBeVisible();
      if (await page.getByRole("dialog", { name: "Tune" }).isVisible()) await page.keyboard.press("Escape");
      await expect(recipe(page)).toContainText("By the Fireplace");
      await expect(recipe(page)).not.toContainText("Silver Mountain Water");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(recipe(page)).toContainText("Silver Mountain Water");
    });

    test(`why it works fits a ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, `${THREE}&goal=fresher`);
      await page.getByRole("button", { name: "Why it works" }).click();
      const dialog = page.getByRole("dialog", { name: "Why it works" });
      for (const heading of ["What Fresher changed", "What each one brings", "From opening to drydown", "What connects them", "What might clash", "How the score adds up", "Sources"]) {
        const title = dialog.getByRole("heading", { name: heading });
        await title.scrollIntoViewIfNeeded();
        await expect(title).toBeInViewport();
      }
      const spill = await dialog.evaluate((panel) => [...panel.querySelectorAll("section *")].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right + 1).length);
      expect(spill).toBe(0);
    });
  }

  test("why it works keeps still when motion is reduced, and older saved blends keep their reasons", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, `${THREE}&goal=fresher`);
    await page.getByRole("button", { name: "Why it works" }).click();
    const dialog = page.getByRole("dialog", { name: "Why it works" });
    await expect(dialog.getByRole("heading", { name: "Sources" })).toBeAttached();
    expect(await dialog.evaluate((panel) => [...panel.querySelectorAll("section *")].filter((node) => getComputedStyle(node).animationName !== "none").length)).toBe(0);
    await open(page, DUSK);
    await page.getByRole("button", { name: "Why it works" }).click();
    await expect(dialog.getByRole("heading", { name: "Why they fit" })).toBeVisible();
  });
});
