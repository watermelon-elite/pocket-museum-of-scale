# The collection

The included pool has 800 objects, with 100 in each of eight rooms. The longest listed dimensions range from 7 mm to 1.93 m.

Game photography and collection information come from The Metropolitan Museum of Art, New York. [The Met Open Access initiative](https://www.metmuseum.org/hubs/open-access) releases eligible public-domain images and basic object records under [CC0](https://creativecommons.org/publicdomain/zero/1.0/). The game is independent of the museum. Each item links to its own catalog entry.

The first six records preserve the original measurement examples and were checked against the [Collection API](https://metmuseum.github.io/). Their published metric captions supply the precision used in the worked example. For instance, the rabbit’s listed height is 4.4 cm, even though automated conversion of its fractional inch measurement returns more decimal places.

The opening game now selects six views suitable for the balance slider. Four original examples were replaced after photo review. The cat and William use alternate views to show their height and length more clearly.

The other pieces come from the museum’s [bulk release on 28 December 2026](https://github.com/metmuseum/openaccess/tree/458df4faa08b38e44f80d36396c7153914f7e15a). The file contains no photo URLs. The importer matches object IDs to Greg Sadetsky’s [index of Open Access image references](https://github.com/gregsadetsky/open-access-is-great-but-where-are-the-images/tree/3e7a4b877c56a5773aff84e72ad01bbd18739600). Only records marked public domain by the museum with no rights restriction and an exact Met collection link are eligible. Images are served by the museum.

The importer looks for explicitly named, overall linear dimensions. It excludes unlabeled measurements, ranges, duplicate axes, components with their own measurements and conflicting units. It keeps each named dimension in millimeters and uses the largest printed metric value for the answer. Secondary axes help reject photographs with implausible proportions. Captions and clues are shortened for the game. Every included photograph passed a bounded JPEG decode from the museum during the import. The game ships the resulting compact metadata, without an image archive. This makes repeat play possible when the collection API is busy. A museum outage can still affect individual photographs.

## Rebuilding

The app includes the candidate catalog. Every game still fetches and checks its photographs. Regenerating it is optional. Use Python 3.10 or newer with Pillow installed. Download the two CSV files outside the project. Together they are about 365 MB.

```sh
curl -fLsS https://media.githubusercontent.com/media/metmuseum/openaccess/458df4faa08b38e44f80d36396c7153914f7e15a/MetObjects.csv -o /tmp/MetObjects.csv
curl -fLsS https://raw.githubusercontent.com/gregsadetsky/open-access-is-great-but-where-are-the-images/3e7a4b877c56a5773aff84e72ad01bbd18739600/1.data/met-images.csv -o /tmp/met-images.csv
python3 -B scripts/catalog_test.py
python3 -B scripts/catalog.py /tmp/MetObjects.csv /tmp/met-images.csv --preview
python3 -B scripts/catalog.py /tmp/MetObjects.csv /tmp/met-images.csv
npm test
```

The preview scans metadata locally. The full import contacts the image host at up to four requests per second and rewrites the collection. Use `--extend` to retain already verified records and `--per-theme 150` to request a larger pool. Check new photographs for rulers and group shots, especially jewelry and small artifacts. Photo availability and future changes at the museum can affect the generated set and the order of play. Keep a published edition’s data stable until it closes.
