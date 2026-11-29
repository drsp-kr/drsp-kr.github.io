"""Check the built public CV PDF (integration check after `npm run cv:pdf`).

    <cv python> scripts/check_public_cv.py [PDF] [--shots DIR] [--cvsrc PATH]

Asserts with pymupdf: 2 to 4 pages (the detailed version); the public contact line, the email and "Uganda" are in the
text; no phone fragment anywhere in the PDF's objects; the contact line's private place name in
no contact line; Title/Author as set, no other metadata, no XMP, no account name or file path; no
attachments, layers or annotations; flag-gated content as site.privacy.json says.
--shots renders each page to PNG for a visual check.
"""
import argparse
import os
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_public_cv as B  # noqa: E402


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("pdf", nargs="?", default=B.DEFAULT_OUT)
    p.add_argument("--shots", default=None)
    p.add_argument("--cvsrc", default=None)
    p.add_argument("--config", default=None)
    p.add_argument("--privacy", default=B.DEFAULT_PRIVACY)
    args = p.parse_args(argv)
    cvsrc = B.resolve_cvsrc(args)
    if not cvsrc:
        print("check_public_cv: no CV source folder: pass --cvsrc or put \"cvSource\" in %s"
              % B.export_cv.LOCAL_CONFIG, file=sys.stderr)
        return 1
    try:
        facts = B.verify(args.pdf, B.load_source(cvsrc).CONTACT_LINES, B.read_flags(args.privacy))
    except B.PublicCvError as e:
        print("check_public_cv: %s" % e, file=sys.stderr)
        return 1
    for key in ("pages", "bytes", "metadata", "catalog", "tagged", "marked", "lang",
                "display_doc_title", "embedded_files", "ocgs", "annotations", "images", "fonts",
                "town_in_text"):
        print("%s: %r" % (key, facts[key]))
    print("xmp: %r" % facts["xmp"])
    if args.shots:
        import fitz
        os.makedirs(args.shots, exist_ok=True)
        doc = fitz.open(args.pdf)
        for page in doc:
            out = os.path.join(args.shots, "cv-page-%d.png" % (page.number + 1))
            page.get_pixmap(dpi=110).save(out)
            print("shot:", out)
    print("check_public_cv: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
