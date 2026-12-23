# Atelier interface

Atelier is the redesigned interface for ScentIQ. Its one idea is that the scent supplies the color: the interface stays warm and neutral, and each fragrance brings a color from its dominant accord. Atelier is available in light and dark appearances, and it is turned on with a single configuration value. The existing interface remains the default and is unchanged while the flag is off.

## Turning Atelier on

Set `SCENTIQ_ATELIER_UI_ENABLED` to `true` (any letter case) in the web app's environment. Any other value, or no value, keeps the current interface.

The flag is read on the server with `isAtelierEnabled()` in `lib/atelier-flag.ts`. When it is on:

- The root layout sets `data-atelier="true"` on `<html>`. The Atelier tokens apply only under that attribute.
- The public landing page, sign-in and sign-up pages render their Atelier versions.
- The signed-in pages render the Atelier shell and the Atelier views.
- Clerk's appearance uses the Atelier values in `features/auth/clerk-appearance.ts`.

Each signed-in page checks the flag on its own, so a page that has not been converted keeps the existing view.

## Tokens

Atelier tokens are defined in two files under `apps/web/app/`:

- `atelier.css` holds the color, shadow, spacing, radius and font-family tokens. Light values sit on `html[data-atelier]`. Dark values apply to `html[data-atelier][data-theme="dark"]` and to any nested element with `data-theme="dark"`. The Blend studio and the dark sections of the public pages use the nested form to stay dark in either appearance.
- `atelier-base.css` holds the base page styles, the type scale (`at-display-xl`, `at-title`, `at-body`, `at-overline` and the other `at-` classes), the page gutter, focus rings and the reduced-motion rules.

The two type faces, Fraunces for display and Figtree for text, are variable files in `apps/web/app/fonts`, loaded through `next/font/local` in the root layout with `display: swap`. A build never asks Google Fonts for them. The extended files, for accented letters beyond Western Europe's, are fetched only when a page shows one.

Components use the tokens by name, for example `var(--ink)`, `var(--surface)` and `var(--accord-woody-field)`. Do not hard-code colors in Atelier components.

## Components

Shared Atelier components live in `apps/web/components/atelier/`. Import them from `@/components/atelier`:

- `Plate` stands the real bottle, cut out of its background, on a light plate tinted with the fragrance's accord color. Where only a photo with a background exists, multiply blending makes its white take the plate's color. Without either, the plate shows an unbranded bottle with the name on its label. See `scripts/cutouts/README.md`.
- `FragranceCard` and `FragranceRow` present a fragrance in a grid or a list. Every fragrance in the interface uses one of these two.
- `Button`, `Chip`, `SegmentedControl`, `Field`, `TextInput`, `Select`, `Stepper`, `Switch` and `TextArea` are the controls.
- `Sheet` is the one bottom sheet, dialog or side panel. It moves between a bottom sheet on phones, a centered sheet on tablets and a side panel on desktop. It traps focus, closes on Escape and returns focus to the element that opened it.
- The Blend studio's presets re-make the blend through `tuneLayerStack`. Each recipe row has a lock, and "Why it works" draws only numbers the score used (see `docs/architecture/layering-intelligence.md`).
- `Vial` shows a saved blend and is reused by the Collection and the Blend studio.
- `AccordStrip` shows the accord mix of a fragrance or collection.
- `StandingBottle` is the same picture without a plate, with its foot on whatever is under it.
- `Ledge` is the stone shelf bottles stand on, with `LedgeSpot`, `LedgeBottle`, `LedgeStand` and `LedgeSign` for each place. `days` keeps it to one row that scrolls sideways on narrow pages. Collection, Today, Week and Your taste use it. A spot must not create a stacking context, or its stone covers the bottles beside it.
- `Rail` is a titled row of cards that runs off the page.
- `AtelierEmpty` and `AtelierError` are the states inside a page. `AtelierEmptyPage`, `AtelierErrorPage` and `AtelierUnavailable` fill one. Pass `art` to `AtelierEmpty` to stand an empty bottle beside the words.
- `AtelierToaster` shows short confirmations.

The shell lives in `apps/web/components/atelier-shell/`. It renders the top bar on tablet and desktop, the floating dock on phones, the account menu and the Ask field. The Blend studio uses a studio mode with no top bar or dock.

## Public pages

The landing page lives in `features/landing/`. It is a server component; the hero (`shelf-scene.tsx`), the demo (`live-demo.tsx`), the audience rows and the Scentinel conversation are client components.

- **The hero is relit, not animated.** Six renders of the same shelf, one per light, are added together in a small WebGL shader. The pointer or a tap chooses the lit bottle; left alone, the light walks the shelf.
- **The demo runs in the browser.** `demo-scoring.ts` is a small port of the wear-v2 rules in `apps/api/src/scentiq_api/services/wear_scoring.py`. Change both together. It makes no requests and saves nothing.
- **The sample shelf is one generated file**, `demo-shelf-data.ts`. Notes, accords, ratings and votes are real catalog data. Wear history is invented, and the page says so. To feature a different collection, follow `scripts/renders/README.md`.
- **Images** are served from `apps/web/public/landing/`. Use WebP or PNG: other file types may be sent to sign-in by `proxy.ts`.

Shared effects live in `components/atmosphere/`:

- `Scene` is the room behind a page: two photographs of a plaster wall whose leaf shadows sway, washed with an accord's color, with mist in front. Put it first inside a positioned parent. `quiet` steps it back for pages being read.
- `MistCanvas` is the drifting mist, and `GlintField` draws light along the edge of any element marked `data-glint`.
- `Reveal` brings content in with a short rise. `Tilt` leans a card towards a mouse.

Use one background canvas and one other canvas at most on a screen. The rooms, the orb and the shelf are rendered by `scripts/renders/`.

The assistant is called **Scentinel** wherever members see it. Routes, event names and the `agent` and `ask` folders keep their original names.

## Scentinel

`features/ask/` holds one conversation, used by the side panel and by the full page at `/agent`. `AskProvider` keeps it, so it survives closing the panel and moving between pages.

- `use-ask-thread.ts` sends questions, reads the stream, and opens, renames and deletes saved chats. Trying again or editing a question replaces that message and everything after it.
- `markdown.tsx` builds elements from the few marks Scentinel writes. It never renders HTML, and shows links as plain words.
- `ask-results.tsx` turns tool results into cards. The first fragrance shown also colors the room.
- `orb.tsx` is the glass sphere: a photograph whose liquid a small shader moves. Without WebGL, or with reduced effects, the photograph is shown as it is.
- The address holds the open chat (`/agent?chat=<id>`), so a reload returns to it.

Answers drawn from member or catalog data show "What I checked". Answers with no lookup say they are general knowledge. What is stored, and for how long, is in `docs/architecture/fragrance-advisor.md`.

## Accord mapping

`apps/web/lib/accord.ts` turns a fragrance into one of eleven accord keys: woody, fresh, amber, floral, green, citrus, spicy, musk, gourmand, aquatic and neutral.

- `accordFor(fragrance)` reads the first of the fragrance's top accords. If there is none, it reads the olfactory family. If neither matches, the result is `neutral`.
- `accordFromLabel(label)` matches a single label, case-insensitively, through a keyword table. The table maps words such as "cedar" to woody, "rose" to floral and "vanilla" to gourmand. Labels that match no keyword fall back to `neutral`.
- `accordVars(key)` returns the CSS custom properties for a key: the field color, the deep color and the chart color. Apply it as an inline style on a plate, hero, vial or chart segment.

The keyword table is a starting list and is covered by unit tests in `lib/accord.test.ts`. Add a keyword there when a real accord shows up as neutral.

## Motion

Motion follows a small set of rules:

- Single-element states, such as hover, pressed and focus, use CSS transitions.
- Exit animations, shared-element transitions, drags and springs use Motion. Motion tokens live in `apps/web/lib/motion.ts`.
- Signature motion in the signed-in app belongs to the Blend studio (mist, liquid and bloom), Scentinel (the room and the orb), the moment a wear is logged, and the new pick on Today. The Today bloom opens the accord color outward from the bottle over about 600 milliseconds. It plays once when the day's first pick appears and again whenever "Not today" or "Not for me" brings a new pick.
- The public pages have the relit shelf, mist behind the hero, Scentinel and sign-in, and the edge glint. Every canvas stops when it leaves the screen.
- Reduced motion is honored everywhere. With the system setting for reduced motion, or with the "Reduce effects" setting turned on in Settings, movement, mist, liquid and bloom are removed and content appears in place. `effectsReduced()` in `components/atelier/mist.ts` checks both.

## Layout

- Phones (under 700px) use a header with the wordmark, Ask and the account menu, and a floating dock at the bottom. Content keeps clear of the dock.
- Tablets in portrait (700 to 1099px) use a top bar, and Ask is a button. Sheets are centered.
- Tablets in landscape and desktops (1100px and up) use a top bar with the Ask field. The fragrance sheet is a right-hand panel.
- Fragrance grids use `repeat(auto-fill, minmax(168px, 1fr))`, so the column count follows the width.
- Interactive controls are at least 44 by 44 pixels. Every control is reachable by keyboard, and focus is shown with a 2 pixel accent ring.

## Fixture views

The fixture server renders Atelier views with stub data and no sign-in. Start it from `apps/web`:

```sh
node e2e/fixtures/server.mjs
```

It serves `http://127.0.0.1:3100/?view=<name>&theme=<light|dark>`. Atelier views are:

| View | Screen |
| --- | --- |
| `landing-atelier` | Public landing page |
| `sign-in-atelier`, `sign-up-atelier` | Sign-in and sign-up layout (the Clerk form is replaced by a stub) |
| `today-atelier`, `today-loading` | Today, with its loading state |
| `week-atelier` | Week |
| `collection-atelier`, `blends` | Collection, and its Blends segment |
| `discover-atelier`, `discover-atelier-error`, `discover-loading` | Discover, with its error and loading states |
| `insights-atelier` | Your taste |
| `settings-atelier` | Settings |
| `fragrance` | The fragrance sheet and full page |
| `sheet` | Sheet primitives |
| `ask` | Scentinel in the side panel. Takes the options below. |
| `agent-atelier` | Scentinel at full size. Options: `chat=1`, `chats=none`, `fast`, `error`, `general`, `down` |
| `blend` | Blend studio. Options: `few`, `empty`, `error`, `nosaved`, `a=`, `stack=`, `saved=`, `mode=`, `goal=` |
| `primitives` | Component gallery |

Add `nothing` or `unavailable` to any page view to see a whole empty page or one that did not load. `settings-atelier` takes `section=`.

Add `demo=1` to `collection-atelier`, `week-atelier`, `insights-atelier`, `discover-atelier`, `agent-atelier`, `ask` or `blend` to fill it with the public page's sample shelf.

Add `shell=atelier` to any page view to render it inside the Atelier shell.

## Verification

Run these from the repository root before merging Atelier changes:

```sh
pnpm lint:web
pnpm typecheck:web
pnpm test:web
pnpm build
```

The visual suite in `apps/web/e2e/atelier.spec.ts` checks each Atelier view at 390, 820, 1180 and 1440 pixels in both appearances. It confirms that the page does not scroll horizontally, that the Atelier tokens are active and that no page error occurs. It checks the public pages at iPad mini, 11-inch and 13-inch sizes in both orientations. It also takes baseline screenshots of the main screens. Run it with the visual configuration:

```sh
pnpm --filter @scentiq/web test:visual --update-snapshots
pnpm --filter @scentiq/web test:visual
```

As with the other visual suites, baselines are local verification artifacts and are not committed.
