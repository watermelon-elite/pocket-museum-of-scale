# Photo calibration pilot

On 29 December 2026, a reproducible shuffle selected 120 of the 800 museum objects. Both passes retrieved all 120 photos directly from the museum. The process kept photos and cutouts in memory only.

| Catalog axis | Sample | First pass | Repeat after review |
| --- | ---: | ---: | ---: |
| Height | 59 | 47 | 42 |
| Length | 28 | 18 | 13 |
| Diameter | 19 | 17 | 16 |
| Width | 10 | 7 | 7 |
| Depth | 4 | 0 | 0 |
| **Total** | **120** | **89** | **78** |

**65% of sampled photographs passed the revised checks.** A visual review compared all 89 first-pass cutouts with the original photographs. Eleven raised concerns about display supports, oblique views, detached parts, small gaps, a reference label or uncertainty about the measured axis. The revised filter excludes those examples and adds checks for support pins and likely foreshortening. A separate check confirmed all six opening views passed. A subsequent synthetic test refined the support check to follow the exterior contour around holes.

The second pass measured a median of 394 ms and a 95th percentile of 743 ms per candidate on the development Mac. These times include image processing and validation, exclude the network, and depend on CPU load. Concurrent experiments during the first pass increased the median to 782 ms and the 95th percentile to 2,587 ms.

## Separate sample and full games

A second run skipped those 120 records and took the next 240 in the same shuffled catalog. All 240 downloaded. The unchanged selection logic accepted 164 (68.3%). That included 92 of 118 heights, 37 of 63 lengths, 24 of 28 diameters, 11 of 22 widths and no depths out of nine. Together the two groups yielded 242 distinct accepted objects. Processing the second group took a median of 336 ms per photo. The 95th percentile rose to 5,704 ms under heavy machine load.

To test how often six keepers make a complete game, the script drew 1,000 mixed batches of each size from the second sample. Each batch was drawn without replacement. The same photo could appear in different trials. The full-game count requires five unique comparisons, a mix of ratios, balanced sides and every answer reachable on the slider.

| Candidates per batch | At least six passed | Complete games |
| ---: | ---: | ---: |
| 6 | 113 | 100 |
| 12 | 960 | 942 |
| 18 | 1,000 | 997 |
| 24 | 1,000 | 1,000 |

These are simulated draws from a finite mixed sample. Themed collections, new museum records, outages and image changes can produce different results. The server adds candidates in small batches, trying up to 24 in a catalog room before broadening the search. The simulation runs the same pairing code without making repeated image requests.

## What the results establish

The first 120 images informed filter changes. The additional 240 measured selection yield separately. It does not establish accuracy on unseen photos or the precise camera pose. A single photograph cannot certify a hidden endpoint. Catalog dimensions determine the score. Image segmentation estimates the visible span for display. Depth and thickness are excluded. Small shadows, missed holes and perspective error remain possible.

The pipeline runs U²-Net on the source image, separates connected regions and checks the silhouette against the available museum measurements. It rejects ambiguous or clipped shapes and uses the original colors near the boundary to soften the cutout edge. Deterministic tests cover exact pixel spans, transparent holes, conflicting measurements, clipping, multiple subjects, tilt, pins and plinths.

## Repeating the check

Run these commands from the project root with the app dependencies installed. The second command contacts the museum. The third adds a local contact sheet served from memory at a loopback address. Stop it with Ctrl+C after review. The fourth command repeats the separate 240-image experiment.

```sh
node --import tsx --test tests/vision.test.ts
node --import tsx scripts/vision-check.ts
node --import tsx scripts/vision-check.ts --review
SAMPLE_SKIP=120 SAMPLE_SIZE=240 node --import tsx scripts/vision-check.ts
```

The defaults are `SAMPLE_SIZE=120` and `SAMPLE_SEED=pocket-museum-vision-1`. Change the seed for an independent sample. The collection order, model weights, museum image availability and CPU environment can affect a later run.
