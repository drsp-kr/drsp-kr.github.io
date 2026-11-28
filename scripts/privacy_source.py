"""Read-only bridge from the Python CV tools to the Node pre-publish checker (scripts/check.mjs).

    python3 scripts/privacy_source.py patterns
    python3 scripts/privacy_source.py private [--cvsrc PATH] [--config PATH]
    <cv python> scripts/privacy_source.py pdf FILE

Each prints one JSON object on stdout and nothing else.

patterns: the flag-gated rules of scripts/cv_privacy.py (the single source of those rules, with
  ignoreCase when the pattern ignores case) and the nationality line prefix of export_cv.py, so
  the Node checker never copies them by hand.
private: the private values the checker must never find, read at run time from CONTACT_LINES
  in the CV source (cvSource in the git-ignored site.local.json, or --cvsrc): the whole first
  contact line, its location segment, the town, the phone number and the nationality value.
  The folder is only read: no bytecode is written there, and the run fails if anything in it
  changed. The values go to stdout only, never to a file.
terms: the git-ignored local list of private terms (site.private-terms.json at the site root, or
  --file), checked for shape: {"categories": {name: [{pattern, requires?, allowedContext?, scope?,
  caseSensitive?}]}}, with at least one entry in all. Group names are free and never printed: an
  error names a group by its position. Exit 2 when the file is missing. See
  site.private-terms.example.json.
pdf: the text and metadata of a PDF (pymupdf), for the scan of the built site.

Anything the private module prints while it is imported is discarded (stdout and stderr), and
any failure of it, a SystemExit or KeyboardInterrupt included, ends with the fixed line
"privacy_source: private failed" and exit 1: no exception text or type name, which could hold a
value. The Node side never shows the output of the private and terms subcommands either.
"""
import argparse
import contextlib
import json
import os
import re
import sys

sys.dont_write_bytecode = True  # never leave __pycache__ in the CV source folder
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cv_privacy  # noqa: E402
import export_cv  # noqa: E402


def patterns():
    return {
        "flagRules": [
            {"flag": "showMilitary", "label": "military service", "pattern": cv_privacy.MILITARY.pattern,
             "ignoreCase": bool(cv_privacy.MILITARY.flags & re.I)},
            {"flag": "showAiTools", "label": "AI-tool mention", "pattern": cv_privacy.AI_TOOLS.pattern,
             "ignoreCase": bool(cv_privacy.AI_TOOLS.flags & re.I)},
            {"flag": "showNationality", "label": "nationality line",
             # the "Nationality: ..." line and the "Nationality" key fact; the country itself is
             # also an employer and a place of study, so it is not a nationality mention alone
             "pattern": "\\b" + export_cv.NATIONALITY_PREFIX.rstrip(":") + "\\b"},
        ],
    }


def private(cvsrc):
    import build_public_cv as B  # the contact line parser; imports nothing outside the standard library
    before = B.snapshot(cvsrc)
    lines = B.load_source(cvsrc).CONTACT_LINES
    if B.snapshot(cvsrc) != before:
        raise B.PublicCvError("the CV source folder changed while it was read")
    town, phone = B.contact_parts(lines[0])
    location = lines[0].split(B.SEP)[0].strip()
    return {
        "contactLine": lines[0].strip(),
        "location": location,
        "town": town,
        "phone": phone,
        "nationality": export_cv.parse_nationality(lines),
    }


TERMS_FILE = os.path.join(os.path.dirname(HERE), "site.private-terms.json")
TERM_KEYS = {"pattern", "requires", "allowedContext", "scope", "caseSensitive"}


class TermsError(Exception):
    pass


def terms(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    cats = data.get("categories") if isinstance(data, dict) else None
    if not isinstance(cats, dict) or not cats:
        raise TermsError("no categories")
    for g, entries in enumerate(cats.values(), 1):
        if not isinstance(entries, list):
            raise TermsError("category %d is not a list" % g)
        for i, e in enumerate(entries):
            ok = (isinstance(e, dict) and isinstance(e.get("pattern"), str) and e["pattern"]
                  and set(e) <= TERM_KEYS
                  and isinstance(e.get("requires", ""), str)
                  and isinstance(e.get("allowedContext", []), list)
                  and all(isinstance(a, str) for a in e.get("allowedContext", []))
                  and e.get("scope", "unit") in ("unit", "sentence", "entry")
                  and isinstance(e.get("caseSensitive", False), bool))
            if not ok:
                raise TermsError("entry %d of category %d has an unknown shape" % (i + 1, g))
    if not any(cats.values()):  # an empty list would switch the term checks off without a word
        raise TermsError("no entries in any category")
    return {"categories": cats}


def pdf(path):
    """Everything a reader or a tool can get out of a PDF: page text (as laid out, and with line-end
    hyphens joined), metadata, XMP, link targets, annotation texts, bookmark titles, form-field
    names and values; the number of embedded files; and whether the library had to repair the
    file or warned while reading it (the checker then treats it as unreadable)."""
    import fitz
    # the library's messages go to its warning store, never to stdout (which carries the JSON);
    # any message at all marks the file as damaged
    fitz.TOOLS.mupdf_display_errors(False)
    fitz.TOOLS.mupdf_display_warnings(False)
    fitz.TOOLS.mupdf_warnings(reset=True)
    doc = fitz.open(path)
    pages = list(doc)
    extras = []
    for p in pages:
        for link in p.get_links():
            extras += [str(link.get(k)) for k in ("uri", "file", "nameddest") if link.get(k)]
        for a in p.annots() or []:
            info = a.info or {}
            extras += [str(info.get(k)) for k in ("content", "title", "subject", "name") if info.get(k)]
        for w in p.widgets() or []:
            extras += [str(x) for x in (w.field_name, w.field_label, w.field_value) if x not in (None, "", False)]
    extras += [str(t[1]) for t in doc.get_toc(simple=True)]
    out = {
        "text": "\n".join(p.get_text() for p in pages),
        "dehyphenated": "\n".join(p.get_text("text", flags=fitz.TEXT_DEHYPHENATE | fitz.TEXT_PRESERVE_WHITESPACE) for p in pages),
        "extras": extras,
        "metadata": dict(doc.metadata or {}),
        "xmp": doc.get_xml_metadata() or "",
        "embedded": doc.embfile_count(),
        "repaired": bool(doc.is_repaired),
        "warnings": bool(fitz.TOOLS.mupdf_warnings()),
    }
    doc.close()
    return out


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("patterns")
    pr = sub.add_parser("private")
    pr.add_argument("--cvsrc", default=None)
    pr.add_argument("--config", default=None)
    pt = sub.add_parser("terms")
    pt.add_argument("--file", default=TERMS_FILE)
    pd = sub.add_parser("pdf")
    pd.add_argument("file")
    args = p.parse_args(argv)
    try:
        if args.cmd == "patterns":
            out = patterns()
        elif args.cmd == "pdf":
            out = pdf(args.file)
        elif args.cmd == "terms":
            if not os.path.isfile(args.file):
                print("privacy_source: no local private-terms list (site.private-terms.json)", file=sys.stderr)
                return 2
            try:
                out = terms(args.file)
            except TermsError as e:  # names the category and entry numbers, never a term or a name
                print("privacy_source: site.private-terms.json: %s" % e, file=sys.stderr)
                return 1
        else:
            if args.config:
                export_cv.LOCAL_CONFIG = args.config
            cvsrc = args.cvsrc or export_cv.local_config().get("cvSource")
            if not cvsrc or not os.path.isfile(os.path.join(cvsrc, "cv_data.py")):
                print("privacy_source: no private CV source (cvSource in site.local.json, or --cvsrc)",
                      file=sys.stderr)
                return 2
            try:
                with open(os.devnull, "w") as null, contextlib.redirect_stdout(null), contextlib.redirect_stderr(null):
                    out = private(cvsrc)  # a stray print() in cv_data.py goes nowhere
            except BaseException:  # SystemExit and KeyboardInterrupt too; the text could hold a value
                print("privacy_source: private failed", file=sys.stderr)
                return 1
    except Exception as e:  # reported by the checker; never echo values
        print("privacy_source: %s failed: %s" % (args.cmd, type(e).__name__), file=sys.stderr)
        return 1
    json.dump(out, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
