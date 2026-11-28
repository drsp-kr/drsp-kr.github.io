"""Tests for privacy_source.py, the read-only bridge to the pre-publish check. Run from the site root:

    <cv python> -m unittest scripts/test_privacy_source.py -v

Fixtures use fake values only (a stand-in cv_data.py in a temporary folder).
"""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cv_privacy  # noqa: E402

SCRIPT = os.path.join(HERE, "privacy_source.py")
LINE = "Testtown, Testland  ·  +000 000 000 000  ·  someone@example.com  ·  linkedin.com/in/someone"


def run(*args):
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="")  # the script itself must not write bytecode
    return subprocess.run([sys.executable, SCRIPT, *args], capture_output=True, text=True, env=env)


class PatternTests(unittest.TestCase):
    def test_patterns_are_the_shared_rules(self):
        r = run("patterns")
        self.assertEqual(r.returncode, 0, r.stderr)
        rules = {x["flag"]: x["pattern"] for x in json.loads(r.stdout)["flagRules"]}
        self.assertEqual(rules["showMilitary"], cv_privacy.MILITARY.pattern)
        self.assertEqual(rules["showAiTools"], cv_privacy.AI_TOOLS.pattern)
        self.assertEqual(set(rules), set(cv_privacy.FLAG_KEYS))
        cases = {x["flag"]: x.get("ignoreCase", False) for x in json.loads(r.stdout)["flagRules"]}
        self.assertEqual(cases, {"showMilitary": True, "showAiTools": True, "showNationality": False})


class PrivateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cv = os.path.join(self.tmp.name, "cv")
        os.mkdir(self.cv)
        with open(os.path.join(self.cv, "cv_data.py"), "w", encoding="utf-8") as f:
            f.write("CONTACT_LINES = [%r, 'Nationality: Testlandic']\n" % LINE)
        self.config = os.path.join(self.tmp.name, "site.local.json")
        with open(self.config, "w", encoding="utf-8") as f:
            json.dump({"cvSource": self.cv}, f)

    def tearDown(self):
        self.tmp.cleanup()

    def test_values_from_the_contact_lines_and_the_folder_left_alone(self):
        before = sorted(os.listdir(self.cv))
        r = run("private", "--config", self.config)
        self.assertEqual(r.returncode, 0, r.stderr)
        v = json.loads(r.stdout)
        self.assertEqual(v["town"], "Testtown")
        self.assertEqual(v["phone"], "+000 000 000 000")
        self.assertEqual(v["location"], "Testtown, Testland")
        self.assertEqual(v["contactLine"], LINE)
        self.assertEqual(v["nationality"], "Testlandic")
        self.assertEqual(sorted(os.listdir(self.cv)), before)
        self.assertFalse(os.path.exists(os.path.join(self.cv, "__pycache__")))

    def test_no_source_exits_2_and_prints_no_value(self):
        r = run("private", "--config", os.path.join(self.tmp.name, "missing.json"))
        self.assertEqual(r.returncode, 2)
        self.assertEqual(r.stdout, "")

    def test_a_malformed_contact_line_fails_without_echoing_it(self):
        with open(os.path.join(self.cv, "cv_data.py"), "w", encoding="utf-8") as f:
            f.write("CONTACT_LINES = ['Testtown  ·  +000 000 000 000', 'Nationality: X']\n")
        r = run("private", "--cvsrc", self.cv)
        self.assertEqual(r.returncode, 1)
        self.assertNotIn("+000", r.stderr + r.stdout)
        self.assertNotIn("Testtown", r.stderr + r.stdout)


class TermsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.file = os.path.join(self.tmp.name, "terms.json")

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, data):
        with open(self.file, "w", encoding="utf-8") as f:
            json.dump(data, f)

    def test_a_valid_list_is_returned(self):
        data = {"categories": {"group1": [{"pattern": "Zorblex"}, {"pattern": "Glimmerwick", "requires": "teapot",
                                           "allowedContext": ["Glimmerwick-Snorrel"], "scope": "sentence"}]}}
        self.write(data)
        r = run("terms", "--file", self.file)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), data)

    def test_missing_list_exits_2(self):
        r = run("terms", "--file", os.path.join(self.tmp.name, "none.json"))
        self.assertEqual(r.returncode, 2)
        self.assertEqual(r.stdout, "")

    def test_a_bad_entry_names_its_place_never_its_term(self):
        self.write({"categories": {"first": [{"pattern": "Zorblex"}], "second": [{"pattern": "Secretword", "scope": "everywhere"}]}})
        r = run("terms", "--file", self.file)
        self.assertEqual(r.returncode, 1)
        self.assertIn("entry 1 of category 2", r.stderr)
        self.assertNotIn("Secretword", r.stderr + r.stdout)
        self.assertNotIn("second", r.stderr + r.stdout)

    def test_a_list_with_only_empty_groups_fails_loudly(self):
        self.write({"categories": {"first": [], "second": []}})
        r = run("terms", "--file", self.file)
        self.assertEqual(r.returncode, 1)
        self.assertIn("no entries", r.stderr)
        self.assertEqual(r.stdout, "")

    def test_the_example_file_is_valid(self):
        r = run("terms", "--file", os.path.join(os.path.dirname(HERE), "site.private-terms.example.json"))
        self.assertEqual(r.returncode, 0, r.stderr)


class CrashTests(unittest.TestCase):
    """A private module that fails in any way: no value on stdout or stderr, a fixed message only."""

    def crash(self, body):
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "cv_data.py"), "w", encoding="utf-8") as f:
                f.write("CONTACT_LINES = [%r, 'Nationality: X']\n%s\n" % (LINE, body))
            return run("private", "--cvsrc", tmp)

    def test_every_kind_of_failure_is_reported_without_a_value(self):
        for body in [
            "import sys\nsys.stderr.write('Testtown leaked\\n')\nsys.exit('Testtown in exit')",
            "import sys\nsys.exit(3)",
            "raise KeyboardInterrupt('Testtown')",
            "raise SystemExit('Testtown')",
            "class Testtown(Exception): pass\nraise Testtown()",
            "raise GeneratorExit('Testtown')",
        ]:
            r = self.crash(body)
            self.assertEqual(r.returncode, 1, body)
            self.assertEqual(r.stdout, "", body)
            self.assertNotIn("Testtown", r.stderr.replace("Testtown leaked", ""), body)
            self.assertIn("privacy_source: private failed", r.stderr, body)


@unittest.skipUnless(importlib.util.find_spec("fitz"), "no pymupdf")
class PdfTests(unittest.TestCase):
    def test_links_annotations_bookmarks_fields_embedded_and_repair_are_reported(self):
        import fitz
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "x.pdf")
            d = fitz.open()
            p = d.new_page()
            p.insert_text((72, 72), "Wuffle-\nLane")
            p.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(72, 80, 200, 95), "uri": "https://example.org/zorblex"})
            p.add_text_annot((100, 100), "note")
            d.set_toc([[1, "Chapter", 1]])
            d.embfile_add("a.txt", b"x")
            d.save(path, deflate=True, use_objstms=1)
            r = run("pdf", path)
            self.assertEqual(r.returncode, 0, r.stderr)
            v = json.loads(r.stdout)
            self.assertIn("https://example.org/zorblex", v["extras"])
            self.assertIn("note", v["extras"])
            self.assertIn("Chapter", v["extras"])
            self.assertEqual(v["embedded"], 1)
            self.assertFalse(v["repaired"])
            with open(path, "rb") as f:
                data = f.read()
            with open(path, "wb") as f:
                f.write(data[: len(data) * 6 // 10])
            v = json.loads(run("pdf", path).stdout or "{}")
            self.assertTrue(v.get("repaired") or v.get("warnings"), v.keys())


class StrayOutputTests(unittest.TestCase):
    def test_a_print_in_the_private_module_stays_out_of_the_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "cv_data.py"), "w", encoding="utf-8") as f:
                f.write("print('Testtown leaked')\nCONTACT_LINES = [%r, 'Nationality: X']\n" % LINE)
            r = run("private", "--cvsrc", tmp)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads(r.stdout)["town"], "Testtown")
            self.assertNotIn("leaked", r.stdout)


if __name__ == "__main__":
    unittest.main()
