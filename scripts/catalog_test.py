"""Offline tests for the optional bulk import. Run python -B scripts/catalog_test.py."""
from collections import Counter
import json
from io import BytesIO
import unittest
from unittest.mock import patch

from PIL import Image
import catalog


class MetCaptionTests(unittest.TestCase):
    def test_shipped_pool(self):
        pieces = json.loads(catalog.OUTPUT.read_text(encoding="utf-8"))
        self.assertEqual(pieces, catalog.reviewed(pieces))
        self.assertEqual(pieces[:6], catalog.OPENING_PIECES)
        counts = Counter(p["theme"] for p in pieces)
        self.assertEqual(set(counts), set(catalog.TOPICS))
        self.assertGreaterEqual(min(counts.values()), 100)

    def test_examples(self):
        examples = [
            ("H. 3.7 × W. 1.1 × D. 2.1 cm (1 7/16 × 7/16 × 13/16 in.)", "Height", 37),
            ("L. 20 cm (7 7/8 in.); W. 7.5 cm (2 15/16 in.); H. 11.2 cm (4 7/16 in.)", "Length", 200),
            ("H. 8.2 cm (3 1/4 in.); W. 2.5 cm (1 in.); L. 6.3 cm (2 1/2 in.)", "Height", 82),
            ("H. 1 3/4 in. (4.4 cm); W. 1 3/8 in. (3.5 cm); D. 1 in. (2.5 cm)", "Height", 44),
            ("H. 8.9 cm (3 1/2 in.); W. 5 cm (2 in.); L. 12 cm (4 3/4 in.)", "Length", 120),
            ("H. 8 13/16 x W. 11 3/8 x D. 9 1/8 in. (22.5 x 28.9 x 23.2 cm)", "Width", 289),
            ("L. 3 13/16 in. (9.7 cm); W. 9/16 in. (1.4 cm); thickness 1/4 in. (0.6 cm); Wt. 1 oz. (28.3 g)", "Length", 97),
            ("Diameter: 4.245 cm", "Diameter", 42.45),
        ]
        for caption, axis, expected in examples:
            with self.subTest(caption=caption):
                self.assertEqual(catalog.measurement_from_caption(caption), (axis, expected))

    def test_rejects_conflicting_or_ambiguous_captions(self):
        for caption in [
            "H. 10 in. (15 cm)", "H. 20 cm; L. of blade 14 cm",
            "H. 1.2 cm; H. 1.1 cm", "L. 0 cm", "W. 3/0 in. (10 cm)",
            "W. 10 mm", "Height: 4 inches", "frame: H. 45 cm", "5 × 12 × 23 cm",
            "H. 12 cm (1 in.)", "H. 12 × W. 4.2 cm (4 3/4 in.)",
            "L. 1.2 cm; handle 0.3 cm", "W. 2.2–3.4 cm", "Each: H. 17.2 cm", "",
        ]:
            with self.subTest(caption=caption):
                self.assertIsNone(catalog.measurement_from_caption(caption))

    def test_only_eligible_objects(self):
        item = {
            "isPublicDomain": True, "objectID": 123,
            "objectURL": catalog.BASE + "123",
            "primaryImageSmall": "https://images.metmuseum.org/CRDImages/aa/web-large/x.jpg",
            "title": "Vase", "medium": "Clay", "objectDate": "1700",
            "dimensions": "H. 4.7 cm",
        }
        self.assertEqual(catalog.details(item, "Vessels")["mm"], 47)
        for invalid in [
            {"isPublicDomain": False}, {"objectID": 777}, {"title": "Pair of Vases"},
            {"title": "Vase, 4 cm"}, {"title": "Vase fragment"}, {"medium": ""},
            {"objectDate": ""}, {"primaryImageSmall": "https://unrelated.example/x.jpg"},
        ]:
            self.assertIsNone(catalog.details({**item, **invalid}, "Vessels"))

    @patch("catalog.fetch")
    def test_real_decode(self, request):
        buffer = BytesIO()
        Image.new("RGB", (300, 300)).save(buffer, format="JPEG")
        request.return_value = buffer.getvalue()
        self.assertTrue(catalog.valid_image("fixture"))
        for invalid in [None, b"not an image", buffer.getvalue()[:-25]]:
            request.return_value = invalid
            self.assertFalse(catalog.valid_image("fixture"))


if __name__ == "__main__":
    unittest.main()
