"""Build the public CV PDF (public/cv/Sinmyung-Park-CV.pdf) from the private CV toolchain.

    <cv python> scripts/build_public_cv.py [--cvsrc PATH] [--privacy PATH] [--out PATH]
    npm run cv:pdf

Needs python-docx, pymupdf and Microsoft Word (macOS). It is a manual step: the Astro build
only copies the committed PDF and never runs this.

--cvsrc defaults to "cvSource" in the git-ignored site.local.json (see site.local.example.json).
The CV source folder is read only: cv_data.py and build_cv.py are imported without writing
bytecode, and the folder's file list, sizes and modification times are compared before and after.

What changes, in memory only (cv_data.py is never written):
  - the first CONTACT_LINES line loses the town and the phone number:
    "Town, Country  ·  phone  ·  email  ·  linkedin" -> "Country  ·  email  ·  linkedin";
    any other shape stops the build;
  - site.privacy.json flags: the nationality line, military service and AI-tool mentions are
    removed when their flag is false (the same rules as scripts/export_cv.py).
Then build_cv.build(VERSION, ...) (the detailed version: full publication list, training,
volunteer work; its References line is only "Available on request.") writes the .docx inside Word's sandbox folder, the
toolchain's own topdf.applescript converts it, and the PDF's metadata is rewritten
(Title, Author, document language; no XMP, no producer or creator) before it is checked.
The .docx never enters public/.
"""
import argparse
import copy
import getpass
import importlib
import json
import os
import pwd
import re
import shutil
import subprocess
import sys
import types
import unicodedata

sys.dont_write_bytecode = True  # never leave __pycache__ in the CV source folder

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import cv_privacy  # noqa: E402  (the flag rules, shared with export_cv.py)
import export_cv  # noqa: E402

DEFAULT_OUT = os.path.join(SITE, "public", "cv", "Sinmyung-Park-CV.pdf")
DEFAULT_PRIVACY = export_cv.DEFAULT_PRIVACY
# Word is sandboxed and can only write inside its container (see render.sh in the CV folder).
WORD_DIR = os.path.expanduser("~/Library/Containers/com.microsoft.Word/Data/Documents/site-public-cv")

VERSION = "detailed"  # build_cv.py's long version; "standard" is the two-page one
PAGES = (2, 4)  # the page count the check accepts (the detailed version is about 3 pages)
TITLE = "Sinmyung Park, PhD: Curriculum Vitae"
AUTHOR = "Sinmyung Park"
LANG = "en-GB"  # build_cv.py proofs the document in British English
SEP = "  ·  "  # the separator CONTACT_LINES uses: two spaces, middle dot, two spaces
MILITARY = cv_privacy.MILITARY
AI_TOOLS = cv_privacy.AI_TOOLS
# Any phone-like string in the PDF text fails the check, not only the parsed number:
# +country code, 00 country code, or a local number with a leading 0 (on ascii_digits text).
PHONE_LIKE = re.compile(r"\+\d{1,3}[\s\d().-]{7,}|\b00\d{1,3}[\s\d().-]{7,}"
                        r"|\b0\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3,4}\b")


def ascii_digits(text):
    """text NFKC-normalised (full-width + and digits become ASCII) with every other decimal
    digit (Arabic-Indic, Devanagari, ...) written as its ASCII digit."""
    text = unicodedata.normalize("NFKC", text)
    return "".join(str(unicodedata.decimal(c)) if c.isdecimal() and not c.isascii() else c for c in text)


class PublicCvError(Exception):
    pass


# ---- contact line ---------------------------------------------------------------------------

def public_contact_line(line):
    """'Town, Country  ·  phone  ·  email  ·  linkedin.com/in/x' -> 'Country  ·  email  ·  linkedin...'"""
    parts = line.split(SEP)
    if len(parts) != 4:
        raise PublicCvError("first contact line must have 4 segments separated by %r "
                            "(location, phone, email, LinkedIn), found %d" % (SEP, len(parts)))
    location, phone, email, linkedin = (p.strip() for p in parts)
    m = re.fullmatch(r"[^,·]+,\s*([A-Za-z][A-Za-z .'-]*)", location)
    if not m:
        raise PublicCvError("location segment %r is not 'Town, Country'" % location)
    if not re.fullmatch(r"\+?\d[\d\s().-]{6,}", phone):
        raise PublicCvError("second segment is not a phone number")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise PublicCvError("third segment %r is not an email address" % email)
    if not re.fullmatch(r"linkedin\.com/in/[A-Za-z0-9_%-]+/?", linkedin):
        raise PublicCvError("fourth segment %r is not a LinkedIn profile" % linkedin)
    if re.search(r"\d{7}", email.split("@")[0]):
        raise PublicCvError("the email address has 7 or more digits in a row before the @ (a phone number?)")
    if re.search(r"\d{7}", linkedin):
        raise PublicCvError("the LinkedIn profile name has 7 or more digits in a row (a phone number?)")
    return SEP.join([m.group(1).strip(), email, linkedin])


def contact_parts(line):
    """(town, phone) of the original first contact line, for the checks."""
    public_contact_line(line)  # validates the shape
    location, phone = (p.strip() for p in line.split(SEP)[:2])
    return location.split(",")[0].strip(), phone


def public_contact_lines(lines, flags):
    if not (isinstance(lines, list) and len(lines) == 2 and isinstance(lines[1], str)
            and lines[1].strip().startswith(export_cv.NATIONALITY_PREFIX)):
        raise PublicCvError("CONTACT_LINES must be [contact line, %r], got %d line(s) of another shape"
                            % (export_cv.NATIONALITY_PREFIX + " ...", len(lines) if isinstance(lines, list) else 0))
    out = [public_contact_line(lines[0])]
    try:  # parsed whatever the flag says, as export_cv.py does: CONTACT_LINES keeps a known shape
        value = export_cv.parse_nationality(lines)
    except export_cv.ExportError as e:
        raise PublicCvError(str(e))
    if flags["showNationality"]:
        out.append("%s %s" % (export_cv.NATIONALITY_PREFIX, value))  # rebuilt from the value alone
    return out


# ---- flag-gated content ---------------------------------------------------------------------

def filter_items(items, flags, where):
    """Filter a list of CV items ("text" or ("std"|"det", "text")), keeping version tags."""
    if not isinstance(items, list):
        raise PublicCvError("%s: expected a list, got %r" % (where, items))
    out = []
    for item in items:
        if isinstance(item, str):
            text, tag = item, None
        elif (isinstance(item, tuple) and len(item) == 2 and item[0] in ("std", "det")
              and isinstance(item[1], str)):
            tag, text = item
        else:
            raise PublicCvError("%s: unknown item shape %r" % (where, item))
        text = cv_privacy.strip_line(text, flags)
        if text is not None:
            out.append(text if tag is None else (tag, text))
    return out


def module_text(module):
    """All text held by the module's upper-case variables, for checks."""
    parts = []

    def walk(v):
        if isinstance(v, str):
            parts.append(v)
        elif isinstance(v, dict):
            for x in v.values():
                walk(x)
        elif isinstance(v, (list, tuple)):
            for x in v:
                walk(x)
    for name in sorted(dir(module)):
        if name.isupper() and not name.startswith("_"):
            walk(getattr(module, name))
    return "\n".join(parts)


def check_flags(flags):
    key = cv_privacy.bad_flag(flags)
    if key:
        raise PublicCvError("privacy flag %s must be true or false" % key)


def public_module(module, flags):
    """A new module object for build_cv.py: a deep copy of cv_data with the contact line
    rewritten and flag-gated content removed. `module` itself is not changed."""
    check_flags(flags)
    pub = types.ModuleType("cv_data")
    for name in dir(module):
        if name.isupper() and not name.startswith("_"):
            setattr(pub, name, copy.deepcopy(getattr(module, name)))
    pub.CONTACT_LINES = public_contact_lines(pub.CONTACT_LINES, flags)

    for section in ("EXPERIENCE", "EARLIER", "ASSIGNMENTS"):
        if not hasattr(pub, section):
            continue
        kept = []
        for e in getattr(pub, section):
            if not isinstance(e, dict) or "bullets" not in e:
                raise PublicCvError("%s: unknown entry shape %r" % (section, e))
            bullets = e["bullets"] if isinstance(e["bullets"], list) else []
            texts = [b[1] if isinstance(b, tuple) and len(b) == 2 else b for b in bullets]
            if cv_privacy.drop_entry(flags, e.get("title"), e.get("org"), e.get("org_det"), e.get("place"), *texts):
                continue
            e["bullets"] = filter_items(e["bullets"], flags, "%s %r" % (section, e.get("title")))
            kept.append(e)
        setattr(pub, section, kept)
    for e in pub.EDUCATION:
        e["notes"] = filter_items(e["notes"], flags, "EDUCATION %r" % e.get("degree"))
    for section in ("HONOURS", "TRAINING", "VOLUNTEER"):
        setattr(pub, section, filter_items(getattr(pub, section), flags, section))
    skills = []
    for pair in pub.SKILLS:
        if not (isinstance(pair, tuple) and len(pair) == 2 and all(isinstance(x, str) for x in pair)):
            raise PublicCvError("SKILLS: unknown shape %r" % (pair,))
        text = cv_privacy.strip_line(pair[1], flags)
        if text is not None:
            skills.append((pair[0], text))
    pub.SKILLS = skills

    text = module_text(pub)
    if not flags["showNationality"] and export_cv.NATIONALITY_PREFIX in text:
        raise PublicCvError("nationality left after filtering")
    problem = cv_privacy.leftover(text, flags)
    if problem:
        raise PublicCvError(problem)
    return pub


# ---- the CV source folder (read only) -------------------------------------------------------

def snapshot(folder):
    """{path: (kind, size, mtime_ns)} for the folder and everything in it."""
    out = {}
    for root, dirs, files in os.walk(folder):
        for name in [""] + dirs + files:
            path = os.path.join(root, name) if name else root
            st = os.stat(path)
            out[os.path.relpath(path, folder)] = (os.path.isdir(path), st.st_size, st.st_mtime_ns)
    return out


def load_source(cvsrc):
    try:
        return export_cv.load_cv_module(cvsrc)
    except export_cv.ExportError as e:
        raise PublicCvError(str(e))


def build_docx(cvsrc, flags, out, scrub=True):
    """Run cvsrc/build_cv.py's build(VERSION, out) on the public module."""
    cvsrc = os.path.realpath(cvsrc)
    if os.path.realpath(out).startswith(cvsrc + os.sep):
        raise PublicCvError("output %s is inside the CV source folder" % out)
    if not os.path.isfile(os.path.join(cvsrc, "build_cv.py")):
        raise PublicCvError("build_cv.py not found in %s" % cvsrc)
    pub = public_module(load_source(cvsrc), flags)
    sys.dont_write_bytecode = True
    for name in ("cv_data", "build_cv"):
        sys.modules.pop(name, None)
    sys.modules["cv_data"] = pub  # build_cv.py's `import cv_data as D` gets the public copy
    sys.path.insert(0, cvsrc)
    try:
        build_cv = importlib.import_module("build_cv")
        if build_cv.D is not pub:
            raise PublicCvError("build_cv.py did not take the public CV data")
        build_cv.build(VERSION, out)
    finally:
        sys.path.remove(cvsrc)
        for name in ("cv_data", "build_cv"):
            sys.modules.pop(name, None)
    if scrub:
        scrub_docx(out)
    return pub


def scrub_docx(path):
    """Only Title and Author in the .docx properties (Word copies them into the PDF)."""
    import docx
    d = docx.Document(path)
    cp = d.core_properties
    cp.title, cp.author = TITLE, AUTHOR
    for field in ("subject", "keywords", "comments", "category", "last_modified_by",
                  "content_status", "identifier", "version"):
        setattr(cp, field, "")
    cp.language = LANG
    d.save(path)


# ---- Word and the PDF -----------------------------------------------------------------------

def docx_to_pdf(cvsrc, docx_path, pdf_path):
    script = os.path.join(cvsrc, "topdf.applescript")
    if not os.path.isfile(script):
        raise PublicCvError("topdf.applescript not found in %s" % cvsrc)
    if not os.path.isdir("/Applications/Microsoft Word.app"):
        raise PublicCvError("Microsoft Word is not installed: stopping (no other converter is used)")
    r = subprocess.run(["osascript", script, docx_path, pdf_path],
                       capture_output=True, text=True, timeout=180)
    if r.returncode != 0 or not os.path.isfile(pdf_path):
        raise PublicCvError("Word conversion failed (osascript exit %d): %s"
                            % (r.returncode, (r.stderr or r.stdout).strip()))


def clean_pdf(src, dst):
    """Rewrite the metadata, drop XMP, set the document language and show the title."""
    import fitz
    doc = fitz.open(src)
    old = doc.metadata or {}
    doc.set_metadata({"title": TITLE, "author": AUTHOR, "subject": "", "keywords": "",
                      "creator": "", "producer": "",
                      "creationDate": old.get("creationDate", ""), "modDate": old.get("modDate", "")})
    doc.del_xml_metadata()
    cat = doc.pdf_catalog()
    doc.xref_set_key(cat, "Lang", "(%s)" % LANG)
    doc.xref_set_key(cat, "ViewerPreferences", "<</DisplayDocTitle true>>")
    for key in ("PieceInfo", "Metadata"):
        if doc.xref_get_key(cat, key)[0] != "null":
            doc.xref_set_key(cat, key, "null")
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    doc.save(dst, garbage=4, deflate=True)
    doc.close()


def _norm(s):
    return re.sub(r"\s+", " ", s).strip()


def inspect_pdf(path):
    """Facts about the PDF used by verify() and the report."""
    import fitz
    doc = fitz.open(path)
    cat = doc.pdf_catalog()
    objects = []
    for x in range(1, doc.xref_length()):
        try:
            objects.append(doc.xref_object(x, compressed=False))
            if doc.xref_is_stream(x) and not doc.xref_is_font(x) and not doc.xref_is_image(x):
                objects.append(doc.xref_stream(x).decode("latin-1"))
        except Exception:  # free or broken xref entries
            pass
    annots = [(p.number + 1, a.type[1], (a.info or {}).get("title", "")) for p in doc for a in p.annots()]
    facts = {
        "pages": doc.page_count,
        "bytes": os.path.getsize(path),
        "metadata": dict(doc.metadata or {}),
        "xmp": doc.get_xml_metadata(),
        "catalog": doc.xref_object(cat, compressed=True),
        "tagged": doc.xref_get_key(cat, "StructTreeRoot")[0] != "null",
        "marked": "/Marked true" in doc.xref_object(cat, compressed=True)
                  or "true" in doc.xref_get_key(cat, "MarkInfo")[1],
        "lang": doc.xref_get_key(cat, "Lang")[1],
        "display_doc_title": "DisplayDocTitle true" in doc.xref_get_key(cat, "ViewerPreferences")[1],
        "embedded_files": doc.embfile_count(),
        "ocgs": doc.get_ocgs(),
        "annotations": annots,
        "images": sum(len(p.get_images()) for p in doc),
        "fonts": sorted({f[3] for p in doc for f in p.get_fonts()}),
        "text": "\n".join(p.get_text() for p in doc),
        "raw": "\n".join(objects),
    }
    doc.close()
    return facts


def private_strings():
    """Local account details that must not be in the PDF's objects."""
    user = getpass.getuser()
    full = (pwd.getpwuid(os.getuid()).pw_gecos or "").strip()
    out = {"account name": user, "home path": os.path.expanduser("~"),
           "template name": "Normal.dotm", "python-docx": "python-docx"}
    if full and full != AUTHOR:
        out["account full name"] = full
    return out


def phone_problems(text, raw, phone):
    """Problems if the phone number, a fragment of it or any phone-like string is in the PDF's
    text (digits of any script counted as ASCII) or raw objects."""
    text = ascii_digits(text)
    digits = re.sub(r"\D", "", phone)
    code = phone.split()[0] if phone.startswith("+") and " " in phone else ""
    problems = []
    for needle in {phone, code, digits, digits.lstrip("0"), digits[-9:]}:
        if needle and (needle in text or needle in raw or needle in re.sub(r"\D", "", text)):
            problems.append("a fragment of the phone number is in the PDF")
    for hit in PHONE_LIKE.findall(text):
        problems.append("phone-like string in the text (%d characters)" % len(hit.strip()))
    return problems


def verify(path, original_contact_lines, flags):
    """Raise PublicCvError on the first problem; return the facts."""
    f = inspect_pdf(path)
    problems = []
    town, phone = contact_parts(original_contact_lines[0])
    public_line = public_contact_line(original_contact_lines[0])
    text, raw = f["text"], f["raw"]
    country, email = public_line.split(SEP)[:2]

    if not PAGES[0] <= f["pages"] <= PAGES[1]:
        problems.append("%d pages, expected %d to %d" % (f["pages"], PAGES[0], PAGES[1]))
    if email not in text or country not in text:
        problems.append("email or country missing from the text")
    if _norm(public_line) not in _norm(text):
        problems.append("public contact line not found in the text")
    problems += phone_problems(text, raw, phone)
    for line in text.splitlines():
        if town in line and ("·" in line or "@" in line or "linkedin" in line):
            problems.append("the private place name in a contact line: %r" % line)
    if (export_cv.NATIONALITY_PREFIX in text) != flags["showNationality"]:
        problems.append("nationality line shown=%s, flag=%s"
                        % (export_cv.NATIONALITY_PREFIX in text, flags["showNationality"]))
    problem = cv_privacy.leftover(text, flags)
    if problem:
        problems.append(problem.replace("left after filtering", "in the PDF text"))

    m = f["metadata"]
    if m.get("title") != TITLE or m.get("author") != AUTHOR:
        problems.append("title/author are %r/%r" % (m.get("title"), m.get("author")))
    for key in ("subject", "keywords", "creator", "producer"):
        if m.get(key):
            problems.append("metadata %s is %r" % (key, m[key]))
    if f["xmp"]:
        problems.append("XMP metadata present")
    scrubbed = raw.replace(public_line.split(SEP)[2], "").replace(email, "")  # the profile URL holds the account name
    for label, s in private_strings().items():
        if s and s in scrubbed:
            problems.append("%s found in the PDF objects" % label)
    if f["embedded_files"]:
        problems.append("%d embedded file(s)" % f["embedded_files"])
    if f["ocgs"]:
        problems.append("optional content (layers) present")
    if any(t or kind != "Link" for _, kind, t in f["annotations"]):
        problems.append("annotations other than plain links: %r" % f["annotations"])
    if len(_norm(text)) < 2000:
        problems.append("too little text: not a text PDF?")
    if problems:
        raise PublicCvError("PDF check failed:\n  " + "\n  ".join(problems))
    f["town_in_text"] = text.count(town)
    return f


# ---- main -----------------------------------------------------------------------------------

def read_flags(path):
    with open(path, encoding="utf-8") as fh:
        flags = json.load(fh)
    check_flags(flags)
    return flags


def resolve_cvsrc(args):
    if args.config:
        export_cv.LOCAL_CONFIG = args.config  # local_config() reads it at call time
    return args.cvsrc or export_cv.local_config().get("cvSource")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cvsrc", default=None, help="CV source folder (default: cvSource in site.local.json)")
    parser.add_argument("--config", default=None, help="local config file (default: site.local.json)")
    parser.add_argument("--privacy", default=DEFAULT_PRIVACY)
    parser.add_argument("--out", default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    cvsrc = resolve_cvsrc(args)
    if not cvsrc:
        print("build_public_cv: no CV source folder: pass --cvsrc or put \"cvSource\" in %s "
              "(copy site.local.example.json)" % export_cv.LOCAL_CONFIG, file=sys.stderr)
        return 1
    try:
        flags = read_flags(args.privacy)
        before = snapshot(cvsrc)
        os.makedirs(WORD_DIR, exist_ok=True)
        docx_path = os.path.join(WORD_DIR, "public-cv.docx")
        word_pdf = os.path.join(WORD_DIR, "public-cv.pdf")
        for p in (docx_path, word_pdf):
            if os.path.exists(p):
                os.remove(p)
        try:
            build_docx(cvsrc, flags, docx_path)
            docx_to_pdf(cvsrc, docx_path, word_pdf)
            clean_pdf(word_pdf, args.out)
        finally:
            shutil.rmtree(WORD_DIR, ignore_errors=True)
        if snapshot(cvsrc) != before:
            raise PublicCvError("the CV source folder changed during the build")
        facts = verify(args.out, load_source(cvsrc).CONTACT_LINES, flags)
    except PublicCvError as e:
        print("build_public_cv: %s" % e, file=sys.stderr)
        return 1
    print("wrote %s: %d pages, %d bytes, tagged=%s, lang=%s"
          % (args.out, facts["pages"], facts["bytes"], facts["tagged"], facts["lang"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
