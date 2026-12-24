# Shop prices

Fragrance pages, Discover and Your taste show what US shops ask for a bottle, in US dollars. The prices come from Google Shopping through [DataForSEO](https://dataforseo.com/pricing/merchant/google-shopping-api), at $0.001 a search with up to 40 listings. Nothing is searched, and nothing is spent, until an owner turns it on.

## What counts as a price

A listing counts only when the house, name and concentration all match. Testers, gift sets, samples, used bottles and resale sites are left out, and so is a price far below the others for the same size. A fragrance with no listing left says "No current price found". Prices disappear from the app 180 days after they were last seen.

Members' own custom fragrances are never searched for.

## Order and spending

Each run collects finished searches first, then posts new ones in this order:

1. Fragrances on a shelf or wishlist, weekly
2. Fragrances someone opened whose price is over 30 days old
3. The 5,000 most popular, monthly
4. Fragrances never searched for
5. The rest, oldest first

`PRICE_MONTHLY_BUDGET_USD` is reserved in the database before a search is posted, so a run that stops halfway cannot spend it twice. $15 a month pays for about 15,000 searches, so a fragrance nobody opens may wait a year or more for its next check. One search for every fragrance costs about $176.

## Turn it on in Azure

1. Create a DataForSEO account and add credit.
2. Store `login:password` in Key Vault as `price-search-credentials`.
3. In the GitHub `development` environment, set:

   | Name | Kind | Value |
   | --- | --- | --- |
   | `PRICE_SEARCH_CREDENTIALS_SECRET_URI` | Secret | Key Vault URI of `price-search-credentials` |
   | `PRICES_ENABLED` | Variable | `true` |
   | `PRICE_MONTHLY_BUDGET_USD` | Variable | A whole number from 0 to 250. The default is 15 |

4. Deploy. The `scentiq-prices-dev-eus` job runs nightly at 07:17 UTC and posts at most 500 searches.

## Try it first

With a database that holds the catalog and both `PRICE_` settings in the environment:

```shell
uv run --directory apps/api python -m scentiq_api.prices refresh --limit 300 --wait-minutes 20
```

Compare about 50 of the prices with the shops' own pages before paying for a full pass. Running the command again is safe: only one run works at a time.

## Bottle pictures

Each offer also keeps the address of the shop's photo. The app never shows it. `scripts/cutouts` uses it to make a picture of a bottle that has none, and `--without-picture` limits a run to those fragrances. See `scripts/cutouts/README.md`.

## Turn it off

Set `PRICE_MONTHLY_BUDGET_USD` to `0` and deploy to stop spending. Setting `PRICES_ENABLED` to `false` stops Bicep from managing the job but does not delete one that already exists, so also delete `scentiq-prices-dev-eus` if the schedule itself must stop. Prices already found stay until they expire.
