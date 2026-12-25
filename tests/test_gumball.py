import unittest
from pathlib import Path

from gumball.build import page

ROOT = Path(__file__).resolve().parents[1]


class GumballTests(unittest.TestCase):
    def test_page_is_current(self):
        self.assertEqual((ROOT / "gumball/index.html").read_text(encoding="utf-8"), page())

    def test_shown_lines_are_in_the_chip(self):
        chip = (ROOT / "rtl/stream_queue.sv").read_text(encoding="utf-8")
        for line in (
            "if (pop || (BUG == 1 && out_valid && !out_ready))",
            "assign selected = b_valid && (!a_valid || (BUG != 2 && turn));",
            "if (rst || (flush && BUG != 3)) begin",
            "assign a_ready = BUG != 4 && !rst && !flush && space && !selected;",
        ):
            self.assertIn(line, chip)
            self.assertIn(line, (ROOT / "gumball/page/page.js").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
