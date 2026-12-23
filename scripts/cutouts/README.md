# Bottle pictures

Every fragrance is shown as its real bottle, cut out of its background and standing on the shelf or plate. In order of preference the app shows:

1. the member's own photo
2. a cut-out ScentIQ made and keeps in private storage (`fragrances.cutout_code`)
3. the cut-out the catalog site keeps beside each of its photos, in 375 and 750 pixel widths (`apps/web/lib/cutout.ts`)
4. on plates only, the catalog photo with its background
5. an unbranded bottle with the name on its label (`scripts/bottles`)

All cut-outs share a 3:4 frame. Most bottles stand 96.8% of the way down it. Wide ones float in the middle, so the shelf needs to know where each one stands (`fragrances.cutout_foot`).

These tools are not project dependencies. They need Python 3.13 or later and Pillow 11.3 or later. Keep their output out of the repository.

## Steps

1. **Measure** where every catalog bottle stands. It reads each small picture once, best-known fragrances first, at no more than 10 a second, so the whole catalog takes about four hours. It stops if the site turns it away, and carries on from where it stopped when run again.

   ```sh
   python scripts/cutouts/measure.py datasets/raw/fragrantica_full_kaggle.zip edges.jsonl
   ```

2. **Pack** the catalog:

   ```sh
   python scripts/cutouts/pack.py edges.jsonl catalog.json
   ```

3. **Upload** it as `cutouts/catalog.json` in the custom image container. Upload any pictures it names first, under `cutouts/<code>/375.webp` and `750.webp`. A changed picture needs a new code, because browsers keep each one for a year.

## Loading

The API reads the catalog from private storage when it starts and makes the database match it. It logs `cutouts_loaded` with the counts, or `cutouts_load_failed`, which leaves everything as it was. After uploading a new catalog, restart the API or deploy.

`python -m scentiq_api.load_cutouts` runs after the migrations on every deploy and prints which owned or wishlisted fragrances have no picture, never whose they are. Given a file, it loads that file, for work on a local database.

## Taking pictures down

Remove an entry from the catalog, upload it again and restart the API to stop showing one stored picture. Each entry records the page its photo came from. Set `NEXT_PUBLIC_CATALOG_REMOTE_IMAGES` to `false` to stop showing every catalog photo and cut-out at once; members' own photos stay.
