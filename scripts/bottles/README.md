# Bottles

Fragrances nobody has a picture of get one of ScentIQ's own unbranded bottles. The house picks the glass and the leading accord picks the liquid. Each shape is written down once, in millimetres, in `house.ts`, and rendered to the pictures in `apps/web/public/bottles`. How real bottles are pictured is in `scripts/cutouts`.

None of these tools are project dependencies. Rendering needs Blender's Python module; packing needs numpy and Pillow:

```sh
uv venv -p 3.13 .venv-renders
uv pip install -p .venv-renders bpy==5.1.2 numpy pillow
```

Keep meshes and PNG output out of the repository.

## Steps

`FONTS` is a folder with one `.ttf` for each kind of lettering in `spec.ts`, named after it (`serif.ttf`, `script.ttf` and so on).

1. **Build** triangles and label art. Needs Node 24 or later. Leave the names out to build everything. It also prints each picture's measurements, which `apps/web/features/bottle/house.ts` keeps.

   ```sh
   node scripts/bottles/build.mjs MESHES FONTS [slug ...]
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
