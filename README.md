# Pocket Museum of Scale

Which is bigger, an Egyptian cat amulet or a blue faience hippo? By how much?

Pocket Museum of Scale is a daily guessing game built around real objects from The Metropolitan Museum of Art. Each photograph fills its own display case. A shared ruler reveals what the camera leaves out.

![Animal Shapes, the opening exhibition, comparing the Cat Amulet and William the Hippo with three size choices.](docs/animal-shapes.png)

**Daily exhibition** · Six objects, five rounds, ten possible points. Everyone gets the same comparisons at midnight UTC. Finish the visit to earn a dated stamp, even with a score of zero.

**Unlimited practice** · Explore 800 objects ranging from 7 mm to 1.93 m. Pick a room or mix the collections. Each room has 100 objects. Practice deals separate pools over six games to keep the comparisons fresh.

Rooms include Animal Shapes, Adornments, Vessels, Arms & Armor, Sculpture, Instruments, Furnishings and At the Table.

**Museum Passport** · Track your streak, revisit past results and share a spoiler-free scorecard. No account is needed.

## Run the game

Use Node.js 24 and npm. The development server and production build both support the exhibition API. No museum API key is required.

```sh
git clone https://github.com/watermelon-elite/pocket-museum-of-scale.git
cd pocket-museum-of-scale
npm ci
npm run dev
```

Open the local URL printed by Vite. To run a production build at [127.0.0.1:4173](http://127.0.0.1:4173), use

```sh
npm run build
npm start
```

## How to play

* Compare each object’s longest overall dimension. The two photos are fitted separately. Use the magnifying glass to inspect the full source image, zoom, tap to center a detail, drag or use arrow keys. Escape returns to the case.
* Choose both guesses in either order. Close means under 1.5×, Around double means 1.5× up to but excluding 3×, and Triple or more starts at 3×. Exact decimal arithmetic decides the gap before any rounding.
* Reveal locks the guesses. The two bars share a scale. They resize together and can show metric units or approximate inches. The score is independent of these display settings. Use Replay to see the comparison again.
* In the daily game a refresh resumes at the next unanswered round. The fifth reveal saves the stamp, even at zero. Practice rounds are temporary and leave daily progress untouched.
* Passport history is private to this browser. It includes streaks, averages, perfect games and past scorecards. Sharing is opt-in. Links lead to the current game and use the current origin, so links from localhost work only on the local machine.

## Verification

```sh
npm test
npm run build
npm run test:e2e
```

The browser suite uses an installed Google Chrome by default. Set `PLAYWRIGHT_CHANNEL=chromium` for a Playwright Chromium installation. The tests start an isolated server on port 4186. They simulate unavailable photos, a failing animation API, blocked persistence, denied clipboard access, two tabs, midnight rollover and replay. They exercise native radio navigation, accessibility checks with axe, and widths from 320 to 1440 CSS pixels. For the separate catalog import checks see the [catalog notes](catalog/README.md).

## How editions work

The first UTC edition is December 29, 2026. It features Animal Shapes. See [src/exhibitions.ts](src/exhibitions.ts) for the opening pairs and deterministic catalog games.

At 23:30 UTC the running server starts preparing the next day from [The Met Collection API](https://metmuseum.github.io/). It validates the public-domain flag, source, title, measurement, clues and JPEG. It searches for a balanced set containing all three gap classes, avoiding repeated pairs and ties. Throttling stops collection requests. If live curation fails before publication, a deterministic exhibition from the verified pool opens instead. This keeps daily editions available even when search is offline.

To support repeat play, the project ships a fixed snapshot of public-domain catalog metadata. The museum still hosts the images. The service keeps live selections in memory and writes a small recovery marker with a fingerprint. A restart that cannot reproduce an already published edition pauses that game and retries with backoff. It never substitutes different questions under the published number. Live recovery can take a minute. The client requests only one pair at a time. API responses are marked `no-store`. Browser progress contains no photos, measurements or catalog links.

## Hosting

Run one long-lived `npm start` process behind HTTPS at the site root. Serve the API and interface together. Keep the state directory writable and persistent across restarts. Do not apply reverse-proxy caching to `/api/`. Keep the same curation code and catalog throughout an open edition. When rolling back, keep the published marker and its matching code and data together.

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` in a container. |
| `PORT` | `4173` | HTTP port behind the proxy. |
| `MUSEUM_STATE_DIR` | `.museum/` | Recovery marker for the current day. |
| `MUSEUM_LIVE` | Enabled | Set to `0` for deterministic catalog-only preparation. |

For a static preview, serve the contents of `dist/` at a site root. Without the API the browser uses UTC from its own clock and a deterministic catalog game. A static preview can differ from the live service. Keep a single origin and delivery mode for all players of a shared edition.

Before a public launch, run the planned seven-day pilot on the intended host. Verify the museum links, source captions, image availability, recovery after restart and rollover each day. Confirm play on physical iOS and Android devices and with screen-reader users. Browser automation does not replace those checks.

## Visual direction and credits

* The [Bordeaux Museum of Natural History](https://integral-designers.eu/en/integral-designers/graphic-design/bordeaux-museum) inspired the specimen captions and italic display type. [Pentagram’s Garden Museum work](https://www.pentagram.com/work/garden-museum/story) informed using one repeating object as a design motif. The original portico reappears as pairs of fluted columns illustrating the three gaps.
* [Smithsonian Exhibits](https://exhibits.si.edu/wp-content/uploads/2021/01/2020-11-13_Developing_WebBased_Exhibits.pdf) informed the independent inspection views. [Radix’s radio group](https://www.radix-ui.com/primitives/docs/components/radio-group) and the [Motion animation examples](https://motion.dev/docs/animate) informed the interaction design. The implementation uses native HTML radio groups, dialogs, CSS and the Web Animations API.
* The reveal supports [reduced motion](https://www.w3.org/WAI/WCAG22/Techniques/css/C39). Inspection includes a [single-pointer alternative to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements). The inch view uses [NIST’s exact conversion](https://www.nist.gov/pml/owm/si-units-length) of 25.4 mm per inch.
* [The Metropolitan Museum of Art, New York](https://www.metmuseum.org/hubs/open-access) makes eligible collection data and public-domain photography available under CC0. Each reveal links to the individual object. The six opening photographs use custom SVG display frames. The inspection dialog shows the complete photograph. Photographs are never used as calibrated measures.
* [Lucide](https://lucide.dev/license) supplies interface icons under ISC and MIT terms. Fraunces, DM Sans and IBM Plex Mono are self-hosted under the SIL Open Font License. [Full license notices](public/credits.txt) ship in the build.
