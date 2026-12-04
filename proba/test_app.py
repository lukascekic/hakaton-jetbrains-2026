import html
import tempfile
import unittest
from pathlib import Path

import app


class CardsTest(unittest.TestCase):
    def test_every_card_has_a_name_and_a_sentence(self):
        cards = app.load_cards()
        self.assertGreaterEqual(len(cards), 1)
        for name, sentence in cards:
            self.assertTrue(name)
            self.assertTrue(sentence, f"card '{name}' has no sentence on its second line")

    def test_every_card_is_on_the_page(self):
        page = app.render()
        cards = app.load_cards()
        self.assertIn(f"{len(cards)} kartica", page)
        for name, sentence in cards:
            self.assertIn(html.escape(name), page)
            self.assertIn(html.escape(sentence), page)

    def test_card_text_is_escaped(self):
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "x.md").write_text("<b>Ime</b>\nRecenica & <script>\n", encoding="utf-8")
            page = app.render(tmp)
        self.assertNotIn("<script>", page)
        self.assertIn("&lt;b&gt;Ime&lt;/b&gt;", page)


if __name__ == "__main__":
    unittest.main()
