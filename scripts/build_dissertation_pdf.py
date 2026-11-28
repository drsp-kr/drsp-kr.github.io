"""Copy the doctoral dissertation into the site and normalise its document metadata.

    <cv python> scripts/build_dissertation_pdf.py [--src PATH] [--config PATH]
    npm run dissertation:pdf

Needs pymupdf. A manual step, like the CV PDF: the Astro build only copies the committed
files and never runs this.

--src defaults to "dissertationPdf" in the git-ignored site.local.json (see
site.local.example.json). The source PDF is opened read only and never written.

Writes:
  public/research/dissertation/park-2026-justice-that-does-not-travel.pdf
      the source PDF with its pages untouched; only the document information changes
      (Title, Author, Subject; no Keywords, Creator or Producer; /Lang en-US; the title
      shown in the viewer's title bar), saved with garbage collection;
  src/data/dissertation.json
      generated facts the site reads (never edit by hand): the file name, size, page
      count and SHA-256 of that PDF, the title page's title, author, month, year and
      degree, and the abstract as the author wrote it (see abstract_paragraphs).
Only the title page lines above the committee and the ABSTRACT page are read for the
site; no other name in the front matter is copied anywhere.

Then it verifies the result: page count, every page's text identical to the source,
the outline identical, under 5MB, the title page order (title, then "by", then the
author), a "References" or "Bibliography" heading, the metadata as set, and the
dissertation title equal to the one in src/data/cv.json.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.dirname(HERE)
LOCAL_CONFIG = os.path.join(SITE, "site.local.json")
CV_JSON = os.path.join(SITE, "src", "data", "cv.json")
OUT_NAME = "park-2026-justice-that-does-not-travel.pdf"
OUT_DIR = os.path.join(SITE, "public", "research", "dissertation")
DATA_OUT = os.path.join(SITE, "src", "data", "dissertation.json")

AUTHOR = "Sinmyung Park"
LANG = "en-US"  # submitted in American English
MAX_BYTES = 5 * 1024 * 1024  # Google Scholar does not index larger files
LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st"}
MONTHS = ("January February March April May June July August September October November December").split()


def fail(msg):
    raise SystemExit("build_dissertation_pdf: " + msg)


def local_config(path=LOCAL_CONFIG):
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def cv_dissertation_title(path=CV_JSON):
    with open(path, encoding="utf-8") as f:
        cv = json.load(f)
    for note in cv["education"][0]["notes"]:
        if note.startswith("Dissertation: "):
            return note[len("Dissertation: "):]
    fail("no 'Dissertation: ' note on the latest degree in cv.json")


def repair(text, notes):
    """Undo what PDF extraction adds: ligature characters and soft hyphens. Nothing else."""
    out = text
    for lig, plain in LIGATURES.items():
        if lig in out:
            notes.append("ligature %r replaced by %r" % (lig, plain))
            out = out.replace(lig, plain)
    if "­" in out:
        notes.append("soft hyphen removed")
        out = out.replace("­", "")
    return out


def join_lines(lines, notes):
    """Lines of one paragraph -> one string. A line that ends in a hyphen is joined to the
    next without a space and the hyphen is kept: Word does not hyphenate this document,
    so a hyphen at a line end is the author's own (each one is noted for review)."""
    out = ""
    for line in lines:
        line = line.strip()
        if not line:
            continue
        if not out:
            out = line
        elif out.endswith("-"):
            notes.append("line-end hyphen kept: %r + %r" % (out.split()[-1], line.split()[0]))
            out += line
        else:
            out += " " + line
    return out


def page_lines(page):
    """[(x0, y0, text)] of a page in reading order."""
    rows = []
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            text = "".join(s["text"] for s in line["spans"])
            if text.strip():
                rows.append((line["bbox"][0], line["bbox"][1], text))
    rows.sort(key=lambda r: (round(r[1], 1), r[0]))
    return rows


def abstract_paragraphs(rows, notes):
    """The ABSTRACT page's rows -> paragraphs. The heading and the page number (a lone
    roman numeral) are dropped; a paragraph starts at a first-line indent."""
    body = [r for r in rows if not re.fullmatch(r"\s*[ivxlc]+\s*", r[2])]
    if not body or body[0][2].strip() != "ABSTRACT":
        fail("the abstract page does not start with the heading ABSTRACT")
    body = body[1:]
    left = min(r[0] for r in body)
    paras, cur = [], []
    for x, _, text in body:
        if x > left + 18 and cur:
            paras.append(cur)
            cur = []
        cur.append(text)
    if cur:
        paras.append(cur)
    return [repair(join_lines(p, notes), notes) for p in paras]


def title_page(rows):
    """Title, author, month, year and degree from the title page; nothing below the degree."""
    lines = [r[2].strip() for r in rows]
    date_at = next((i for i, l in enumerate(lines) if re.fullmatch(r"(%s) \d{4}" % "|".join(MONTHS), l)), None)
    if date_at is None or "by" not in lines:
        fail("the title page does not read: university, month year, title, by, author")
    by_at = lines.index("by")
    # the title is everything above "by" except the university (capitals) and the date,
    # wherever the template puts those two
    title = " ".join(l for i, l in enumerate(lines[:by_at]) if i != date_at and l != l.upper())
    month, year = lines[date_at].split()
    deg_at = next((i for i, l in enumerate(lines) if l.endswith("Requirements for the Degree")), None)
    if deg_at is None:
        fail("no degree line on the title page")
    return {"title": title, "author": lines[by_at + 1], "month": month, "year": year, "degree": lines[deg_at + 1]}


def find_abstract_page(doc):
    for i in range(min(doc.page_count, 12)):
        rows = page_lines(doc[i])
        texts = [r[2].strip() for r in rows if not re.fullmatch(r"\s*[ivxlc]+\s*", r[2])]
        if texts and texts[0] == "ABSTRACT":
            return i
    fail("no ABSTRACT page in the first 12 pages")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def normalise(src, dst, title, subject):
    import fitz  # pymupdf

    doc = fitz.open(src)
    meta = dict(doc.metadata)
    doc.set_metadata({
        "title": title,
        "author": AUTHOR,
        "subject": subject,
        "keywords": "",
        "creator": "",
        "producer": "",
        "creationDate": meta.get("creationDate", ""),
        "modDate": meta.get("modDate", ""),
    })
    doc.del_xml_metadata()
    cat = doc.pdf_catalog()
    doc.xref_set_key(cat, "Lang", "(%s)" % LANG)
    doc.xref_set_key(cat, "ViewerPreferences", "<</DisplayDocTitle true>>")
    doc.save(dst, garbage=4, deflate=True, no_new_id=True)  # keep the source /ID: the same input gives the same bytes
    doc.close()


def verify(src, dst, expect):
    import fitz

    a, b = fitz.open(src), fitz.open(dst)
    problems = []
    if b.page_count != a.page_count:
        problems.append("page count %d, source %d" % (b.page_count, a.page_count))
    differing = [i + 1 for i in range(min(a.page_count, b.page_count)) if a[i].get_text() != b[i].get_text()]
    if differing:
        problems.append("text differs from the source on pages %s" % differing[:10])
    if a.get_toc() != b.get_toc():
        problems.append("outline differs from the source")
    size = os.path.getsize(dst)
    if size >= MAX_BYTES:
        problems.append("%d bytes, 5MB or more" % size)
    m = b.metadata
    for key, want in (("title", expect["title"]), ("author", AUTHOR), ("subject", expect["subject"]),
                      ("keywords", ""), ("creator", ""), ("producer", "")):
        if (m.get(key) or "") != want:
            problems.append("metadata %s is %r" % (key, m.get(key)))
    if b.get_xml_metadata():
        problems.append("XMP metadata present")
    lang = b.xref_get_key(b.pdf_catalog(), "Lang")
    if lang != ("string", LANG):
        problems.append("/Lang is %r" % (lang,))
    # the title page: the title lines, then "by", then the author, all in the largest size used
    spans = [(s["size"], s["text"].strip()) for blk in b[0].get_text("dict")["blocks"]
             for ln in blk.get("lines", []) for s in ln["spans"] if s["text"].strip()]
    texts = [t for _, t in spans]
    largest = max(sz for sz, _ in spans)
    tp = title_page(page_lines(b[0]))
    if tp["title"] != expect["title"] or tp["author"] != AUTHOR:
        problems.append("title page reads %r by %r" % (tp["title"], tp["author"]))
    title_sizes = [sz for sz, t in spans if t and t in expect["title"]]
    if not title_sizes or min(title_sizes) < largest:
        problems.append("the title is not set in the largest size on the first page")
    if not texts.index(expect["title"].split(":")[0] + ":") < texts.index("by") < texts.index(AUTHOR):
        problems.append("the author does not follow the title")
    refs = [i + 1 for i in range(b.page_count)
            if any(re.fullmatch(r"\s*(REFERENCES|References|BIBLIOGRAPHY|Bibliography)\s*", l)
                   for l in b[i].get_text().splitlines())]
    if not refs:
        problems.append("no References or Bibliography heading")
    report = {"pages": b.page_count, "bytes": size, "sizes_on_title_page": sorted({round(sz, 1) for sz, _ in spans}),
              "references_heading_pages": refs, "metadata": m, "lang": lang[1]}
    a.close()
    b.close()
    return problems, report


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--src", default=None, help="the dissertation PDF (default: dissertationPdf in site.local.json)")
    p.add_argument("--config", default=LOCAL_CONFIG, help="local config file (default: site.local.json)")
    args = p.parse_args(argv)
    src = args.src or local_config(args.config).get("dissertationPdf")
    if not src or not os.path.isfile(src):
        fail("no source PDF: pass --src or set dissertationPdf in site.local.json (see site.local.example.json)")

    import fitz

    notes = []
    with fitz.open(src) as doc:
        tp = title_page(page_lines(doc[0]))
        abstract = abstract_paragraphs(page_lines(doc[find_abstract_page(doc)]), notes)
    cv_title = cv_dissertation_title()
    if tp["title"] != cv_title:
        fail("the title page title differs from cv.json: %r vs %r" % (tp["title"], cv_title))
    if tp["author"] != AUTHOR:
        fail("the title page author is %r, expected %r" % (tp["author"], AUTHOR))
    subject = "Doctoral dissertation, Arizona State University, %s" % tp["year"]

    os.makedirs(OUT_DIR, exist_ok=True)
    dst = os.path.join(OUT_DIR, OUT_NAME)
    with tempfile.TemporaryDirectory() as tmp:
        work = os.path.join(tmp, OUT_NAME)
        normalise(src, work, tp["title"], subject)
        problems, report = verify(src, work, {"title": tp["title"], "subject": subject})
        if problems:
            fail("the built PDF failed its checks:\n  " + "\n  ".join(problems))
        shutil.copyfile(work, dst)

    data = {
        "_generated": "by scripts/build_dissertation_pdf.py from the dissertation PDF; never edit by hand",
        "pdf": {"file": OUT_NAME, "bytes": os.path.getsize(dst), "pages": report["pages"], "sha256": sha256(dst)},
        "titlePage": tp,
        "abstract": abstract,
    }
    with open(DATA_OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print("wrote %s (%d pages, %d bytes, sha256 %s)" % (os.path.relpath(dst, SITE), report["pages"], report["bytes"], data["pdf"]["sha256"]))
    print("wrote %s (%d abstract paragraph(s))" % (os.path.relpath(DATA_OUT, SITE), len(abstract)))
    print("title page sizes %s; References heading on PDF page(s) %s" % (report["sizes_on_title_page"], report["references_heading_pages"]))
    print("metadata %s; /Lang %s" % ({k: v for k, v in report["metadata"].items() if v}, report["lang"]))
    for n in notes:
        print("abstract note: " + n)


if __name__ == "__main__":
    main()
