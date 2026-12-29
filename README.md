# Pocket Museum of Scale

**[Play Pocket Museum](https://watermelon-elite.github.io/pocket-museum-of-scale/)** · Free in a modern browser, no account needed.

How many Egyptian cat amulets would fit along the length of a blue faience hippo?

Pocket Museum of Scale is a daily game about the size of real museum objects. Start with two objects displayed at equal scale along their measured axes. Drag the balance until the proportions look right. Slide to reveal how close you came, then scrub between your guess and the museum measurements.

![The opening round. A cat amulet and William the Hippo sit on a shared baseline above a balance slider.](docs/animal-shapes.png)

**Daily exhibition** · Six objects, five rounds and up to 500 points. Everyone gets the same exhibition at midnight UTC. The first three rounds introduce all six pieces. The last two bring them back in new combinations.

**Practice** · Choose Animal Shapes, Adornments, Vessels, Arms & Armor, Sculpture, Instruments, Furnishings, At the Table or a mix of all eight. The candidate catalog includes 800 records, 100 per room. Each visit checks the photographs and skips objects it cannot measure reliably. Select the room name to change collections. Practice leaves daily progress untouched.

**Daily streak** · Finish all five rounds to add a day to the counter in the upper-right corner. Play on consecutive UTC days to keep it going. Share a spoiler-free result after the last round.

## Public version

[GitHub Pages](https://watermelon-elite.github.io/pocket-museum-of-scale/) serves the public game over HTTPS. A [workflow](.github/workflows/pages.yml) tests the game, checks the photographs and publishes a rolling three-day schedule with museum metadata only. It runs after pushes to main and daily at 06:17 UTC. The next two exhibitions are prepared early to tolerate scheduling delays. Existing dates keep their published pairs. A deterministic catalog draw covers missed updates once the schedule runs out.

The browser checks the UTC date and downloads the current photographs directly from The Met. Each deployment also prepares small, temporary outlines for the three scheduled exhibitions and the opening game of each practice room. Each outline contains opacity, crop coordinates, a measured span and the fingerprint of its source photo. No color samples or photographs go into the deployment. The browser downloads only today’s sheet and any practice room you open. The full catalog loads on demand.

While you play, the game fetches and decodes the next pair. It keeps just one round ahead and skips preloading when the browser reports Data Saver mode. A room change or midnight rollover cancels outstanding work. Quick moves reuse the same pending request.

The page uses the original browser model if an outline is missing or a photograph has changed. Later practice games also use that model to pick from all 800 objects. This fallback downloads the WebAssembly runtime and the 4.6 MB model, so those visits can take longer on mobile.

To verify this build locally, use Node.js 24, npm, Google Chrome and a network connection.

```sh
npm ci
npm run build:pages
npm run schedule
npm run practice
node scripts/check-pages.mjs
```

The last command serves a local copy and plays all 15 scheduled rounds plus a practice round. To check a public deployment, pass its full URL as the last argument instead. Run `npm run preview -- --mode pages` for interactive local testing of the Pages build.

To benchmark the live game, run `npm run measure:pages`. The script uses a fresh mobile Chrome profile with 80 ms of simulated latency, 8 Mbps download speed and 3× CPU throttling. It starts the clock at navigation or a tap on Next, waits for the new pair to decode and paint, and allows two seconds of play before advancing. For a local preview, append `-- http://127.0.0.1:4173/pocket-museum-of-scale/`. This simulation does not predict performance on every phone.

## Run the Node server locally

Use Node.js 24 and npm. The server needs access to The Met’s image hosts. No API key is required. The foreground model is included in this repository.

```sh
git clone https://github.com/watermelon-elite/pocket-museum-of-scale.git
cd pocket-museum-of-scale
npm ci
npm run dev
```

Open the URL Vite prints. The first visit after startup and each new practice game take a little longer while the server processes the photographs. Once a round loads, both sliders work entirely on the player’s device.

For a production build at [127.0.0.1:4173](http://127.0.0.1:4173), run

```sh
npm run build
npm start
```

## Playing

1. **Compare the named dimensions.** A cat’s height might be up against a hippo’s length. Use the magnifying glass to inspect the full photograph. Tap to center a detail, drag to pan or use the arrow keys. Escape returns to the cases.
2. **Balance the pair.** Move left to enlarge A or right to enlarge B. The middle means equal. Each big tick doubles the ratio, up to 8× in either direction. Tap the track, use the arrows for fine adjustments or use Page Up and Page Down for a full tick.
3. **Slide to reveal.** Moving the lower slider locks the estimate. Release it to settle into the actual proportions. The slider keeps your guess and the actual size visible at opposite ends. Scrub back and forth or press Enter on the lower slider to alternate between them.
4. **Learn the scale.** Read the measurements in centimeters or inches and open either object’s original museum record. Refreshing the daily game resumes at the next unanswered round.

### Scoring

The upper slider covers log₂(B ÷ A) from −3 to +3. Divide the larger of the estimated and actual B-to-A ratios by the smaller, then subtract one. This gives the same penalty for doubling and halving the correct ratio. Guessing 2× when the answer is 2.5× gives 25% error and earns 75 points.

| Error | Points per round |
| --- | ---: |
| Up to 5% | 100 |
| Up to 10% | 90 |
| Up to 25% | 75 |
| Up to 50% | 50 |
| Above 50% | 0–49, rounded down from 25 divided by the fractional error |

Scores use catalog measurements before display rounding. Switching units and scrubbing have no effect on points. Streaks and daily progress are local to the current browser and site. Players returning to the same origin from a previous version retain their streak. The game keeps no archive of past results.

## Preparing an exhibition

At 23:30 UTC the optional Node server starts curating the next day from [The Met Collection API](https://metmuseum.github.io/). It checks the public-domain flag, source, captions, overall dimensions and photograph. The opening exhibition on December 29, 2026 uses six reviewed views. All six go through the same image checks as new arrivals.

* **Isolate.** A CPU worker runs [U²-Net](models/README.md) using ONNX Runtime. It finds the foreground, rejects clipped or separated subjects, checks for supports and refines the silhouette against the source pixels.
* **Measure.** The curator matches the visible span to the catalog axis and checks the aspect ratio against other known measurements. It skips depth, thickness and suspect camera angles. A single photograph can hide an endpoint or distort perspective. The checks reduce that risk, and the museum dimensions determine the answer.
* **Pair.** The curator replaces rejected candidates and builds five distinct matchups with a range of ratios, two or three wins per side, no ties and no answer beyond 8×. If live search fails, it tries [the local metadata catalog](catalog/README.md). Those photos still require calibration. If too few survive, the game pauses.
* **Display.** The game displays one pair at a time. It scales each cutout uniformly from the bottom center. At reveal the two measured spans share the same pixels per centimeter, even when one span is vertical and the other horizontal.

In the [photo pilot](scripts/vision-pilot.md), 78 of 120 photos passed review filters. A separate sample accepted 164 of 240. Drawing 18 candidates at a time from that second sample produced a full five-round game in 997 of 1,000 simulations. These figures measure selection yield. They cannot establish the camera angle of every photograph.

### Storage and recovery

The museum hosts the originals. The app processes them in memory. GitHub Pages replaces the temporary outline files with each release. They live in the build output, outside the Git repository and browser progress. The upload artifact has a one-day retention period. When self-hosting, the Node server shares the current exhibition’s six prepared images across players and can prepare tomorrow’s set during the final half hour. Practice sessions expire after 20 minutes of inactivity or at midnight UTC. API responses use `no-store`. The browser can cache original images opened in the inspection dialog under the museum’s own headers.

The Node server saves a small daily recovery marker with the date, edition, theme, selection seed, version and fingerprint. It contains no photograph, mask, URL, object ID or measurement. A restart rebuilds the game and checks the fingerprint. If the result changed, the server pauses that edition and retries. This prevents two players receiving different answers for the same day.

The browser saves the current streak, the last completed date and today’s game locally. Practice stays in memory. Clearing site data resets the streak. Share result opens the device’s sharing menu, copies the scorecard if sharing is unavailable or shows selectable text if clipboard access is blocked. Links use the current origin, so a link from localhost works only on the local machine.

## Alternative hosting with Node

Run one long-lived `npm start` process behind HTTPS at the site root. Serve the API and interface together. Use `npm run build` for this setup. The separate `build:pages` target runs calibration in the browser. Keep the working directory, model and dependencies available to Node. Give the state directory persistent write access, bypass proxy caching for `/api/` and keep the same curation code and catalog through an open edition.

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` in a container. |
| `PORT` | `4173` | HTTP port behind the proxy. |
| `MUSEUM_STATE_DIR` | `.museum/` | Parent of the `balance-v2` marker directory. |
| `MUSEUM_LIVE` | Enabled | Set to `0` to skip live search. Image access is still required. |

## Verification

```sh
npm test
npm run build
npm run test:e2e
```

The browser suite uses Python 3 to serve the build on loopback port 4186 and an installed Google Chrome. Set `PLAYWRIGHT_CHANNEL=chromium` to use a Playwright Chromium installation. Synthetic WebP fixtures keep these tests independent of the museum. They cover mouse, touch, keyboard, responsive layout, reduced motion, accessibility with axe, storage, sharing, concurrent tabs and midnight rollover. The unit suite includes real inference on a geometric target. The [pilot script](scripts/vision-check.ts) exercises actual museum images.

## Visual direction and credits

* The [Bordeaux Museum of Natural History](https://integral-designers.eu/en/integral-designers/graphic-design/bordeaux-museum) inspired the specimen captions and italic type. [Pentagram’s Garden Museum](https://www.pentagram.com/work/garden-museum/story) informed the recurring portico motif. The cases use warm paper, engraved ticks and a vermilion sliding handle.
* [Smithsonian Exhibits](https://exhibits.si.edu/wp-content/uploads/2021/01/2020-11-13_Developing_WebBased_Exhibits.pdf), the [Radix slider collection](https://www.radix-ui.com/primitives/docs/components/slider), [Motion examples](https://motion.dev/docs/animate) and the [W3C slider pattern](https://www.w3.org/WAI/ARIA/apg/patterns/slider/) informed the interactions. The implementation uses native HTML ranges and dialogs, CSS transforms and animation frames. It supports [reduced motion](https://www.w3.org/WAI/WCAG22/Techniques/css/C39) and [tap alternatives to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements).
* [The Metropolitan Museum of Art, New York](https://www.metmuseum.org/hubs/open-access) provides eligible collection data and public-domain photography under CC0. The game is independent of the museum. The opening screenshot features the [Cat Amulet](https://www.metmuseum.org/art/collection/search/560634) and [William the Hippo](https://www.metmuseum.org/art/collection/search/544227).
* [Lucide](https://lucide.dev/license) supplies interface icons under ISC and MIT terms. Fraunces, DM Sans and IBM Plex Mono are self-hosted under the SIL Open Font License. [Full notices](public/credits.txt) ship with the build. The [model credits](models/README.md) include the source, checksum and Apache 2.0 license.
