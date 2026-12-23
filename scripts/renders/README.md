# Public page images

Everything in `apps/web/public/landing/` is made by the scripts in this folder. The bottles are original models, not brand photography. Bottle shapes are generic and carry the ScentIQ name.

None of these tools are project dependencies. Rendering needs Blender's Python module; exporting needs numpy and Pillow.

```sh
uv venv -p 3.13 .venv-renders
uv pip install -p .venv-renders bpy==5.1.2 numpy pillow
```

Keep `.venv-renders` and the PNG output out of the repository. Only the WebP files are committed.

## Steps

1. **Render** to PNG. Pass a Fraunces `.ttf` with `--font` for the lettering.

   ```sh
   .venv-renders/bin/python scripts/renders/bottles.py OUT --font Fraunces.ttf --samples 64 \
     hero:0 hero:1 hero:2 hero:3 hero:4 hero:5 set:philosykos pack:philosykos
   ```

   A full-size shot takes a few minutes on four cores. Add `--scale 0.3 --samples 12` for a draft in seconds.

2. **Export** to WebP.

   ```sh
   .venv-renders/bin/python scripts/renders/export.py OUT apps/web/public/landing
   ```

3. **Recapture the app screens** if the bottles, the sample shelf or those screens changed. The packs must be exported first, because the screens show them.

   ```sh
   cd apps/web
   node e2e/fixtures/server.mjs &
   node ../../scripts/renders/screens.mjs OUT
   ```

   Name screens after `OUT` to capture only those, for example `screens.mjs OUT blend`. Set `BROWSER_CHANNEL=chrome` to use an installed Chrome, and `FIXTURE_PORT` on both commands if port 3100 is taken.

   Then run the export again.

## What each image is

| Files | Used by |
| --- | --- |
| `hero-0` to `hero-5`, `hero-phone-*` | The shelf. 0 is the unlit room; 1 to 5 are the same shot with one bottle lit. The page adds them together to move the light. |
| `hero-still`, `hero-lit` | The first paint, the fallback without WebGL, and the closing band |
| `set-<slug>-600`, `set-<slug>-1200` | Demo and audience photography |
| `pack-<slug>` | White-background shots that sit on accord-tinted plates |
| `screen-<name>-<light or dark>`, and `-phone` | App screens, captured from the browser fixtures |
| `auth-sign-in`, `auth-sign-up` | Beside the Clerk forms |
| `scentinel` | The Scentinel section |
| `scentinel-orb`, `scentinel-mark` | The sphere cut out of that photo: Scentinel itself, in the app |
| `room-<day or night>-<a or b>`, and `-960` | The empty room behind the app's pages. The a and b frames differ only in how the leaves hang |
| `ledge-<day or night>` | The stone shelf bottles stand on in Collection. Render `ledge:day` and `ledge:night`; the export mirrors it so it repeats without a seam |
| `share.png` | Link previews |

## Changing the shelf

Edit `SHELF` in `demo_shelf.py` and `BOTTLES` in `bottles.py`, then run `demo_shelf.py` (its header has the command). It writes `features/landing/demo-shelf-data.ts` with the real notes, accords, ratings and votes from the catalog dataset. Wear history is invented, and the page says so. Add the liquid color to `LIQUIDS` in `features/landing/demo-shelf.ts`, then follow the three steps above.
