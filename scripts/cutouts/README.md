# Bottle pictures

Every fragrance is shown as its real bottle, cut out of its background and standing on the shelf or plate. In order of preference the app shows:

1. the member's own photo
2. the picture named by `fragrances.cutout_code`: a cut-out ScentIQ made and keeps in private storage, or, for `catalog-<number>`, the catalog site's cut-out of the same fragrance listed under another entry
3. the cut-out the catalog site keeps beside each of its photos, in 375 and 750 pixel widths (`apps/web/lib/cutout.ts`)
4. on plates only, the catalog photo with its background
5. an unbranded bottle with the name on its label (`scripts/bottles`)

All cut-outs share a 3:4 frame. Most bottles stand 96.8% of the way down it. Wide ones float in the middle, so the shelf needs to know where each one stands (`fragrances.cutout_foot`).

These tools are not project dependencies. They need Python 3.13 or later and Pillow 11.3 or later. `cut.py` also needs NumPy and SciPy, and ONNX Runtime when given a model. `pair.py` uses the API's own packages, so run it with the API's Python. Keep their output out of the repository.

## Steps

1. **Measure** where every catalog bottle stands. It reads each small picture once, best-known fragrances first, at no more than 10 a second, so the whole catalog takes about four hours. It stops if the site turns it away, and carries on from where it stopped when run again.

   ```sh
   python scripts/cutouts/measure.py datasets/raw/fragrantica_full_kaggle.zip edges.jsonl
   ```

2. **Pair** fragrances that have no picture with the same fragrance under another entry. The house and name must agree, the years must be at most three apart, and the strength must agree too, or be the only one sold under that name. The rest that have a shop photo go in `photos.jsonl`.

   ```sh
   apps/api/.venv/Scripts/python -X utf8 scripts/cutouts/pair.py datasets pairs.jsonl photos.jsonl
   ```

3. **Find** photos of the rest. The price search already pays for them, so this adds nothing to its cost. See `docs/runbooks/shop-prices.md` for the account and the spending limit. The first command searches only for fragrances with no picture; the second lists the photos that matching shops showed.

   ```sh
   uv run --directory apps/api python -m scentiq_api.prices refresh --limit 300 --without-picture
   uv run --directory apps/api python -m scentiq_api.prices photos > found.jsonl
   ```

   Finish the steps below for the pairs and shop photos first and load that catalog, or the search also pays for fragrances that have a pair or a cut waiting.

4. **Cut** the bottles out. Run it once for each list of photos, into the same folder. Photos on white are traced, which keeps clear glass whole. Others need `--model` and a [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) model in ONNX form, which is slower and can tear clear glass.

   ```sh
   python scripts/cutouts/cut.py photos.jsonl cuts
   ```

5. **Look** at every bottle before it is used. A wrong or ragged bottle is worse than a plain one.

   ```sh
   python scripts/cutouts/sheet.py cuts sheets
   python scripts/cutouts/sheet.py cuts sheets-doubtful --doubtful
   ```

   `sheets/codes.txt` has the code for each number on the sheets. Put the code of each one to leave out in `cuts/rejected.txt`. When a photo shows two bottles, or a box beside the bottle, name the part to keep in `cuts/windows.txt` and run `cut.py` again. `cut.py` explains the format.

6. **Measure** the few pairs that are not in the catalog file, by running step 1 again with `--pairs pairs.jsonl`. A pair whose picture was not measured is left out.

7. **Pack** the catalog. The pictures to upload go in a `cutouts` folder beside it. Always give it both the pairs and the cuts: loading a catalog takes away every picture it does not name.

   ```sh
   python scripts/cutouts/pack.py edges.jsonl out/catalog.json --pairs pairs.jsonl --cuts cuts
   ```

8. **Upload** it as `cutouts/catalog.json` in the custom image container. Upload any pictures it names first, under `cutouts/<code>/375.webp` and `750.webp`. A changed picture needs a new code, because browsers keep each one for a year.

## Loading

The API reads the catalog from private storage when it starts and makes the database match it. It logs `cutouts_loaded` with the counts, or `cutouts_load_failed`, which leaves everything as it was. After uploading a new catalog, restart the API or deploy.

`python -m scentiq_api.load_cutouts` runs after the migrations on every deploy and prints which owned or wishlisted fragrances have no picture, never whose they are. Given a file, it loads that file, for work on a local database.

## Taking pictures down

To take down one stored picture, put its code in `cuts/rejected.txt`, pack and upload the catalog again, delete `cutouts/<code>/` from storage, then restart the API and the web app, which both keep pictures in memory. A browser that already has the picture can keep it for up to a year, but nothing will ask for it. Each entry records the page its photo came from. Set the GitHub variable `CATALOG_PICTURES_ENABLED` to `false` and deploy to stop showing every catalog photo and cut-out at once; members' own photos stay.
