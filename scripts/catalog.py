#!/usr/bin/env python3
"""Create the optional CC0 Met object pool from public museum records.

Run with Python 3.10+ and Pillow. Requests are globally paced, even across
workers. The only retained fields are the ones used in play. Photos are
decoded in memory. A changing upstream collection can change the output.
"""
import argparse
from collections import Counter
import csv
from fractions import Fraction
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from io import BytesIO
import json
from pathlib import Path
import random
import re
from threading import Lock
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from PIL import Image

BASE = "https://www.metmuseum.org/art/collection/search/"
OUTPUT = Path(__file__).resolve().parents[1] / "catalog/pieces.json"
OPENING = [560634, 544227, 570708, 59214, 570747, 312487]
# Six worked examples verified directly with the Collection API.
OPENING_PIECES = [
  {"id": 560634, "title": "Cat Amulet", "clue": "Faience", "fact": "Egypt · 664–30 BCE", "axis": "Height", "mm": 37.0, "image": "https://images.metmuseum.org/CRDImages/eg/web-large/LC-04_2_92_EGDP037181.jpg", "source": "https://www.metmuseum.org/art/collection/search/560634", "theme": "Animals", "dimensions": {"Height": 37.0, "Width": 11.0, "Depth": 21.0}},
  {"id": 544227, "title": "William the Hippo", "clue": "Faience", "fact": "Egypt · ca. 1961–1878 BCE", "axis": "Length", "mm": 200.0, "image": "https://images.metmuseum.org/CRDImages/eg/web-large/DP248992.jpg", "source": "https://www.metmuseum.org/art/collection/search/544227", "theme": "Animals", "dimensions": {"Length": 200.0, "Width": 75.0, "Height": 112.0}},
  {"id": 570708, "title": "Horus falcon figure", "clue": "Cupreous metal", "fact": "Egypt · 664–30 BCE", "axis": "Height", "mm": 82.0, "image": "https://images.metmuseum.org/CRDImages/eg/web-large/O.C.380_EGDP016765.jpg", "source": "https://www.metmuseum.org/art/collection/search/570708", "theme": "Animals", "dimensions": {"Height": 82.0, "Width": 25.0, "Length": 63.0}},
  {"id": 59214, "title": "Netsuke of Rabbit", "clue": "Wood", "fact": "Japan · 19th century", "axis": "Height", "mm": 44.0, "image": "https://images.metmuseum.org/CRDImages/as/web-large/91_1_941_O1_sf.jpg", "source": "https://www.metmuseum.org/art/collection/search/59214", "theme": "Animals", "dimensions": {"Height": 44.0, "Width": 35.0, "Depth": 25.0}},
  {"id": 570747, "title": "Falcon", "clue": "Cupreous metal", "fact": "Egypt · 664–30 BCE", "axis": "Length", "mm": 120.0, "image": "https://images.metmuseum.org/CRDImages/eg/web-large/30.8.233_EGDP022393.jpg", "source": "https://www.metmuseum.org/art/collection/search/570747", "theme": "Animals", "dimensions": {"Height": 89.0, "Width": 50.0, "Length": 120.0}},
  {"id": 312487, "title": "Owl Vessel", "clue": "Ceramic", "fact": "Diquís (?) · 6th–14th century", "axis": "Width", "mm": 289.0, "image": "https://images.metmuseum.org/CRDImages/ao/web-large/1979.206.454_c.jpg", "source": "https://www.metmuseum.org/art/collection/search/312487", "theme": "Animals", "dimensions": {"Height": 225.0, "Width": 289.0, "Depth": 232.0}}
]

TOPICS = {
    "Animals": "cat,dog,horse,lion,bird,elephant,rabbit,fish,owl,frog,duck,tiger,dragon,monkey,bull,camel,falcon,hippopotamus,beetle,snake,deer,turtle,goat,bear".split(","),
    "Adornments": "necklace,brooch,pendant,earring,hairpin,ring,bracelet,comb,bead,buckle,amulet,diadem,ornament,armlet,anklet,collar,torque,headdress,medallion".split(","),
    "Vessels": "vase,urn,pitcher,jar,flask,ewer,bottle,amphora,jug,vessel,krater,lekythos,kettle,gourd,oil lamp,beaker,bucket".split(","),
    "Arms & Armor": "helmet,sword,axe,shield,dagger,spear,rapier,pistol,hilt,guard,breastplate,mace,gauntlet,quiver,arrow,crossbow,halberd,dirk,blade,scabbard,saber".split(","),
    "Sculpture": "bust,statuette,figure,statue,head,sculpture,figurine,mask,relief,buddha,deity,saint,shabti,goddess,rider,netsuke".split(","),
    "Instruments": "banjo,flute,drum,horn,bell,trumpet,lute,guitar,violin,harp,whistle,fiddle,piano,clarinet,zither,lyre,oboe,cymbal,rattle,accordion,organ,ocarina,gong,tambourine,mandolin".split(","),
    "Furnishings": "chair,table,cabinet,desk,chest,lamp,clock,mirror,armchair,stool,box,casket,screen,bench,sconce,candlestick,lantern,sofa,stand,candelabrum,trunk,fan,shelf".split(","),
    "Tableware": "plate,spoon,fork,teapot,bowl,dish,cup,goblet,ladle,tumbler,tankard,saucer,platter,knife,tray,salt,chalice,mug,coffeepot,strainer".split(","),
}

IGNORED = re.compile(
    r"\b(?:fragment|section|suite|set|pair|group|lot|portion|part|detail|remaining|reconstructed|"
    r"unmounted|mounted|broken|incomplete|damaged|restored|missing|without|surviving|"
    r"framed|frame|image|sheet|unframed|component|each|panel|mount|two|three|four|five|"
    r"several|largest|smaller|small|large|miniature|tiny|giant|colossal|diminutive|"
    r"half|torso|bottom|portion|fragments|lower|section|upper|left|right|front|rear|design for|photograph|painting|page|print|sketch|drawing|etching|map|book|folio|leaf)\b|"
    r"\b\d+(?:\.\d+)?\s*(?:mm|cm|inches|metre|feet)\b", re.I,
)
BAD_MEDIA = re.compile(r"\b(?:paper|photograph|print|engraving|canvas|lithograph|ink|watercolor|vellum|parchment)\b", re.I)
RATE = Lock()
next_request = 0.0
errors = Counter()


def fetch(url, *, max_bytes=1_500_000):
    global next_request
    for trial in range(3):
        with RATE:
            sleep(max(0, next_request - monotonic()))
            next_request = monotonic() + 1 / 4  # conservative CDN request rate
        try:
            req = Request(url, headers={"User-Agent": "PocketMuseumOfScale/1.0 (CC0 catalog import)"})
            with urlopen(req, timeout=9) as response:
                body = response.read(max_bytes + 1)
                if len(body) <= max_bytes:
                    return body
                return None
        except HTTPError as error:
            if error.code in (403, 429):
                raise RuntimeError("Rate limited. Stop and try again later.") from error
            if 400 <= error.code < 500:
                errors[error.code] += 1
                return None
        except (URLError, TimeoutError, OSError):
            pass
        sleep(1 << trial)
    errors["unreachable"] += 1
    return None


def tidy(value):
    return " ".join((value or "").split()).strip(",; ")


def details(record, theme):
    if not record or record.get("isPublicDomain") is not True:
        return None
    object_id = record["objectID"]
    source = record.get("objectURL")
    image = record.get("primaryImageSmall") or ""
    if source != BASE + str(object_id) or not re.fullmatch(
        r"https://images\.metmuseum\.org/CRDImages/[\w-]+/web-large/[a-z0-9_,.()-]+\.jpe?g", image, re.I
    ):
        return None
    if record.get("department") in {"Drawings and Prints", "Photographs", "European Paintings", "The Costume Institute"}:
        return None
    name = tidy(record.get("objectName"))
    title = tidy(record.get("title"))
    medium = tidy(record.get("medium"))
    date = tidy(record.get("objectDate"))
    if not title or not medium or not date or BAD_MEDIA.search(medium):
        return None
    if IGNORED.search(title + " " + name) or re.search(r"\d|\b(?:or|possibly|probably)\b", title, re.I):
        return None
    if theme == "Instruments" and record.get("department") != "Musical Instruments":
        return None
    if theme == "Arms & Armor" and record.get("department") != "Arms and Armor":
        return None
    if title.count("(") != title.count(")"):
        return None
    if len(title) > 34:
        title = re.split(r" \(|, |: |; | with | from | \[", title)[0]
    if len(title) > 34:
        if not name or len(name) > 30 or theme == "Animals":
            return None
        title = name
    if any(c in title + medium + date for c in "<>|;&[]"):
        return None
    if title.count("(") != title.count(")") or title.endswith((" of", " the", " with", " a", " and")):
        return None
    if len(title) < 3 or title.lower() in {"object", "art", "sculpture", "unknown", "model"}:
        return None
    if len(medium) > 34:
        medium = re.split(r"[,;]| \(| with | and |\.", medium)[0]
    if medium.endswith((" of", " the", " with", " a", " and", "/")):
        return None
    if len(medium) < 3 or len(medium) > 36 or any(c in medium for c in "()[]") or IGNORED.search(medium):
        return None
    if "unknown" in medium.lower() or date.lower() in {"unknown", "undated", "n.d."}:
        return None
    place = next((tidy(record.get(k)) for k in ("culture", "country", "period", "city")
                  if 1 < len(tidy(record.get(k))) <= 28), "")
    fact = " · ".join(filter(bool, [place, date])).replace("B.C.", "BCE").replace("A.D.", "CE")
    if len(fact) > 72 or any(c in fact for c in "<>|;"):
        return None
    dimensions = dimensions_from_caption(record["dimensions"])
    if not dimensions:
        return None
    axis = max(dimensions, key=dimensions.get)
    mm = dimensions[axis]
    return {"id": object_id, "title": title[0].upper() + title[1:],
            "clue": medium[0].upper() + medium[1:], "fact": fact, "axis": axis, "mm": mm,
            "image": image, "source": source, "theme": theme, "dimensions": dimensions}


def valid_image(url):
    content = fetch(url)
    if not content:
        return False
    try:
        with Image.open(BytesIO(content)) as photo:
            if photo.format != "JPEG" or min(photo.size) < 190 or max(photo.size) > 1600:
                return False
            photo.load()
        return True
    except (OSError, ValueError):
        return False


def verify(piece):
    return piece if valid_image(piece["image"]) else None


def save(rows):
    OUTPUT.parent.mkdir(exist_ok=True)
    temporary = OUTPUT.with_suffix(".tmp")
    temporary.write_text("[\n" + ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n", encoding="utf-8")
    temporary.replace(OUTPUT)


# Only labeled, overall axes count. When the two units are printed together,
# their values must agree up to normal rounding of the catalog fractions.
AXES = {
    "l": "Length", "length": "Length", "h": "Height", "height": "Height",
    "w": "Width", "width": "Width", "diam": "Diameter", "diameter": "Diameter",
    "d": "Depth", "depth": "Depth", "th": "Thickness", "thickness": "Thickness",
}
LABEL = r"(?:" + "|".join(AXES) + r")[.:]*"
INCHES = r"(?:\d+/\d+|\d+(?: \d+/\d+)?)"
METRIC = r"\d+(?:\.\d{1,3})?"
IMPERIAL = re.compile(rf"((?:{LABEL}\s*{INCHES}\s*x\s*)*{LABEL}\s*{INCHES})\s*in\.?\s*\(([.\dx ]+)\s*cm\.?\)")
CM = re.compile(rf"((?:{LABEL}\s*{METRIC}\s*x\s*)*{LABEL}\s*{METRIC})\s*cm\.?(?:\s*\(([\d/x ]+)\s*in\.?\))?")
LABELED_IN = re.compile(rf"({LABEL})\s*({INCHES})")
LABELED_CM = re.compile(rf"({LABEL})\s*({METRIC})")


def dimensions_from_caption(text):
    text = re.sub(r"^(overall|confirmed):\s*", "", tidy(text).lower().replace("×", "x"))
    text = re.sub(r";\s*wt\..*$", "", text)
    measures = {}
    for part in text.strip(".; ").split(";"):
        inch_first = IMPERIAL.fullmatch(part.strip())
        cm_first = CM.fullmatch(part.strip()) if not inch_first else None
        if inch_first:
            inches = LABELED_IN.findall(inch_first[1])
            metric = inch_first[2].split("x")
            axes = [key for key, _ in inches]
            inches = [value for _, value in inches]
        elif cm_first:
            metric = LABELED_CM.findall(cm_first[1])
            axes = [key for key, _ in metric]
            metric = [value for _, value in metric]
            inches = cm_first[2].split("x") if cm_first[2] else None
        else:
            return None
        if len(axes) != len(metric) or (inches and len(inches) != len(axes)):
            return None
        for i, key in enumerate(axes):
            axis = AXES[key.rstrip(".:")]
            if axis in measures or not re.fullmatch(METRIC, metric[i].strip()):
                return None
            value = Decimal(metric[i])
            if value <= 0:
                return None
            if inches:
                try:
                    approx = float(sum(Fraction(n) for n in inches[i].split())) * 2.54
                except (ValueError, ZeroDivisionError):
                    return None
                if abs(float(value) - approx) > 0.18:
                    return None
            measures[axis] = value
    if not measures or ("Depth" in measures and len(measures) == 1):
        return None
    axis = max(measures, key=measures.get)
    if not Decimal("0.5") <= measures[axis] <= 500:
        return None
    return {key: float(value * 10) for key, value in measures.items()}


def measurement_from_caption(text):
    measures = dimensions_from_caption(text)
    if measures:
        axis = max(measures, key=measures.get)
        return axis, measures[axis]


THEME = {word: theme for theme, words in TOPICS.items() for word in words}
THEME_RE = re.compile(r"\b(" + "|".join(THEME) + r")\b")


def read_bulk(dataset, images):
    with images.open(encoding="utf-8-sig", newline="") as index:
        urls = {}
        reader = csv.reader(index)
        next(reader)
        for object_id, url in reader:
            urls.setdefault(int(object_id), url.replace("/original/", "/web-large/"))
    with dataset.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source)
        keys = next(reader)
        public = keys.index("Is Public Domain")
        identifier = keys.index("Object ID")
        span = keys.index("Dimensions")
        work = keys.index("Title")
        kind = keys.index("Object Name")
        department = keys.index("Department")
        for values in reader:
            if len(values) != len(keys) or values[public] != "True" or not values[identifier].isnumeric():
                continue
            object_id = int(values[identifier])
            if object_id in OPENING or object_id not in urls or "cm" not in values[span]:
                continue
            title = values[work].split("|")[-1] or values[kind]
            ids = THEME_RE.findall(title.lower())
            if not ids and values[department] not in ("Musical Instruments", "Arms and Armor"):
                continue
            row = dict(zip(keys, values))
            if row["Department"] == "Musical Instruments":
                theme = "Instruments"
            elif row["Department"] == "Arms and Armor":
                theme = "Arms & Armor"
            else:
                theme = THEME[ids[0]]
            if row["Is Public Domain"] != "True" or row["Rights and Reproduction"]:
                continue
            result = details({
                "objectID": object_id,
                "isPublicDomain": True,
                "objectURL": row["Link Resource"].replace("http:", "https:"),
                "primaryImageSmall": urls[object_id],
                "department": row["Department"],
                "objectName": row["Object Name"],
                "title": title,
                "medium": row["Medium"],
                "objectDate": row["Object Date"],
                "country": row["Country"],
                "period": row["Period"],
                "city": row["City"],
                "culture": row["Culture"],
                "dimensions": row["Dimensions"],
            }, theme)
            if result:
                yield result


# Reviewed against the corresponding museum captions. A shorter title can
# lose the reason a piece belongs to a specific room. Preserve that detail,
# shorten technical descriptions, and omit ambiguous or unsuitable subjects.
EXCLUDE = {
    # The photo prints a scale or includes a conspicuous reference strip.
    244963, 253864, 253686, 253817, 245047, 244964, 253681, 56250, 547036,
    # A pair, several artifacts, or an arrangement instead of the single piece.
    242684, 5260, 250983, 544163, 548225, 546822, 556087, 557403, 242938,
    242758, 56225,
    32963, 22862, 551150, 560820, 568443, 461385, 505587, 556925, 556926, 32970, 551164,
}
TITLES = {
    14568: "Washington Cabinet medal",
    551503: "Shrine-shaped canopic box",
    241180: "Woman kneading dough (?)",
    25668: "Falconer on horseback",
    33003: "Medal of the Duke of Montagu",
    60382: "Tanuki with a sake bottle",
    587004: "Son of Horus amulet",
    251416: "Table leg with a tiger’s head",
    250906: "Handle from a toiletries box",
    25632: "Close Helmet for a Cuirassier",
    500597: "Suona (嗩吶)",
    255700: "Ring-shaped perfume vase",
    34137: "Medal of Giovanni Bentivoglio II",
    255402: "Handle attachment with duck heads",
    44314: "Seal with a turtle-shaped knob",
    23060: "Sword Guard (Tsuba)",
    552354: "Box with lid",
    548434: "Tile with fish and lotus flowers",
    569910: "Cornflower pendant mold",
    47292: "Bottle",
    256129: "Lion’s head antefix",
    503765: "Se (瑟)",
    57535: "Box with phoenixes",
}
CLUES = {
    40208: "Carved multicolored lacquer",
    57953: "Gold, silver and colored lacquer",
    40529: "Black lacquer, mother-of-pearl",
    505304: "Wood, metal and ivory",
    460765: "Topaz-tinted glass",
    47618: "Faience with greenish glaze",
    195178: "Bronze on green marble",
    58132: "Gold and silver on black lacquer",
    500720: "Pottery, hide, wood",
    52506: "Porcelain with blue underglaze",
    208244: "Porcelain with cobalt blue",
    206531: "Gilded beech and silk",
    46593: "Porcelain and red enamel",
    47078: "Clay and enamels",
    62792: "Paste with a crackled glaze",
    47309: "Porcelain, black lacquer stopper",
    57932: "Gold and silver on black lacquer",
    73175: "Bronze, bone black and lacquer",
    58338: "Gold and silver maki-e",
    59405: "Wood and ivory",
    62638: "Glazed clay",
    44450: "Porcelain, gold and iron red",
    45563: "Black and gold lacquer on wood",
    44788: "Brown and red lacquer",
    46688: "Porcelain, polychrome enamels",
    47420: "Glazed clay",
    61402: "Bronze with silver inlay",
    45985: "Glazed pottery",
    47826: "Glazed clay",
    47292: "Painted porcelain",
    307753: "Probably serpentine",
    58856: "White porcelain, blue underglaze",
    62539: "Buff ware, gold and enamel",
    47808: "Clay with high-fired glazes",
    47397: "Faience with blue enamel",
    57535: "Lacquer, mother-of-pearl",
    1118: "Glass, gilt bronze",
}
ROOMS = {
    14568: "Adornments", 314221: "Furnishings", 25668: "Sculpture", 544817: "Arms & Armor",
    33003: "Adornments", 505643: "Animals", 5431: "Furnishings", 187590: "Tableware",
    255700: "Vessels", 230800: "Arms & Armor", 187629: "Tableware", 34137: "Adornments",
    247058: "Furnishings", 26460: "Furnishings", 187454: "Tableware",
    187604: "Tableware", 187438: "Tableware", 187577: "Tableware",
    8128: "Tableware", 187599: "Tableware", 460652: "Vessels",
    461495: "Tableware", 551317: "Adornments", 314360: "Vessels",
    255590: "Arms & Armor",
}


def reviewed(rows):
    result = []
    labels = set()
    for p in rows:
        oid = p["id"]
        title = TITLES.get(oid, p["title"])
        clue = CLUES.get(oid, p["clue"]).rstrip(".")
        key = title.casefold(), clue.casefold()
        if oid in EXCLUDE or key in labels:
            continue
        # This studio series includes a metric ruler in the shot.
        if "ring stone" in title.lower() and re.search(r"/DP14[12]\d{3}\.jpg$", p["image"], re.I) and oid != 244945:
            continue
        if re.search(r"\b(fragmentary|human remains|mummified|mummy|skull)\b", title + " " + clue, re.I):
            continue
        if oid == 48809:
            p = {**p, "fact": "China (?) · 12th–13th century"}
        if oid == 311944:
            p = {**p, "fact": "Morobe province · Papua New Guinea"}
        labels.add(key)
        result.append({**p, "title": title, "clue": clue, "theme": ROOMS.get(oid, p["theme"])})
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path, help="MetObjects.csv from metmuseum/openaccess")
    parser.add_argument("images", type=Path, help="met-images.csv, CC0 image index")
    parser.add_argument("--per-theme", type=int, default=100)
    parser.add_argument("--extend", action="store_true", help="Keep verified objects and top up the pool")
    parser.add_argument("--preview", action="store_true", help="Just count available pieces")
    args = parser.parse_args()
    if args.per_theme < len(OPENING):
        parser.error("--per-theme must be at least six")
    rows = json.loads(OUTPUT.read_text(encoding="utf-8")) if args.extend else OPENING_PIECES.copy()
    rows = reviewed(rows)
    counts = Counter(p["theme"] for p in rows)
    queues = {theme: [] for theme in TOPICS}
    for item in read_bulk(args.dataset, args.images):
        queues[ROOMS.get(item["id"], item["theme"])].append(item)
    print({k: len(q) for k, q in queues.items()}, flush=True)
    if args.preview:
        return
    if not args.extend and not all(verify(p) for p in rows):
        raise RuntimeError("The example photos are temporarily unavailable.")
    rng = random.Random(42777)
    for queue in queues.values():
        rng.shuffle(queue)
    ids = {p["id"] for p in rows}
    photos = {p["image"] for p in rows}
    labels = {(p["title"].lower(), p["clue"].lower()) for p in rows}
    titles = Counter(p["title"].lower() for p in rows)
    with ThreadPoolExecutor(max_workers=4) as pool:
        while True:
            proposed = []
            for theme, queue in queues.items():
                available = min(5, args.per_theme - counts[theme])
                while available > 0 and queue:
                    candidate = reviewed([queue.pop()])
                    if not candidate:
                        continue
                    piece = candidate[0]
                    if piece["id"] in ids:
                        continue
                    key = (piece["title"].lower(), piece["clue"].lower())
                    if piece["image"] in photos or key in labels or titles[key[0]] >= 6:
                        continue
                    ids.add(piece["id"])
                    photos.add(piece["image"])
                    labels.add(key)
                    titles[key[0]] += 1
                    proposed.append(piece)
                    available -= 1
            if not proposed:
                save(rows)
                break
            for piece in pool.map(verify, proposed):
                if piece:
                    counts[piece["theme"]] += 1
                    rows.append(piece)
            save(rows)
            print(len(rows), "accepted", dict(counts), "errors", dict(errors), flush=True)


if __name__ == "__main__":
    main()
