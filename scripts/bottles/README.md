# Bottles

Every bottle in the app is written down once, in millimetres, as a `BottleSpec` (`apps/web/features/bottle/spec.ts`). The same record makes the live 3D bottle, the ray-traced picture and the label.

- **Matched** bottles follow a real one. Their proportions are judged from photos and marked `estimated`; `measured` is only for published sizes. Lettering uses open fonts that look alike.
- **House** bottles are ScentIQ's own, unbranded. Every other fragrance gets one: the house picks the glass, the leading accord picks the liquid (`apps/web/features/bottle/generated.ts`).

None of these tools are project dependencies. Rendering needs Blender's Python module; packing needs numpy and Pillow:

```sh
uv venv -p 3.13 .venv-renders
uv pip install -p .venv-renders bpy==5.1.2 numpy pillow
```

Keep meshes, PNG output, matched pictures and the matched designs (`scripts/bottles/designs/`) out of the repository. Only the house bottles and their pictures are committed, and `--houses` builds those without the designs.

## Steps

`FONTS` is a folder with one `.ttf` for each kind of lettering in `spec.ts`, named after it (`serif.ttf`, `script.ttf` and so on).

1. **Build** triangles and label art. Needs Node 24 or later. Leave the names out to build everything. `--houses` also builds each house bottle standing empty, which the app shows through to when a bottle is part used.

   ```sh
   node scripts/bottles/build.mjs MESHES FONTS [--houses] [slug ...]
   ```

   The Blend Studio's bottle has its own script. It writes the bottle with two liquids, so step 3 can work out a mask that lets the app pour any color.

   ```sh
   node scripts/bottles/blend.mjs MESHES
   ```

2. **Render** cut-out pictures. Up-to-date pictures are skipped unless you name them. Add `--samples 16 --height 440` for a draft in seconds.

   ```sh
   .venv-renders/bin/python scripts/bottles/render.py MESHES PICTURES [slug ...] --samples 40 --height 800
   ```

3. **House pictures** go to the web app:

   ```sh
   .venv-renders/bin/python scripts/bottles/houses.py PICTURES apps/web/public/bottles
   ```

4. **Matched pictures** go to private storage, under `bottles/` in the custom image container:

   ```sh
   .venv-renders/bin/python scripts/bottles/bundle.py MESHES PICTURES LINKS OUT
   ```

   Each bottle's code ends in a digest of its design, so a changed bottle gets new addresses and browsers can keep pictures for good. Upload the `bottles/` folder first and `bottles.json` last, as `bottles/catalog.json`, so the catalog never names a picture that is not there.

## Loading

The API reads `bottles/catalog.json` from private storage when it starts, makes `fragrance_bottles` match it and links fragrances by catalog record. It logs `bottles_loaded` with the counts, or `bottles_load_failed`, which leaves the stored bottles as they are. After uploading a new catalog, restart the API or deploy.

`python -m scentiq_api.load_bottles` runs after the migrations on every deploy and prints which owned fragrances still lack a bottle, never whose they are. Given a file, it loads that file, for work on a local database.

## Switching replicas off

Set the `BOTTLE_REPLICAS_ENABLED` variable to `false` and deploy. Pages go back to photos and house bottles, and the picture route answers 404. Nothing is deleted.
