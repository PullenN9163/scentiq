# Layering intelligence

Blend Studio, Today, My Week and Scentinel use `LayeringService` to suggest, score and re-make blends of two or three owned fragrances. The engine is `layering-v5`. It is deterministic: the same bottles, settings and history always give the same answer, and the language model never scores or reorders blends.

| Part | File |
| --- | --- |
| Scent facets and profiles | `services/scent_facets.py` |
| Arithmetic: fit, sprays, presets, scores, search | `services/blend_model.py` |
| Published combinations and own ratings | `services/layering_pairings.py`, `data/layering_pairs.csv` |
| Scoring with taste, and the explanation | `services/layer_stack_scoring.py` |
| Suggestions, tuning, saving and wearing | `services/layering.py` |
| Spray zones | `services/layering_composition.py` |
| What was learned from the catalog | `data/layering_model.json` |

## What it is based on, and what it is not

- **Scent facets.** Notes and accords map to 45 facets such as citrus, sea salt or dry cedar, for the opening, heart and drydown. Facets found in most perfumes count for less.
- **How perfumes are composed.** From 127,748 catalog formulas, the model learns which facets share a formula more or less often than chance. This is evidence of what perfumers combine. It is not a measure of how two finished perfumes smell on skin.
- **Mixing.** Facet shares are averaged by intensity, which grows more slowly than the number of sprays (exponent 0.6). Published odor-mixture studies found that intensity-weighted averages predict how a mixture is perceived.
- **Seasons and time of day.** Those presets are learned from wearers' votes. From scent alone, held-out correlation with the votes is 0.72 to 0.78.
- **Published combinations.** `layering_pairs.csv` lists 78 pairs, each with the page it came from. They raise a score and are cited. They are never used for learning.
- **Ratings are not used.** Facet pairings explained none of the difference in catalog ratings on held-out fragrances.

Scores do not describe chemical compatibility, skin safety, exact longevity or guaranteed performance.

## Score

1. **Fit** has four parts. *Harmony* is how the two scents' facets are combined in catalog formulas. *Likeness* is how much they share. *Wear* is how closely their seasons agree. *Balance* is how close their strengths are. Harmony and likeness are ranks against random catalog pairs. For three scents, each part is half the weakest pair and half the average, so one good pair cannot hide a poor one.
2. **How adventurous** weighs those parts. Safe favors harmony and likeness, Contrast favors difference, and Experimental favors facets that are rarely combined. Balanced wants harmony with some overlap. Near copies, and several strong scents together, lose points.
3. **A preset** counts for 60% when one is chosen. It ranks how far the blend leans the preset's way.
4. **Calibration.** The result becomes a rank among random catalog blends with the same size and settings. 50 is typical and 90 beats nine in ten.
5. **Personal layer.** A published combination closes up to 30% of the gap to 100. Taste moves a score by at most 8 points. Little recorded information pulls it toward 50. The member's own ratings of that exact blend then pull it their way, with the engine counting as two ratings.

Scores stay between 1 and 99 before own ratings. Verdicts start at 80 (Strong fit), 55 (Promising blend) and 30 (Bold experiment), with Tricky balance below. Less than 65% of the information recorded always gives "Needs a wear test".

## Presets change the blend

`POST /stacks/tune` re-makes a blend from the member's shelf:

- Locked bottles stay. With none locked, the first bottle stays.
- The others change only for a better blend, and never for one that leans away from the preset.
- With every bottle locked, only sprays and placement change, and `best_swap` names the one replacement that would help most.
- `alternatives` holds up to four other blends for the same preset.

The studio keeps up to 20 changes to undo, along with the reading each blend had. Undo therefore restores a saved blend's original score without a new request.

## Explanation

`analysis` on a suggestion holds the numbers the score used: what each bottle contributes, the facets of each phase, connections and clashes with their ratio to chance, the preset before and after, the fit measures, sources, and confidence. Confidence says how much is recorded about the bottles. It is separate from the score. `analysis` is missing on blends saved before v5, and the studio then shows the reasons saved with them.

## Application guidance

The total starts at five sprays, four with one strong scent and three with two. Softer and intimate presets use fewer, and more projection adds one. Safe and the fresh presets stay at four or fewer. The member's own maximum always applies. The split that best serves the preset wins, as long as every scent can still be smelled. Stronger, longer-lasting scents go on first. A maximum below the number of bottles cannot support one spray each: suggestions leave those sizes out, and explicit requests return `spray_budget_too_low`.

## How accurate it is

Run `scripts/layering/check_model.py` to repeat these checks. Results when v5 was built:

- **Published pairs against random pairs: a modest result.** The chance that a published pair outranks a random one is 0.54 against popular fragrances and 0.53 against the same bottles shuffled, in Balanced. Safe scores 0.56 on both. A coin toss is 0.50, and the margin of error includes it. The earlier engine scored 0.57 and 0.54 with some of those answers built in. No version predicts editors' choices well.
- **Presets:** on 60 random 12-bottle shelves, scent presets moved the blend 24 to 33 points their way and never the wrong way. They swapped a bottle 67% to 82% of the time. Strength presets mostly change the sprays, and swap less often.
- **Spread:** scores of random pairs spread evenly from 0 to 100. The earlier engine kept most between 42 and 66.

## Learning it again

The learned file is committed, so the API needs no dataset. After changing facets, presets or the arithmetic, place the catalog archive in `datasets/raw/` and run from the repository root:

```text
uv run --project apps/api --with numpy python scripts/layering/learn_model.py
uv run --project apps/api --with numpy python scripts/layering/check_model.py
```

Change `LAYERING_ALGORITHM_VERSION` when scores change, so saved snapshots can be told apart.

## Persistence and API

Migration `20261007_0008_layer_stacks` adds `layer_stacks`, `layer_stack_items` and `layer_stack_wears`, with user deletion cascades. Saved stacks retain name, mode, goal, optional notes, normalized fragrance positions/roles/sprays, original score, component snapshot, evidence coverage and algorithm version. Current suggestions are reevaluated against current metadata and feedback. Stack feedback is scoped to the member and the exact set of selected fragrances.

Legacy `layering_logs` are copied into two-item saved stacks with their original wear timestamp, rating and note. Unknown historical scores remain zero snapshots tagged `legacy-pair-v1`, with empty components and zero evidence, rather than being presented as reconstructed original scores. Legacy rows remain available to existing consumers and survive downgrade/re-upgrade.

All endpoints are beneath `/api/v1/layering` and derive the member identifier from authentication:

- `GET /intelligence`: supported goals, ranked suggestions and saved combinations.
- `GET /stacks/suggestions`: anchor, mode, goal, optional size and bounded limit.
- `POST /stacks/evaluate`: evaluate two or three distinct owned fragrance IDs.
- `POST /stacks/tune`: re-make a blend for a preset, keeping locked bottles.
- `GET /stacks`, `POST /stacks`, `PATCH /stacks/{id}`, `DELETE /stacks/{id}`: list, save, rename and delete.
- `GET /stacks/{id}/wears`, `POST /stacks/{id}/wears`: history and wear logging.
- `PATCH /stacks/{id}/wears/{wear_id}/rating`: update a personal wear rating.

Logging a stack also creates one ordinary wear entry per selected fragrance, using its allocated sprays. Insights and rotation therefore include the scents actually worn. Deleting a saved combination removes its layering history while ordinary fragrance wear logs remain. The legacy `/suggestions` endpoint retains its pair contract for the hybrid bundle during migration.

The browser calls Next.js server actions; only the server attaches the Clerk token and reaches FastAPI. Fragrance ownership, stack ownership and wear ownership are checked on the backend. Cross-member identifiers return the same not-found response as missing identifiers. Private wear notes are retained as member data and are not included in algorithm telemetry.
