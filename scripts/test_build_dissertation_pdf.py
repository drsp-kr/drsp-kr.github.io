"""Tests for build_dissertation_pdf.py (the pure parts; no PDF needed). Run from the site root:

    <cv python> -m unittest scripts/test_build_dissertation_pdf.py -v
"""
import os
import sys
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import build_dissertation_pdf as B  # noqa: E402


class AbstractText(unittest.TestCase):
    def test_lines_join_with_one_space_and_line_end_hyphens_stay(self):
        notes = []
        self.assertEqual(B.join_lines(["An ethno- ", "autobiographical account ", " of it. "], notes),
                         "An ethno-autobiographical account of it.")
        self.assertEqual(len(notes), 1)

    def test_only_ligatures_and_soft_hyphens_are_repaired(self):
        notes = []
        self.assertEqual(B.repair("eﬃcient de­sign \"quoted” it's", notes), "efficient design \"quoted” it's")
        self.assertEqual(len(notes), 2)

    def test_paragraphs_start_at_an_indent_and_page_numbers_go(self):
        rows = [(275, 72, "ABSTRACT "), (125, 100, "First para "), (90, 128, "goes on. "),
                (125, 156, "Second para. "), (304, 696, "i ")]
        self.assertEqual(B.abstract_paragraphs(rows, []), ["First para goes on.", "Second para."])

    def test_a_page_without_the_heading_fails(self):
        with self.assertRaises(SystemExit):
            B.abstract_paragraphs([(90, 72, "ACKNOWLEDGMENTS")], [])


class TitlePage(unittest.TestCase):
    ROWS = [(234, 72, "A Title: "), (133, 100, "Its Subtitle "), (300, 128, "by "), (268, 155, "Ann Author "),
            (194, 262, "A Dissertation Presented in Partial Fulfillment "), (221, 279, "of the Requirements for the Degree "),
            (254, 295, "Doctor of Philosophy "), (238, 390, "Approved April 2026 by the "), (238, 410, "Committee Person "),
            (227, 640, "ARIZONA STATE UNIVERSITY "), (270, 660, "May 2026 ")]

    def test_reads_title_author_date_and_degree_only(self):
        tp = B.title_page(self.ROWS)
        self.assertEqual(tp, {"title": "A Title: Its Subtitle", "author": "Ann Author", "month": "May",
                              "year": "2026", "degree": "Doctor of Philosophy"})
        self.assertNotIn("Committee Person", repr(tp))


if __name__ == "__main__":
    unittest.main()
