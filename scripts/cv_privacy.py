"""The site.privacy.json rules shared by export_cv.py (cv.json) and build_public_cv.py (the PDF).

Flags: showNationality, showMilitary, showAiTools. When a flag is false its content goes:
  - military: an entry any of whose fields (title, org, place, a bullet) mentions it is dropped;
    any other line mentioning it is dropped;
  - AI tools: the known phrases are cut; a line still mentioning AI tooling is dropped.
Both patterns ignore case (privacy_source.py tells the Node checker so).
"""
import re

FLAG_KEYS = ("showNationality", "showMilitary", "showAiTools")

# "Arakan Army" (a Myanmar armed group in publication titles) is not personal military service.
MILITARY = re.compile(r"\b(Sergeant|NATO|ISAF|military\s+service)\b|(?<!Arakan )\bArmy\b", re.I)
AI_TOOLS = re.compile(r"\bA\.?I\b|AI-assisted|\bClaude\b|ChatGPT|\bGPT\b|Copilot|\bLLMs?\b|large language models?", re.I)
# Longest first: the standard version's phrase is the start of the detailed one.
AI_PHRASES = [
    ", using AI-assisted development (Claude Code) without a dedicated IT team",
    "AI-assisted development tools (Claude Code), ",
    ", using AI-assisted development",
]


def bad_flag(flags):
    """The first flag that is missing or not a bool, or None."""
    for key in FLAG_KEYS:
        if not isinstance(flags.get(key), bool):
            return key
    return None


def strip_line(text, flags):
    """`text` with flag-gated content removed, or None when the whole line goes."""
    if not flags["showMilitary"] and MILITARY.search(text):
        return None
    if not flags["showAiTools"]:
        for phrase in AI_PHRASES:
            text = text.replace(phrase, "")
        if AI_TOOLS.search(text):
            return None
    return text


def drop_entry(flags, *fields):
    """True when an experience entry is military service and hidden: any of its text fields
    (title, org, place, each bullet) mentions it."""
    return not flags["showMilitary"] and any(isinstance(f, str) and MILITARY.search(f) for f in fields)


def leftover(text, flags):
    """A message naming flag-gated content still in `text`, or None."""
    if not flags["showMilitary"] and MILITARY.search(text):
        return "military mention left after filtering: %r" % MILITARY.search(text).group(0)
    if not flags["showAiTools"] and AI_TOOLS.search(text):
        return "AI-tool mention left after filtering: %r" % AI_TOOLS.search(text).group(0)
    return None
