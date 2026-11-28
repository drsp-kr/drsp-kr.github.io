"""Tests for build_public_cv.py (the pure-Python parts; the Word step is checked by
check_public_cv.py). Run from the site root:

    <cv python> -m unittest scripts/test_build_public_cv.py -v

The real-CV tests need python-docx and a cvSource in site.local.json; they are skipped otherwise.
"""
import hashlib
import importlib.util
import itertools
import os
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import build_public_cv as B  # noqa: E402
import export_cv  # noqa: E402

SCRIPT = os.path.join(HERE, "build_public_cv.py")
def real_source(path, *needed):
    """The configured CV folder when it holds every file the real-CV tests need, else None (they skip)."""
    if not path or not os.path.isdir(path):
        return None
    return path if all(os.path.isfile(os.path.join(path, n)) for n in needed) else None


REAL_CVSRC = real_source(export_cv.local_config().get("cvSource"), "cv_data.py")
REAL_BUILD = real_source(REAL_CVSRC, "cv_data.py", "build_cv.py")
HAS_DOCX = importlib.util.find_spec("docx") is not None
FLAGS_ON = {"showNationality": True, "showMilitary": True, "showAiTools": True}
ALL_FLAGS = [dict(zip(FLAGS_ON, v)) for v in itertools.product([False, True], repeat=3)]

# Fixtures use fake values only: the real contact details are read from the CV source at run time.
LINE = "Testtown, Testland  ·  +000 000 000 000  ·  someone@example.com  ·  linkedin.com/in/someone"
PUBLIC_LINE = "Testland  ·  someone@example.com  ·  linkedin.com/in/someone"

# A small stand-in for cv_data.py with the shapes build_cv.py reads.
FAKE_CV = '''
NAME = "TEST PERSON, PhD"
CONTACT_LINES = [
    "Testtown, Testland  ·  +000 000 000 000  ·  someone@example.com  ·  linkedin.com/in/someone",
    "Nationality: Fakeland",
]
PROFILE = "Development practitioner."
EXPERIENCE = [
    {
        "title": "Head of Programme",
        "dates": "Aug 2026 – present",
        "org": "IDI Uganda",
        "place": "Worktown, Testland",
        "bullets": [
            "Lead programme strategy.",
            ("std", "Built an e-procurement system and a dashboard (Looker Studio), using AI-assisted development."),
            ("det", "Built a dashboard that tracks data quality, using AI-assisted development "
                    "(Claude Code) without a dedicated IT team."),
        ],
    },
]
EARLIER = [
    {
        "title": "Associate",
        "dates": "Feb 2015 – Aug 2015",
        "org": "CoNGO",
        "place": "Geneva, Switzerland",
        "bullets": ["Represented CoNGO."],
    },
    {
        "title": "Sergeant, Republic of Korea Army",
        "dates": "Sep 2011 – Jun 2013",
        "org": "Including deployment with NATO ISAF",
        "place": "Charikar, Afghanistan",
        "bullets": ["Interpreter; awarded the Non-Article 5 NATO Medal."],
    },
]
EDUCATION = [
    {"degree": "PhD", "school": "ASU", "year": "2026", "notes": ["Dissertation: X"]},
]
PUBLICATIONS = [
    ("Myanmar", [
        ("The Arakan Army’s Discourse", "LSE blog", "2020", None, "both"),
    ]),
]
PUBLICATIONS_STD_FOOTNOTE = "More on request."
LANGUAGES = [("Korean", "native")]
SKILLS = [
    ("Research", "qualitative methods"),
    ("Digital", "building web applications with AI-assisted development tools (Claude Code), "
                "Google Apps Script and Looker Studio"),
]
HONOURS = [
    ("std", "Best Project Award (2025)"),
    ("det", "Non-Article 5 NATO Medal; US Army Achievement Medal; Commendation, ISAF, 2012"),
]
TRAINING = ["Course, 2026"]
VOLUNTEER = ["Interpreter, 2010"]
REFERENCES = "Available on request."
'''

# Stands in for build_cv.py: same import and build(version, out) interface, no python-docx.
FAKE_BUILD = '''
import cv_data as D

def build(version, out):
    with open(out, "w", encoding="utf-8") as f:
        f.write(version + "\\n" + "\\n".join(D.CONTACT_LINES) + "\\n")
        for e in D.EARLIER:
            f.write(e["title"] + "\\n")
'''


def load_fake(text=FAKE_CV):
    d = tempfile.mkdtemp()
    with open(os.path.join(d, "cv_data.py"), "w", encoding="utf-8") as f:
        f.write(text)
    try:
        return export_cv.load_cv_module(d)
    finally:
        shutil.rmtree(d)


def fake_folder():
    d = tempfile.mkdtemp()
    for name, text in (("cv_data.py", FAKE_CV), ("build_cv.py", FAKE_BUILD)):
        with open(os.path.join(d, name), "w", encoding="utf-8") as f:
            f.write(text)
    return d


def tree_hashes(folder):
    out = {}
    for root, dirs, files in os.walk(folder):
        for name in dirs + files:
            path = os.path.join(root, name)
            rel = os.path.relpath(path, folder)
            if os.path.isdir(path):
                out[rel] = "dir"
            else:
                with open(path, "rb") as f:
                    out[rel] = hashlib.sha256(f.read()).hexdigest()
    return out


def all_text(module):
    return B.module_text(module)


class ContactLineTests(unittest.TestCase):
    def test_expected_shape(self):
        self.assertEqual(B.public_contact_line(LINE), PUBLIC_LINE)

    def test_email_change_flows_through(self):
        line = LINE.replace("someone@example.com", "new.address@example.org")
        self.assertEqual(B.public_contact_line(line),
                         "Testland  ·  new.address@example.org  ·  linkedin.com/in/someone")

    def test_wrong_segment_count(self):
        with self.assertRaisesRegex(B.PublicCvError, "4 segments"):
            B.public_contact_line("Testtown, Testland  ·  someone@example.com  ·  linkedin.com/in/x")

    def test_other_separator(self):
        with self.assertRaisesRegex(B.PublicCvError, "4 segments"):
            B.public_contact_line(LINE.replace("  ·  ", " | "))

    def test_location_without_town(self):
        with self.assertRaisesRegex(B.PublicCvError, "location"):
            B.public_contact_line(LINE.replace("Testtown, Testland", "Testland"))

    def test_country_with_digits(self):
        with self.assertRaisesRegex(B.PublicCvError, "location"):
            B.public_contact_line(LINE.replace("Testland", "Test1and"))

    def test_phone_not_a_phone(self):
        with self.assertRaisesRegex(B.PublicCvError, "phone"):
            B.public_contact_line(LINE.replace("+000 000 000 000", "call me"))

    def test_email_missing(self):
        with self.assertRaisesRegex(B.PublicCvError, "email"):
            B.public_contact_line(LINE.replace("someone@example.com", "nobody"))

    def test_linkedin_missing(self):
        with self.assertRaisesRegex(B.PublicCvError, "LinkedIn"):
            B.public_contact_line(LINE.replace("linkedin.com/in/someone", "example.com"))
        for bad in ("linkedin.com/in/someone extra", "linkedin.com/in/", "linkedin.com/in/a?b=c",
                    "xlinkedin.com/in/someone"):
            with self.assertRaisesRegex(B.PublicCvError, "LinkedIn"):
                B.public_contact_line(LINE.replace("linkedin.com/in/someone", bad))
        self.assertTrue(B.public_contact_line(LINE.replace("in/someone", "in/some-one_2/")))

    def test_phone_like_pattern(self):
        for phone in ("+1 555 010 0000", "+44 (0)20 7946 0000", "+000 000 000 000"):  # privacy-check: allow (fake fixtures)
            self.assertTrue(B.PHONE_LIKE.search("Call " + phone + " today"), phone)
        for text in ("handled 500+ diplomatic correspondences", "20+ meetings", "2021–2024", "+5 pts"):
            self.assertFalse(B.PHONE_LIKE.search(text), text)

    def test_lines_with_and_without_nationality(self):
        lines = [LINE, "Nationality: Fakeland"]
        on = B.public_contact_lines(lines, FLAGS_ON)
        self.assertEqual(on, [PUBLIC_LINE, "Nationality: Fakeland"])
        off = B.public_contact_lines(lines, dict(FLAGS_ON, showNationality=False))
        self.assertEqual(off, on[:1])

    def test_unexpected_extra_line(self):
        with self.assertRaisesRegex(B.PublicCvError, "CONTACT_LINES"):
            B.public_contact_lines([LINE, "Nationality: X", "Phone: 123"], FLAGS_ON)
        with self.assertRaisesRegex(B.PublicCvError, "CONTACT_LINES"):
            B.public_contact_lines([LINE, "Born: 1990"], FLAGS_ON)

    # ---- smaller cases ----

    def test_nationality_line_rebuilt_from_its_value(self):
        self.assertEqual(B.public_contact_lines([LINE, "  Nationality:   Fakeland  "], FLAGS_ON)[1],
                         "Nationality: Fakeland")
        for bad in ("Nationality: Fakeland  ·  0000 000 000", "Nationality: Fakeland 0000000",  # privacy-check: allow (fake fixtures)
                    "Nationality: Fakeland \u0660\u0660\u0660", "Nationality: "):
            with self.assertRaisesRegex(B.PublicCvError, "ationality", msg=bad):
                B.public_contact_lines([LINE, bad], FLAGS_ON)

    def test_phone_like_pattern_more_forms(self):
        for phone in ("0000 000 0000", "00000 000 000 000", "0000-000-000", "000 000 0000"):  # privacy-check: allow (fake fixtures)
            self.assertTrue(B.PHONE_LIKE.search(B.ascii_digits("Call " + phone + " today")), phone)
        wide = "\uff0b\uff10\uff10\uff10 \uff10\uff10\uff10 \uff10\uff10\uff10 \uff10\uff10\uff10"
        self.assertTrue(B.PHONE_LIKE.search(B.ascii_digits("Call " + wide)), "full-width digits")
        for text in ("handled 500+ diplomatic correspondences", "2021–2024", "pages 101–120", "ISBN 978"):
            self.assertFalse(B.PHONE_LIKE.search(B.ascii_digits(text)), text)

    def test_phone_digits_in_other_scripts_are_found(self):
        phone = "+000 000 000 000"
        arabic = "\u0660" * 12  # Arabic-Indic zeros
        self.assertTrue(B.phone_problems("Reach me: " + arabic, "", phone))
        self.assertTrue(B.phone_problems("Reach me: \uff10" * 1 + "\uff10" * 11, "", phone))
        self.assertEqual(B.phone_problems("Nothing here, 2021–2024.", "", phone), [])

    def test_phone_glued_onto_email_or_linkedin_is_refused(self):
        for old, new, needle in (("someone@example.com", "someone0000000@example.com", "email"),  # privacy-check: allow (fake fixtures)
                                 ("linkedin.com/in/someone", "linkedin.com/in/someone-0000000", "LinkedIn")):  # privacy-check: allow (fake fixtures)
            with self.assertRaisesRegex(B.PublicCvError, needle):
                B.public_contact_line(LINE.replace(old, new))
        self.assertTrue(B.public_contact_line(LINE.replace("someone@", "someone2026@")))


class FlagTests(unittest.TestCase):
    def setUp(self):
        self.cv = load_fake()

    def test_all_on_keeps_everything_but_contact(self):
        pub = B.public_module(self.cv, FLAGS_ON)
        for name in ("PROFILE", "EXPERIENCE", "EARLIER", "EDUCATION", "PUBLICATIONS", "SKILLS",
                     "HONOURS", "TRAINING", "VOLUNTEER", "LANGUAGES", "REFERENCES", "NAME",
                     "PUBLICATIONS_STD_FOOTNOTE"):
            self.assertEqual(getattr(pub, name), getattr(self.cv, name), name)
        self.assertEqual(pub.CONTACT_LINES, [PUBLIC_LINE, "Nationality: Fakeland"])

    def test_original_module_untouched(self):
        before = all_text(self.cv)
        B.public_module(self.cv, {k: False for k in FLAGS_ON})
        self.assertEqual(all_text(self.cv), before)

    def test_nationality_off(self):
        pub = B.public_module(self.cv, dict(FLAGS_ON, showNationality=False))
        self.assertNotIn("Nationality", all_text(pub))
        self.assertIn("Sergeant", all_text(pub))

    def test_military_off(self):
        pub = B.public_module(self.cv, dict(FLAGS_ON, showMilitary=False))
        text = all_text(pub)
        for word in ("Sergeant", "NATO", "ISAF", "US Army"):
            self.assertNotIn(word, text)
        self.assertEqual([e["title"] for e in pub.EARLIER], ["Associate"])
        self.assertEqual(pub.HONOURS, [("std", "Best Project Award (2025)")])
        self.assertIn("The Arakan Army’s Discourse", text)  # a title, not military service
        self.assertIn("AI-assisted", text)
        self.assertIn("Nationality", text)

    def test_ai_off(self):
        pub = B.public_module(self.cv, dict(FLAGS_ON, showAiTools=False))
        text = all_text(pub)
        for word in ("AI-assisted", "Claude Code", " AI "):
            self.assertNotIn(word, text)
        self.assertEqual(pub.EXPERIENCE[0]["bullets"], [
            "Lead programme strategy.",
            ("std", "Built an e-procurement system and a dashboard (Looker Studio)."),
            ("det", "Built a dashboard that tracks data quality."),
        ])
        self.assertEqual(pub.SKILLS[1], ("Digital", "building web applications with "
                                                    "Google Apps Script and Looker Studio"))
        self.assertIn("Sergeant", text)

    def test_every_flag_state(self):
        for flags in ALL_FLAGS:
            pub = B.public_module(self.cv, flags)
            text = all_text(pub)
            self.assertNotIn("+000 000 000 000", text)
            self.assertFalse(any("Testtown" in l for l in pub.CONTACT_LINES))
            self.assertEqual("Nationality" in text, flags["showNationality"], flags)
            self.assertEqual("Sergeant" in text, flags["showMilitary"], flags)
            self.assertEqual("AI-assisted" in text, flags["showAiTools"], flags)

    def test_leftover_ai_mention_fails(self):
        cv = load_fake(FAKE_CV.replace('PROFILE = "Development practitioner."',
                                       'PROFILE = "Practitioner who builds with AI tools."'))
        with self.assertRaisesRegex(B.PublicCvError, "AI-tool mention"):
            B.public_module(cv, dict(FLAGS_ON, showAiTools=False))

    def test_bad_flags(self):
        with self.assertRaisesRegex(B.PublicCvError, "showMilitary"):
            B.public_module(self.cv, {"showNationality": True, "showAiTools": True})

    def test_unknown_item_shape(self):
        cv = load_fake(FAKE_CV.replace('TRAINING = ["Course, 2026"]', 'TRAINING = [("xx", "Course")]'))
        with self.assertRaisesRegex(B.PublicCvError, "unknown"):
            B.public_module(cv, FLAGS_ON)


class ReadOnlySourceTests(unittest.TestCase):
    def test_fake_folder_never_written(self):
        src = fake_folder()
        out = tempfile.mkdtemp()
        try:
            before = tree_hashes(src)
            docx = os.path.join(out, "cv.docx")
            B.build_docx(src, FLAGS_ON, docx, scrub=False)
            self.assertEqual(tree_hashes(src), before)
            self.assertFalse(os.path.exists(os.path.join(src, "__pycache__")))
            with open(docx, encoding="utf-8") as f:
                built = f.read()
            self.assertTrue(built.startswith("standard\n" + PUBLIC_LINE + "\n"))
            self.assertNotIn("+000", built)
            # build_cv must not keep the public stand-in, nor the real module, cached afterwards
            self.assertNotIn("cv_data", sys.modules)
            self.assertNotIn("build_cv", sys.modules)
        finally:
            shutil.rmtree(src)
            shutil.rmtree(out)

    def test_fake_folder_military_off_reaches_build(self):
        src = fake_folder()
        out = tempfile.mkdtemp()
        try:
            docx = os.path.join(out, "cv.docx")
            B.build_docx(src, dict(FLAGS_ON, showMilitary=False), docx, scrub=False)
            with open(docx, encoding="utf-8") as f:
                self.assertNotIn("Sergeant", f.read())
        finally:
            shutil.rmtree(src)
            shutil.rmtree(out)

    def test_no_configuration_stops(self):
        env = dict(os.environ)
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run([sys.executable, SCRIPT, "--config", os.path.join(d, "none.json")],
                               capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 1)
        self.assertIn("no CV source folder", r.stderr)
        self.assertIn("cvSource", r.stderr)


@unittest.skipUnless(REAL_CVSRC, "real-CV tests skipped: no cvSource with cv_data.py in site.local.json")
class RealCvDataTests(unittest.TestCase):
    def test_every_flag_state_on_real_data(self):
        before = B.snapshot(REAL_CVSRC)
        cv = B.load_source(REAL_CVSRC)
        town, phone = B.contact_parts(cv.CONTACT_LINES[0])  # real values, never written here
        digits = "".join(c for c in phone if c.isdigit())
        for flags in ALL_FLAGS:
            pub = B.public_module(cv, flags)
            text = B.module_text(pub)
            self.assertEqual(pub.CONTACT_LINES[0],
                             "Uganda  ·  dr.sinmyung.park@gmail.com  ·  linkedin.com/in/sinmyungpark")
            self.assertNotIn(phone, text)
            self.assertNotIn(digits[-9:], "".join(c for c in text if c.isdigit()))
            self.assertFalse(any(town in l for l in pub.CONTACT_LINES))
            self.assertEqual("Nationality" in text, flags["showNationality"])
            self.assertEqual("Sergeant" in text, flags["showMilitary"])
            self.assertEqual("AI-assisted" in text, flags["showAiTools"])
            if not flags["showAiTools"]:  # the e-procurement bullet stays, without the AI phrase
                self.assertIn("Led the digitalisation of operations", text)
        self.assertEqual(B.snapshot(REAL_CVSRC), before)
        self.assertFalse(os.path.exists(os.path.join(REAL_CVSRC, "__pycache__")))


@unittest.skipUnless(REAL_BUILD and HAS_DOCX, "real-CV tests skipped: no complete cvSource (cv_data.py, build_cv.py) or no python-docx")
class RealCvTests(unittest.TestCase):
    def test_real_docx_build_leaves_source_alone(self):
        before = B.snapshot(REAL_CVSRC)
        out = tempfile.mkdtemp()
        try:
            docx = os.path.join(out, "cv.docx")
            B.build_docx(REAL_CVSRC, FLAGS_ON, docx)
            self.assertEqual(B.snapshot(REAL_CVSRC), before)
            self.assertFalse(os.path.exists(os.path.join(REAL_CVSRC, "__pycache__")))
            import docx as python_docx
            d = python_docx.Document(docx)
            text = "\n".join(p.text for p in d.paragraphs)
            town, phone = B.contact_parts(B.load_source(REAL_CVSRC).CONTACT_LINES[0])
            self.assertIn("Uganda  ·  dr.sinmyung.park@gmail.com  ·  linkedin.com/in/sinmyungpark", text)
            self.assertNotIn(phone, text)
            self.assertNotIn(phone.split()[0], text)  # the country code
            self.assertFalse(any(town in l and "@" in l for l in text.splitlines()))
            self.assertIn("Nationality: ", text)
            cp = d.core_properties
            self.assertEqual(cp.title, B.TITLE)
            self.assertEqual(cp.author, B.AUTHOR)
            for field in ("subject", "keywords", "comments", "category", "last_modified_by",
                          "content_status", "identifier", "version"):
                self.assertFalse(getattr(cp, field), field)
        finally:
            shutil.rmtree(out)


if __name__ == "__main__":
    unittest.main()
