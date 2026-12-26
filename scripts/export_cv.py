"""Export the CV data file (cv_data.py, read-only) to src/data/cv.json for the site.

    python3 scripts/export_cv.py [--cvsrc PATH]
        [--out PATH] [--privacy PATH] [--urls PATH]

--cvsrc defaults to "cvSource" in the git-ignored site.local.json (see site.local.example.json).

The detailed ("det") version of every item is used. CONTACT_LINES is never exported,
except the value of its "Nationality: ..." line, as `nationality`, when showNationality is on.
That line is parsed whatever the flag says: a missing, repeated or reformatted line (or one
with a digit in its value) stops the export, so CONTACT_LINES always has a known shape
(a fail-safe; build_public_cv.py does the same). The contact check refuses any contact
detail in the output: whole lines and segments, tokens of four or more characters, the
phone number in any spacing, and the contact line's place name outside a workplace `place` or
`org` (places in workplace fields are kept as written).
site.privacy.json flags decide whether nationality, military and AI-tool mentions appear.
Any shape this script does not know stops the export with an error naming the item.

cv.json shape (key order as written):
    name: str
    nationality: str                 only when showNationality is true
    profile: str
    experience, earlier: [{title, dates, org, place, bullets: [str]}]
    education: [{degree, school, year, notes: [str]}]
    publications: [{group, items: [{title, outlet, date, note, isBook, url}]}]
    languages, skills: [[label, text]]
    honours, training, volunteer: [str]
"""
import argparse
import importlib
import json
import os
import re
import sys

sys.dont_write_bytecode = True  # never leave __pycache__ in the CV source folder

SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Local folders live in the git-ignored site.local.json (see site.local.example.json).
LOCAL_CONFIG = os.path.join(SITE, "site.local.json")
DEFAULT_OUT = os.path.join(SITE, "src", "data", "cv.json")
DEFAULT_PRIVACY = os.path.join(SITE, "site.privacy.json")
DEFAULT_URLS = os.path.join(SITE, "src", "data", "publication_urls.json")

EXPORTED = ["NAME", "PROFILE", "EXPERIENCE", "EARLIER", "EDUCATION", "PUBLICATIONS",
            "LANGUAGES", "SKILLS", "HONOURS", "TRAINING", "VOLUNTEER"]
ALLOWED = set(EXPORTED) | {"CONTACT_LINES", "PUBLICATIONS_STD_FOOTNOTE", "REFERENCES", "ASSIGNMENTS"}
ENTRY_KEYS = {"title", "dates", "org", "place", "bullets"}
ENTRY_OPTIONAL = {"org_det"}
EDU_KEYS = {"degree", "school", "year", "notes"}

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cv_privacy  # noqa: E402  (the flag rules, shared with build_public_cv.py)
from cv_privacy import AI_TOOLS, MILITARY  # noqa: E402,F401


class ExportError(Exception):
    pass


def local_config():
    """The git-ignored site.local.json as a dict, or {} when there is none."""
    if not os.path.exists(LOCAL_CONFIG):
        return {}
    with open(LOCAL_CONFIG, encoding="utf-8") as f:
        return json.load(f)


NATIONALITY_PREFIX = "Nationality:"


def parse_nationality(contact_lines):
    """The value of the single "Nationality: ..." line of CONTACT_LINES."""
    lines = [l for l in contact_lines if l.strip().startswith(NATIONALITY_PREFIX)]
    if len(lines) != 1:
        raise ExportError("CONTACT_LINES must have exactly one %r line, found %d"
                          % (NATIONALITY_PREFIX + " ...", len(lines)))
    value = lines[0].strip()[len(NATIONALITY_PREFIX):].strip()
    if not value or "·" in value or re.search(r"\d", value):
        raise ExportError("unreadable nationality line %r" % lines[0])
    return value


PHONE_SEP = r"[\s().\-–—/·]*"  # what may stand between the digits (as scripts/check-rules.mjs)


def phone_patterns(phone):
    """Regexes for the phone number in any spacing: all digits, national with and without the
    leading 0 (seven digits or more), and the +country code alone."""
    digits = re.sub(r"\D", "", phone)
    code = re.split(r"[\s().-]", phone.strip()[1:])[0] if phone.strip().startswith("+") else ""
    national = digits[len(code):] if code and digits.startswith(code) else re.sub(r"^0", "", digits)
    out = [PHONE_SEP.join(t) for t in sorted({digits, "0" + national, national}) if len(t) >= 7]
    if code:
        out.append(r"\+\s*%s(?!\d)" % re.escape(code))
    return out


def check_contact(cv, contact_lines):
    """Fail if any CONTACT_LINES detail is in cv. The one exception is the nationality
    value, allowed only as the whole of the `nationality` field."""
    if "nationality" in cv and cv["nationality"] != parse_nationality(contact_lines):
        raise ExportError("nationality field holds something other than the nationality: %r"
                          % (cv["nationality"],))
    rest = {k: v for k, v in cv.items() if k != "nationality"}
    text = json.dumps(rest, ensure_ascii=False)
    # The contact line's place name is allowed only in a workplace `place` or `org` (kept as written).
    location = contact_lines[0].split("·")[0].strip()
    town = location.split(",")[0].strip()
    outside = json.loads(json.dumps(rest))
    for section in ("experience", "earlier", "assignments"):
        for e in outside.get(section, []):
            e["place"] = e["org"] = ""
    if town and re.search(r"\b%s\b" % re.escape(town), json.dumps(outside, ensure_ascii=False), re.I):
        raise ExportError("the contact place would be exported outside a workplace place or org")
    # No CONTACT_LINES line, and no phone/email/link segment of one, may appear.
    for line in contact_lines:
        for part in [line] + [p.strip() for p in line.split("·")]:
            if part and part != location and part in text:
                raise ExportError("contact detail would be exported: %r" % part)
    # Nor a token of the first line's phone, email or link segments, nor the phone in any spacing.
    segments = [p.strip() for p in contact_lines[0].split("·")][1:]
    for token in " ".join(segments).split():
        if len(token) >= 4 and token in text:
            raise ExportError("contact detail would be exported: %r" % token)
    for phone in (s for s in segments if re.fullmatch(r"\+?\d[\d\s().-]{6,}", s)):
        if any(re.search(p, text) for p in phone_patterns(phone)):
            raise ExportError("contact detail would be exported: the phone number")


def resolve(item, version="det"):
    """Return the text of a CV item for `version`, or None if the item belongs to the other one."""
    if isinstance(item, str):
        return item
    if isinstance(item, tuple) and len(item) == 2 and isinstance(item[1], str):
        tag, text = item
        if tag not in ("std", "det"):
            raise ExportError("unknown version tag %r on item %r" % (tag, text))
        return text if tag == version else None
    raise ExportError("unknown item shape: %r" % (item,))


def resolve_list(items, where):
    if not isinstance(items, list):
        raise ExportError("%s: expected a list, got %r" % (where, items))
    return [t for t in (resolve(i) for i in items) if t is not None]


# Wording that the public CV (the page and the PDF) keeps although the master CV
# has another: (master, public). Client's decision, 2026-12-26: the master CV
# gives the budget in won only, the public CV also in dollars.
PUBLIC_WORDING = [
    ("annual budget of about KRW 5 billion)", "annual budget of about KRW 5 billion, about USD 4.2 million)"),
]


def public_wording(value, pairs=None):
    """`value` (text, or lists, tuples and dicts of it) with PUBLIC_WORDING applied."""
    pairs = PUBLIC_WORDING if pairs is None else pairs
    if isinstance(value, str):
        for master, public in pairs:
            value = value.replace(master, public)
        return value
    if isinstance(value, (list, tuple)):
        return type(value)(public_wording(v, pairs) for v in value)
    if isinstance(value, dict):
        return {k: public_wording(v, pairs) for k, v in value.items()}
    return value


def load_cv_module(cvsrc):
    """Import cv_data.py from cvsrc without writing bytecode there, with the public wording."""
    if not os.path.isfile(os.path.join(cvsrc, "cv_data.py")):
        raise ExportError("cv_data.py not found in %s" % cvsrc)
    sys.dont_write_bytecode = True
    sys.modules.pop("cv_data", None)
    sys.path.insert(0, cvsrc)
    try:
        module = importlib.import_module("cv_data")
        for name in dir(module):
            if name.isupper() and not name.startswith("_"):
                setattr(module, name, public_wording(getattr(module, name)))
        return module
    finally:
        sys.path.remove(cvsrc)
        sys.modules.pop("cv_data", None)


def load_urls(path=DEFAULT_URLS):
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        urls = json.load(f)
    if not isinstance(urls, dict) or not all(
            isinstance(k, str) and isinstance(v, str) for k, v in urls.items()):
        raise ExportError("%s must be an object of {title: url}" % path)
    return urls


def build_entry(entry, where):
    if not isinstance(entry, dict):
        raise ExportError("%s: expected a dict, got %r" % (where, entry))
    name = "%s %r" % (where, entry.get("title"))
    unknown = set(entry) - ENTRY_KEYS - ENTRY_OPTIONAL
    missing = ENTRY_KEYS - set(entry)
    if unknown or missing:
        raise ExportError("%s: unknown keys %s, missing keys %s" % (name, sorted(unknown), sorted(missing)))
    return {
        "title": entry["title"],
        "dates": entry["dates"],
        "org": entry.get("org_det", entry["org"]),
        "place": entry["place"],
        "bullets": resolve_list(entry["bullets"], name + " bullets"),
    }


def build_education(entry):
    if not isinstance(entry, dict) or set(entry) != EDU_KEYS:
        raise ExportError("EDUCATION: unknown shape %r" % (entry,))
    name = "EDUCATION %r" % entry["degree"]
    return {"degree": entry["degree"], "school": entry["school"], "year": entry["year"],
            "notes": resolve_list(entry["notes"], name + " notes")}


def build_publications(groups, urls):
    out, seen = [], set()
    for group in groups:
        if not (isinstance(group, tuple) and len(group) == 2 and isinstance(group[1], list)):
            raise ExportError("PUBLICATIONS: unknown group shape %r" % (group,))
        items = []
        for item in group[1]:
            if not isinstance(item, tuple) or len(item) not in (5, 6):
                raise ExportError("PUBLICATIONS: unknown item shape %r" % (item,))
            title, outlet, date, note, versions = item[:5]
            kind = item[5] if len(item) == 6 else None
            if versions not in ("both", "det", "std") or kind not in (None, "book"):
                raise ExportError("PUBLICATIONS %r: unknown versions/kind %r/%r" % (title, versions, kind))
            if not (all(isinstance(x, str) for x in (title, outlet, date))
                    and (note is None or isinstance(note, str))):
                raise ExportError("PUBLICATIONS %r: title, outlet and date must be text, note text or None"
                                  % (title,))
            if versions == "std":
                continue
            items.append({"title": title, "outlet": outlet, "date": date, "note": note,
                          "isBook": kind == "book", "url": urls.get(title)})
            seen.add(title)
        out.append({"group": group[0], "items": items})
    stale = sorted(set(urls) - seen)
    if stale:
        raise ExportError("publication_urls.json has titles not in PUBLICATIONS: %s" % stale)
    return out


def build_pairs(pairs, where):
    if not all(isinstance(p, tuple) and len(p) == 2 and all(isinstance(x, str) for x in p) for p in pairs):
        raise ExportError("%s: unknown shape %r" % (where, pairs))
    return [list(p) for p in pairs]


def build_cv(module, urls):
    """Turn the cv_data module into the site's cv dict (detailed version, no contact data)."""
    unknown = sorted(n for n in dir(module) if n.isupper() and n not in ALLOWED)
    if unknown:
        raise ExportError("unknown top-level variable(s) in cv_data.py: %s" % unknown)
    missing = [n for n in EXPORTED + ["CONTACT_LINES"] if not hasattr(module, n)]
    if missing:
        raise ExportError("cv_data.py is missing: %s" % missing)
    for name in ("NAME", "PROFILE"):
        if not isinstance(getattr(module, name), str):
            raise ExportError("%s must be text, got %r" % (name, getattr(module, name)))
    cv = {
        "name": module.NAME,
        "nationality": parse_nationality(module.CONTACT_LINES),
        "profile": module.PROFILE,
        "experience": [build_entry(e, "EXPERIENCE") for e in module.EXPERIENCE],
        "earlier": [build_entry(e, "EARLIER") for e in module.EARLIER],
        "assignments": [build_entry(e, "ASSIGNMENTS") for e in getattr(module, "ASSIGNMENTS", [])],
        "education": [build_education(e) for e in module.EDUCATION],
        "publications": build_publications(module.PUBLICATIONS, urls),
        "languages": build_pairs(module.LANGUAGES, "LANGUAGES"),
        "skills": build_pairs(module.SKILLS, "SKILLS"),
        "honours": resolve_list(module.HONOURS, "HONOURS"),
        "training": resolve_list(module.TRAINING, "TRAINING"),
        "volunteer": resolve_list(module.VOLUNTEER, "VOLUNTEER"),
    }
    check_contact(cv, module.CONTACT_LINES)
    return cv


def _lines(lines, flags):
    return [t for t in (cv_privacy.strip_line(l, flags) for l in lines) if t is not None]


def apply_privacy(cv, flags):
    """Return a copy of cv with flag-gated content removed. Fails if any is left over."""
    key = cv_privacy.bad_flag(flags)
    if key:
        raise ExportError("privacy flag %s must be true or false" % key)
    cv = json.loads(json.dumps(cv))
    if not flags["showNationality"]:
        cv.pop("nationality", None)
    for section in ("experience", "earlier", "assignments"):
        kept = []
        for e in cv.get(section, []):
            if cv_privacy.drop_entry(flags, e["title"], e["org"], e["place"], *e["bullets"]):
                continue
            e["bullets"] = _lines(e["bullets"], flags)
            kept.append(e)
        cv[section] = kept
    for e in cv["education"]:
        e["notes"] = _lines(e["notes"], flags)
    for section in ("honours", "training", "volunteer"):
        cv[section] = _lines(cv[section], flags)
    skills = []
    for label, text in cv["skills"]:
        kept = _lines([text], flags)
        if kept:
            skills.append([label, kept[0]])
    cv["skills"] = skills

    if not flags["showNationality"] and "nationality" in cv:
        raise ExportError("nationality left after filtering")
    problem = cv_privacy.leftover(json.dumps(cv, ensure_ascii=False), flags)
    if problem:
        raise ExportError(problem)
    return cv


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cvsrc", default=None,
                        help="CV source folder (default: cvSource in site.local.json)")
    parser.add_argument("--out", default=DEFAULT_OUT)
    parser.add_argument("--privacy", default=DEFAULT_PRIVACY)
    parser.add_argument("--urls", default=DEFAULT_URLS)
    args = parser.parse_args(argv)
    cvsrc = args.cvsrc or local_config().get("cvSource")
    if not cvsrc:
        print("export_cv: no CV source folder: pass --cvsrc or put \"cvSource\" in %s "
              "(copy site.local.example.json)" % LOCAL_CONFIG, file=sys.stderr)
        return 1
    try:
        with open(args.privacy, encoding="utf-8") as f:
            flags = json.load(f)
        cv = apply_privacy(build_cv(load_cv_module(cvsrc), load_urls(args.urls)), flags)
    except ExportError as e:
        print("export_cv: %s" % e, file=sys.stderr)
        return 1
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(cv, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print("wrote %s" % args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
