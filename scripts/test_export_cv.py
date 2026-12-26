"""Tests for export_cv.py. Run from the site root:

    python3 -m unittest scripts/test_export_cv.py -v
"""
import contextlib
import io
import itertools
import json
import os
import subprocess
import sys
import tempfile
import textwrap
import unittest

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import export_cv  # noqa: E402

SCRIPT = os.path.join(HERE, "export_cv.py")
# The real CV folder comes from the git-ignored site.local.json (see site.local.example.json).
def real_source(path, *needed):
    """The configured CV folder when it holds every file the real-CV tests need, else None (they skip)."""
    if not path or not os.path.isdir(path):
        return None
    return path if all(os.path.isfile(os.path.join(path, n)) for n in needed) else None


REAL_CVSRC = real_source(export_cv.local_config().get("cvSource"), "cv_data.py")
FLAGS_OFF = {"showNationality": False, "showMilitary": False, "showAiTools": False}
FLAGS_ON = {k: True for k in FLAGS_OFF}
ALL_FLAGS = [dict(zip(FLAGS_OFF, v)) for v in itertools.product([False, True], repeat=3)]

# A small stand-in for cv_data.py with the same shapes as the real file. Fake values only:
# the real contact details are read from the CV source at run time.
FAKE_CV = '''
NAME = "TEST PERSON, PhD"
CONTACT_LINES = [
    "Testtown, Testland  ·  +000 000 000 000  ·  someone@example.com",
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
            ("std", "a"),
            ("det", "b"),
            "c",
            ("det", "Built a dashboard that tracks data quality, using AI-assisted development "
                    "(Claude Code) without a dedicated IT team."),
        ],
    },
    {
        "title": "Project Manager",
        "dates": "Jan 2025 – Dec 2026",
        "org": "Short org",
        "org_det": "Long detailed org",
        "place": "Fort Portal, Uganda",
        "bullets": ["Managed a programme."],
    },
]
EARLIER = [
    {
        "title": "Associate",
        "dates": "Feb 2015 – Aug 2015",
        "org": "Conference of NGOs in Consultative Relationship with the United Nations (CoNGO)",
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
    {"degree": "MSc", "school": "LSE", "year": "2017", "notes": [("det", "Dissertation: Y"), ("std", "zz")]},
]
PUBLICATIONS = [
    ("Under review", [
        ("A Book", "Publisher", "under review", None, "std", "book"),
        ("A Book", "Publisher, Series", "under review", None, "det", "book"),
        ("An Article", "Journal", "under review", None, "both"),
    ]),
    ("Commentary", [
        ("Short Piece", "The Diplomat", "July 2026", "A note", "det"),
    ]),
]
PUBLICATIONS_STD_FOOTNOTE = "Full list on request."
LANGUAGES = [("Korean", "native"), ("English", "fluent")]
SKILLS = [
    ("Programme management", "design, M&E"),
    ("Digital", "building web applications and dashboards with AI-assisted development tools "
                "(Claude Code), Google Apps Script and Looker Studio"),
]
HONOURS = [
    ("std", "Short award line"),
    ("det", "Best Project Award, 2025"),
    ("det", "Non-Article 5 NATO Medal; US Army Achievement Medal; Commendation, ISAF, 2012"),
]
TRAINING = ["Course A, 2026"]
VOLUNTEER = ["Volunteer interpreter, G20 Seoul Summit (2010)"]
REFERENCES = "Available on request."
'''


def write_fake(tmp, source=FAKE_CV):
    with open(os.path.join(tmp, "cv_data.py"), "w", encoding="utf-8") as f:
        f.write(textwrap.dedent(source))


def run_script(cvsrc, out, flags=None):
    args = [sys.executable, SCRIPT, "--cvsrc", cvsrc, "--out", out,
            "--urls", os.path.join(cvsrc, "no_urls.json")]
    if flags is not None:
        flags_path = os.path.join(os.path.dirname(out), "privacy.json")
        with open(flags_path, "w") as f:
            json.dump(flags, f)
        args += ["--privacy", flags_path]
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    return subprocess.run(args, capture_output=True, text=True, env=env)


class FakeCvTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = self._tmp.name
        write_fake(self.tmp)

    def tearDown(self):
        self._tmp.cleanup()

    def export(self, flags=FLAGS_OFF, urls=None):
        module = export_cv.load_cv_module(self.tmp)
        return export_cv.apply_privacy(export_cv.build_cv(module, urls or {}), flags)

    def test_det_resolution(self):
        self.assertIsNone(export_cv.resolve(("std", "a"), "det"))
        self.assertEqual(export_cv.resolve(("det", "b"), "det"), "b")
        self.assertEqual(export_cv.resolve("c", "det"), "c")
        cv = self.export()
        self.assertEqual(cv["experience"][0]["bullets"][:2], ["b", "c"])
        self.assertEqual(cv["experience"][1]["org"], "Long detailed org")
        self.assertEqual(cv["education"][1]["notes"], ["Dissertation: Y"])
        self.assertEqual(cv["honours"], ["Best Project Award, 2025"])

    def test_publications_dedup(self):
        cv = self.export(urls={"Short Piece": "https://example.org/short"})
        groups = cv["publications"]
        self.assertEqual([g["group"] for g in groups], ["Under review", "Commentary"])
        items = groups[0]["items"]
        self.assertEqual([i["title"] for i in items], ["A Book", "An Article"])
        self.assertEqual(items[0]["outlet"], "Publisher, Series")
        self.assertTrue(items[0]["isBook"])
        self.assertFalse(items[1]["isBook"])
        self.assertIsNone(items[1]["note"])
        self.assertIsNone(items[1]["url"])
        self.assertEqual(groups[1]["items"][0], {
            "title": "Short Piece", "outlet": "The Diplomat", "date": "July 2026",
            "note": "A note", "isBook": False, "url": "https://example.org/short",
        })

    def test_contact_never_exported(self):
        module = export_cv.load_cv_module(self.tmp)
        contact_place, phone, email = [p.strip() for p in module.CONTACT_LINES[0].split("·")]
        for flags in ALL_FLAGS:
            cv = self.export(flags)
            text = json.dumps(cv, ensure_ascii=False)
            for needle in ("+000", phone, email, "someone@example.com",
                           module.CONTACT_LINES[0], "Nationality:", module.CONTACT_LINES[1]):
                self.assertNotIn(needle, text, flags)
            # The fixture's contact place is no workplace place, so it appears nowhere.
            self.assertNotIn(contact_place, text, flags)
            self.assertNotIn(contact_place.split(",")[0], text, flags)
        # Workplace places are exported as written in cv_data.py.
        self.assertEqual(self.export()["experience"][0]["place"], "Worktown, Testland")
        # A contact segment leaking into any exported field stops the export.
        write_fake(self.tmp, FAKE_CV.replace('"c",', '"Email someone@example.com",'))
        with self.assertRaisesRegex(export_cv.ExportError, "someone@example.com"):
            self.export()

    def test_contact_place_that_is_also_a_workplace_place_stays_in_that_field(self):
        write_fake(self.tmp, FAKE_CV.replace('"place": "Worktown, Testland"', '"place": "Testtown, Testland"'))
        for flags in ALL_FLAGS:
            cv = self.export(flags)
            self.assertEqual(cv["experience"][0]["place"], "Testtown, Testland", flags)
            outside = {k: v for k, v in cv.items() if k not in ("experience", "earlier")}
            self.assertNotIn("Testtown", json.dumps(outside, ensure_ascii=False), flags)

    def test_nationality_only_when_flag_on(self):
        for flags in ALL_FLAGS:
            cv = self.export(flags)
            if flags["showNationality"]:
                self.assertEqual(cv["nationality"], "Fakeland", flags)
            else:
                self.assertNotIn("nationality", cv, flags)
        # The value is parsed from the "Nationality: ..." line, not hardcoded.
        write_fake(self.tmp, FAKE_CV.replace("Nationality: Fakeland", "Nationality: Testland"))
        self.assertEqual(self.export(FLAGS_ON)["nationality"], "Testland")
        self.assertNotIn("nationality", self.export())

    def test_nationality_guard(self):
        module = export_cv.load_cv_module(self.tmp)
        cv = export_cv.build_cv(module, {})
        # Exactly the parsed value, in exactly the nationality field, passes the guard.
        export_cv.check_contact(cv, module.CONTACT_LINES)
        # Any other value in that field fails it.
        for bad in ("Testland", "Fakeland  ·  +000 000 000 000", "+000 000 000 000"):
            with self.assertRaisesRegex(export_cv.ExportError, "nationality"):
                export_cv.check_contact(dict(cv, nationality=bad), module.CONTACT_LINES)
        # The whole "Nationality: ..." line anywhere else still fails it.
        leaked = json.loads(json.dumps(cv))
        leaked["volunteer"].append("Nationality: Fakeland")
        with self.assertRaisesRegex(export_cv.ExportError, "Nationality: Fakeland"):
            export_cv.check_contact(leaked, module.CONTACT_LINES)
        # No "Nationality: ..." line in CONTACT_LINES is an unknown shape.
        write_fake(self.tmp, FAKE_CV.replace('    "Nationality: Fakeland",\n', ""))
        with self.assertRaisesRegex(export_cv.ExportError, "Nationality"):
            self.export(FLAGS_ON)

    def test_flags_default_off(self):
        cv = self.export()
        text = json.dumps(cv, ensure_ascii=False)
        for word in ("Nationality", "Sergeant", "ISAF", "NATO", "Army", "Claude Code", "AI-assisted"):
            self.assertNotIn(word, text)
        self.assertEqual([e["title"] for e in cv["earlier"]], ["Associate"])
        self.assertEqual(cv["honours"], ["Best Project Award, 2025"])
        self.assertEqual(
            cv["experience"][0]["bullets"][2],
            "Built a dashboard that tracks data quality.",
        )
        self.assertEqual(
            dict(cv["skills"])["Digital"],
            "building web applications and dashboards with Google Apps Script and Looker Studio",
        )

    def test_ai_line_dropped_when_phrase_removal_not_clean(self):
        cv = {"experience": [{"title": "T", "dates": "", "org": "", "place": "",
                              "bullets": ["Keep me.", "Used Claude Code daily."]}],
              "earlier": [], "skills": [["Digital", "Claude Code only"], ["Other", "Excel"]],
              "honours": [], "name": "", "profile": "", "education": [], "publications": [],
              "languages": [], "training": [], "volunteer": []}
        out = export_cv.apply_privacy(cv, FLAGS_OFF)
        self.assertEqual(out["experience"][0]["bullets"], ["Keep me."])
        self.assertEqual(out["skills"], [["Other", "Excel"]])

    def test_flags_on(self):
        mil = json.dumps(self.export(dict(FLAGS_OFF, showMilitary=True)), ensure_ascii=False)
        self.assertIn("Sergeant, Republic of Korea Army", mil)
        self.assertIn("Non-Article 5 NATO Medal; US Army Achievement Medal", mil)
        self.assertNotIn("Claude Code", mil)

        ai = self.export(dict(FLAGS_OFF, showAiTools=True))
        ai_text = json.dumps(ai, ensure_ascii=False)
        self.assertIn("using AI-assisted development (Claude Code) without a dedicated IT team", ai_text)
        self.assertIn("AI-assisted development tools (Claude Code)", dict(ai["skills"])["Digital"])
        self.assertNotIn("Sergeant", ai_text)

        # Nationality adds exactly one field and changes nothing else.
        nat = self.export(dict(FLAGS_OFF, showNationality=True))
        self.assertEqual(nat.pop("nationality"), "Fakeland")
        self.assertEqual(nat, self.export())

        # Each flag off removes what it gates; all on restores everything.
        on = self.export(FLAGS_ON)
        self.assertEqual([e["title"] for e in on["earlier"]],
                         ["Associate", "Sergeant, Republic of Korea Army"])
        self.assertEqual(on["honours"][-1],
                         "Non-Article 5 NATO Medal; US Army Achievement Medal; Commendation, ISAF, 2012")
        self.assertEqual(on["experience"][0]["bullets"][2],
                         "Built a dashboard that tracks data quality, using AI-assisted development "
                         "(Claude Code) without a dedicated IT team.")

    def test_script_writes_json(self):
        out = os.path.join(self.tmp, "out", "cv.json")
        os.makedirs(os.path.dirname(out))
        res = run_script(self.tmp, out, FLAGS_OFF)
        self.assertEqual(res.returncode, 0, res.stderr)
        with open(out, encoding="utf-8") as f:
            data = json.load(f)
        self.assertEqual(sorted(data), sorted([
            "name", "profile", "experience", "earlier", "assignments", "education", "publications",
            "languages", "skills", "honours", "training", "volunteer"]))
        self.assertEqual(data["languages"], [["Korean", "native"], ["English", "fluent"]])
        res = run_script(self.tmp, out, FLAGS_ON)
        self.assertEqual(res.returncode, 0, res.stderr)
        with open(out, encoding="utf-8") as f:
            data = json.load(f)
        self.assertEqual(data["nationality"], "Fakeland")
        self.assertEqual(list(data)[:2], ["name", "nationality"])

    def assert_fails(self, source, needle):
        write_fake(self.tmp, source)
        out = os.path.join(self.tmp, "cv.json")
        res = run_script(self.tmp, out, FLAGS_OFF)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn(needle, res.stderr)
        self.assertFalse(os.path.exists(out))

    def test_unknown_shape_fails(self):
        self.assert_fails(FAKE_CV.replace('("det", "b")', '("xyz", "b")'), "xyz")
        self.assert_fails(
            FAKE_CV.replace('("An Article", "Journal", "under review", None, "both")',
                            '("An Article", "Journal", "under review", "both")'),
            "An Article")
        self.assert_fails(FAKE_CV + '\nPHONE_NUMBERS = ["x"]\n', "PHONE_NUMBERS")
        self.assert_fails(FAKE_CV.replace('"org_det": "Long detailed org",',
                                          '"org_det": "Long detailed org", "salary": "x",'),
                          "salary")

    # ---- smaller cases ----

    def test_military_entry_dropped_when_any_field_mentions_it(self):
        entries = [
            '{"title": "Interpreter", "dates": "2010", "org": "An office", "place": "Somewhere", '
            '"bullets": ["Served with the Army as an interpreter.", "Translated documents."]}',
            '{"title": "Liaison", "dates": "2009", "org": "An office", "place": "ISAF headquarters", '
            '"bullets": ["Translated documents."]}',
        ]
        write_fake(self.tmp, FAKE_CV.replace("EARLIER = [", "EARLIER = [" + ", ".join(entries) + ","))
        off = self.export(dict(FLAGS_ON, showMilitary=False))
        self.assertEqual([e["title"] for e in off["earlier"]], ["Associate"])
        on = self.export(FLAGS_ON)
        self.assertEqual([e["title"] for e in on["earlier"]][:2], ["Interpreter", "Liaison"])

    def test_phone_in_other_spacings_or_its_tokens_stops_the_export(self):
        for leak in ("Reach me on 000000000000.", "Reach me on 000-000-000-000.",  # privacy-check: allow (fake fixtures)
                     "Reach me on 0 000 000 000.", "Code +000 then.", "Write to someone@example.com."):  # privacy-check: allow (fake fixtures)
            write_fake(self.tmp, FAKE_CV.replace('"c",', '%r,' % leak))
            with self.assertRaisesRegex(export_cv.ExportError, "contact detail", msg=leak):
                self.export(FLAGS_ON)

    def test_contact_place_allowed_only_in_place_and_org(self):
        for field in ('"c",', 'PROFILE = "Development practitioner."'):
            leak = ('"Worked from Testtown.",' if field == '"c",'
                    else 'PROFILE = "Practitioner in Testtown, Testland."')
            write_fake(self.tmp, FAKE_CV.replace(field, leak))
            with self.assertRaisesRegex(export_cv.ExportError, "contact place", msg=field):
                self.export(FLAGS_ON)
        write_fake(self.tmp, FAKE_CV.replace('"org": "Short org"', '"org": "Testtown District Office"'))
        self.assertEqual(self.export(FLAGS_ON)["experience"][1]["org"], "Long detailed org")
        write_fake(self.tmp, FAKE_CV.replace('"org_det": "Long detailed org",', '"org_det": "Testtown District Office",'))
        self.assertEqual(self.export(FLAGS_ON)["experience"][1]["org"], "Testtown District Office")

    def test_text_fields_must_be_strings(self):
        cases = [
            ('NAME = "TEST PERSON, PhD"', "NAME = 7", "NAME"),
            ('PROFILE = "Development practitioner."', "PROFILE = None", "PROFILE"),
            ('("An Article", "Journal", "under review", None, "both")',
             '(5, "Journal", "under review", None, "both")', "PUBLICATIONS"),
            ('("An Article", "Journal", "under review", None, "both")',
             '("An Article", ["Journal"], "under review", None, "both")', "An Article"),
            ('("An Article", "Journal", "under review", None, "both")',
             '("An Article", "Journal", 2026, None, "both")', "An Article"),
            ('("Short Piece", "The Diplomat", "July 2026", "A note", "det")',
             '("Short Piece", "The Diplomat", "July 2026", 3, "det")', "Short Piece"),
        ]
        for old, new, needle in cases:
            write_fake(self.tmp, FAKE_CV.replace(old, new))
            with self.assertRaisesRegex(export_cv.ExportError, needle, msg=new):
                self.export(FLAGS_ON)

    def test_underscore_upper_case_names_are_not_exempt(self):
        write_fake(self.tmp, FAKE_CV + '\n_PRIVATE_NOTES = ["x"]\n')
        with self.assertRaisesRegex(export_cv.ExportError, "_PRIVATE_NOTES"):
            self.export(FLAGS_ON)

    def test_nationality_with_digits_is_refused(self):
        write_fake(self.tmp, FAKE_CV.replace("Nationality: Fakeland", "Nationality: Fakeland 0000000"))
        with self.assertRaisesRegex(export_cv.ExportError, "nationality"):
            self.export(FLAGS_ON)

    def test_unreadable_nationality_line_fails_even_with_the_flag_off(self):
        # documented fail-safe: CONTACT_LINES must keep its known shape whatever the flags say
        write_fake(self.tmp, FAKE_CV.replace("Nationality: Fakeland", "Citizen of Fakeland"))
        with self.assertRaisesRegex(export_cv.ExportError, "Nationality"):
            self.export(FLAGS_OFF)

    def test_flag_rules_ignore_case_and_know_more_ai_tools(self):
        import cv_privacy
        off = dict(FLAGS_ON, showMilitary=False, showAiTools=False)
        for line in ("Served in the army.", "Completed military service in 2013.", "SERGEANT, signals",
                     "Drafted with ai-assisted tools.", "Used ChatGPT for drafts.", "Built with A.I. help.",
                     "Wrote prompts for an LLM.", "Used Claude for coding."):
            self.assertIsNone(cv_privacy.strip_line(line, off), line)
        for line in ("The Arakan army and the state.", "Maintained a database.", "Said goodbye."):
            self.assertEqual(cv_privacy.strip_line(line, off), line)


class PublicWordingTests(unittest.TestCase):
    def test_the_public_cv_keeps_its_own_wording_at_any_depth(self):
        master, public = export_cv.PUBLIC_WORDING[0]
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "cv_data.py"), "w", encoding="utf-8") as f:
                f.write("EXPERIENCE = [{'bullets': [('det', 'Lead (120 staff, %s.'), 'other']}]\n" % master)
            m = export_cv.load_cv_module(d)
        self.assertEqual(m.EXPERIENCE, [{"bullets": [("det", "Lead (120 staff, %s." % public), "other"]}])

    def test_wording_already_public_is_left_alone(self):
        public = export_cv.PUBLIC_WORDING[0][1]
        self.assertEqual(export_cv.public_wording(public), public)


class LocalConfigTests(unittest.TestCase):
    """The CV folder is never written in the repository: --cvsrc, or cvSource in site.local.json."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = self._tmp.name
        write_fake(self.tmp)
        self.saved = export_cv.LOCAL_CONFIG

    def tearDown(self):
        export_cv.LOCAL_CONFIG = self.saved
        self._tmp.cleanup()

    def test_no_configured_cv_source_stops_and_names_the_file(self):
        export_cv.LOCAL_CONFIG = os.path.join(self.tmp, "site.local.json")
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = export_cv.main(["--out", os.path.join(self.tmp, "cv.json")])
        self.assertEqual(code, 1)
        self.assertIn("site.local.json", err.getvalue())
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "cv.json")))

    def test_cv_source_from_local_config(self):
        export_cv.LOCAL_CONFIG = os.path.join(self.tmp, "site.local.json")
        with open(export_cv.LOCAL_CONFIG, "w", encoding="utf-8") as f:
            json.dump({"cvSource": self.tmp}, f)
        out = os.path.join(self.tmp, "cv.json")
        with contextlib.redirect_stdout(io.StringIO()):
            code = export_cv.main(["--out", out, "--urls", os.path.join(self.tmp, "no_urls.json")])
        self.assertEqual(code, 0)
        self.assertTrue(os.path.exists(out))


class RealSourceTests(unittest.TestCase):
    def test_an_incomplete_or_missing_source_makes_the_real_tests_skip(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(real_source(None, "cv_data.py"))
            self.assertIsNone(real_source(os.path.join(tmp, "missing"), "cv_data.py"))
            self.assertIsNone(real_source(tmp, "cv_data.py"))
            open(os.path.join(tmp, "cv_data.py"), "w").close()
            self.assertEqual(real_source(tmp, "cv_data.py"), tmp)


@unittest.skipUnless(REAL_CVSRC, "real-CV tests skipped: no cvSource with cv_data.py in site.local.json")
class RealCvTests(unittest.TestCase):
    def test_real_cv_exports(self):
        had_cache = os.path.exists(os.path.join(REAL_CVSRC, "__pycache__"))
        module = export_cv.load_cv_module(REAL_CVSRC)
        cv = export_cv.apply_privacy(export_cv.build_cv(module, {}), FLAGS_OFF)
        self.assertEqual(len(cv["experience"]), 4)
        self.assertEqual(len(cv["education"]), 3)
        self.assertEqual(len(cv["publications"]), 3)
        text = json.dumps(cv, ensure_ascii=False)
        # "Arakan Army" is a Myanmar armed group named in publication titles, not military service.
        self.assertIn("Arakan Army", text)
        text = text.replace("Arakan Army", "Arakan")
        contact_place, phone = [p.strip() for p in module.CONTACT_LINES[0].split("·")[:2]]
        # The contact place appears nowhere outside place and organisation fields.
        outside = json.loads(json.dumps(cv))
        for section in ("experience", "earlier", "assignments"):
            for e in outside[section]:
                e["place"] = e["org"] = ""
        self.assertNotIn(contact_place.split(",")[0].strip(), json.dumps(outside, ensure_ascii=False))
        for word in (phone, phone.split()[0], "Nationality", "Sergeant", "ISAF", "NATO",
                     "Army", "Claude Code", "AI-assisted", "@gmail"):
            self.assertNotIn(word, text)
        self.assertNotIn("nationality", cv)
        if not had_cache:
            self.assertFalse(os.path.exists(os.path.join(REAL_CVSRC, "__pycache__")))

    def test_real_cv_flags_on(self):
        had_cache = os.path.exists(os.path.join(REAL_CVSRC, "__pycache__"))
        module = export_cv.load_cv_module(REAL_CVSRC)
        cv = export_cv.apply_privacy(export_cv.build_cv(module, {}), FLAGS_ON)
        self.assertEqual(cv["nationality"], "Republic of Korea")
        text = json.dumps(cv, ensure_ascii=False)
        phone = module.CONTACT_LINES[0].split("·")[1].strip()
        for word in (phone, phone.split()[0], "@gmail", "linkedin", "Nationality:"):
            self.assertNotIn(word, text)
        self.assertIn("Sergeant, Republic of Korea Army", [e["title"] for e in cv["earlier"]])
        self.assertIn("Claude Code", dict(cv["skills"])["Digital"])
        if not had_cache:
            self.assertFalse(os.path.exists(os.path.join(REAL_CVSRC, "__pycache__")))


if __name__ == "__main__":
    unittest.main()
