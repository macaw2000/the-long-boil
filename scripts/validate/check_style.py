"""Check: house style for storylets and letters (work order 015, scope 6).

For every storylet and letter:

- the description is at most 45 words, each option label at most 12, each
  outcome's text at most 40 and its Commonplace Book note, if any, at most 30
  (docs/canon/style.md, Limits; a word is a whitespace-separated run, the same
  count as the schema keyword maxWords);
- the longer telling, "full", on the description and on each outcome (work
  order 054), is at most 120 and 150 words. A scene has it on all of them or
  on none (full-missing), so no text is dropped as a scene is shortened;
- a scene with no "full" anywhere has not been shortened yet, and is held to
  the limits it was written to, 120, 25 and 150. The count of those is noted
  on every run, and falls to nothing as work order 054 goes on;
- no description, label, outcome text or note contains a banned word or phrase.
  The banned list is every double-quoted string in the "## Banned" section
  of docs/canon/style.md, read at run time so the list cannot drift from
  canon, plus "the player" (style.md, Voice: "You", never "the player").

A banned phrase matches case-insensitively, as whole words (letters may not
touch either end), with any run of whitespace between its words. It matches
the phrase as written, not its inflections: "delve" does not catch "delved".

Work order 021, part 1: the same rules cover the first-session guide
(guide/*, content/guide/first_session.json). Each step's line is at most 40
words and its button at most 4, and neither contains a banned word or phrase.
The speaker is not checked.

Work order 022, part 1: a Work Order's request line (work_order/*,
content/work_orders/) is at most 25 words ("One line per order, at most 25
words") and contains no banned word or phrase.

Work order 024, section 4: a Ledger Page's title and text (ledger_page/*,
content/ledger/) contain no banned word or phrase. Neither has a word limit
in canon: style.md's Limits table does not list Ledger Pages, and the work
order says only that the title is short. LEDGER_TITLE_MAX_WORDS and
LEDGER_TEXT_MAX_WORDS are therefore unset (None); while either is unset and
any page exists, the check warns once (limit-unset) and does not count that
field's words. Set them from canon; do not guess them.

Files are read leniently: a field that is missing or not a string is the
schema check's to report. Fails when style.md cannot be read or its Banned
section lists nothing. "Any sentence that explains its own joke" is not a
string and is left to the inspector.

Usage: python3 scripts/validate/check_style.py [--root DIR]
"""

import os
import re
import sys

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo

import lib  # noqa: E402
import story  # noqa: E402

CHECK = "style"

# docs/canon/style.md, Limits.
DESCRIPTION_MAX_WORDS = 45
LABEL_MAX_WORDS = 12
OUTCOME_MAX_WORDS = 40
NOTE_MAX_WORDS = 30
# The longer tellings, and every field of a scene not yet shortened (work order 054).
FULL_DESCRIPTION_MAX_WORDS = 120
FULL_OUTCOME_MAX_WORDS = 150
OLD_LABEL_MAX_WORDS = 25

# Work order 021, part 1: "a word limit of 40 for a line and 4 for a button".
GUIDE_LINE_MAX_WORDS = 40
GUIDE_BUTTON_MAX_WORDS = 4
GUIDE_LIMITS = {"line": GUIDE_LINE_MAX_WORDS, "button": GUIDE_BUTTON_MAX_WORDS}

# Work order 022, part 3: "One line per order, at most 25 words".
REQUEST_MAX_WORDS = 25

# Work order 024, section 4: no limit in canon yet. Open question; see the
# docstring. None means unset: the field's words are not counted.
LEDGER_TITLE_MAX_WORDS = None
LEDGER_TEXT_MAX_WORDS = None
LEDGER_LIMITS = {"title": LEDGER_TITLE_MAX_WORDS, "text": LEDGER_TEXT_MAX_WORDS}
# Work order 038: a stop's label sits under a mark at phone width.
ROAD_LIMITS = {"title": 6, "goal": 8, "label": 4, "hint": 6}
# Work order 042: a look's name and description sit on a tile 136 pixels wide.
LOOKS_LIMITS = {"name": 4, "description": 25}
# Work order 039: an email to someone who may have played for a minute.
EMAIL_LIMITS = {"subject": 10, "lines": 60, "button": 4, "opt_out": 30, "opt_out_link": 4}

# docs/canon/style.md, Voice; work order 015, scope 6.
ALWAYS_BANNED = ("the player",)


def banned_phrases(root):
    """Returns (phrases, error)."""
    try:
        with open(os.path.join(root, story.STYLE_PATH), "r", encoding="utf-8") as fh:
            text = fh.read()
    except OSError as exc:
        return None, "cannot be read: %s" % (exc.strerror or exc.__class__.__name__)
    except UnicodeDecodeError as exc:
        return None, "is not UTF-8: %s" % exc
    match = re.search(r"^## Banned[ \t]*$(.*?)(?=^## |\Z)", text, re.M | re.S)
    if not match:
        return None, "has no \"## Banned\" section"
    found = [p.strip() for p in re.findall(r'"([^"\n]+)"', match.group(1)) if p.strip()]
    if not found:
        return None, "its \"## Banned\" section lists no quoted word or phrase"
    out = []
    for phrase in found + list(ALWAYS_BANNED):
        if phrase.lower() not in [p.lower() for p in out]:
            out.append(phrase)
    return out, None


def _pattern(phrase):
    words = [re.escape(w) for w in phrase.split()]
    return re.compile(r"(?<![A-Za-z])" + r"\s+".join(words) + r"(?![A-Za-z])", re.I)


def _tellings(data):
    """(pointer, dict) for the scene and each of its outcomes: what may carry a "full"."""
    return [("", data)] + [("/options/%d/%s" % (index, key), outcome)
                           for index, option in story.options(data)
                           for key, outcome in story.outcomes(option)]


def shortened(data):
    """Whether work order 054 has reached this scene: any "full" in it says so."""
    return any("full" in part for _p, part in _tellings(data))


def reading_words(data):
    """Words read to play the scene once: the description and one outcome, their mean."""
    count = lambda text: len(text.split()) if isinstance(text, str) else 0
    texts = [count(part.get("text")) for pointer, part in _tellings(data) if pointer]
    return count(data.get("description")) + (sum(texts) / float(len(texts)) if texts else 0)


def _fields(data):
    """(pointer, text, word limit) for each prose field, leniently."""
    out = []
    short = shortened(data)
    if isinstance(data.get("description"), str):
        out.append(("/description", data["description"],
                    DESCRIPTION_MAX_WORDS if short else FULL_DESCRIPTION_MAX_WORDS))
    for pointer, part in _tellings(data):
        if isinstance(part.get("full"), str):
            out.append((pointer + "/full", part["full"],
                        FULL_OUTCOME_MAX_WORDS if pointer else FULL_DESCRIPTION_MAX_WORDS))
    for index, option in story.options(data):
        if isinstance(option.get("label"), str):
            out.append(("/options/%d/label" % index, option["label"],
                        LABEL_MAX_WORDS if short else OLD_LABEL_MAX_WORDS))
        for key, outcome in story.outcomes(option):
            if isinstance(outcome.get("text"), str):
                out.append(("/options/%d/%s/text" % (index, key), outcome["text"],
                            OUTCOME_MAX_WORDS if short else FULL_OUTCOME_MAX_WORDS))
            if isinstance(outcome.get("note"), str):
                out.append(("/options/%d/%s/note" % (index, key), outcome["note"],
                            NOTE_MAX_WORDS))
    return out


def _check_text(report, path, ident, pointer, text, limit, patterns):
    words = len(text.split())
    if limit is not None and words > limit:
        report.fail("too-long", path, "%s has %d words; at most %d allowed"
                    % (pointer, words, limit), ident)
    for phrase, pattern in patterns:
        hit = pattern.search(text)
        if hit:
            report.fail("banned", path, "%s contains %r (banned: %r)"
                        % (pointer, hit.group(0), phrase), ident)


def run(root):
    report = lib.Report(CHECK)
    phrases, error = banned_phrases(root)
    if error:
        report.fail("style-unreadable", story.STYLE_PATH, error)
        return report
    patterns = [(p, _pattern(p)) for p in phrases]
    files = story.story_files(root)
    fields = 0
    for path, data in files:
        ident = story.file_id(data)
        if shortened(data):
            for pointer, part in _tellings(data):
                if "full" not in part:
                    report.fail("full-missing", path, "%s has no \"full\"; a shortened scene keeps "
                                "the longer telling of its description and of every outcome"
                                % (pointer or "the scene"), ident)
        for pointer, text, limit in _fields(data):
            fields += 1
            _check_text(report, path, ident, pointer, text, limit, patterns)
    guides = story.guide_files(root)
    for path, data in guides:
        ident = story.file_id(data)
        for pointer, text, field in story.guide_prose_fields(data):
            fields += 1
            _check_text(report, path, ident, pointer, text, GUIDE_LIMITS[field], patterns)
    orders = story.work_order_files(root)
    for path, data in orders:
        ident = story.file_id(data)
        for pointer, text in story.work_order_prose_fields(data):
            fields += 1
            _check_text(report, path, ident, pointer, text, REQUEST_MAX_WORDS, patterns)
    pages = story.ledger_files(root)
    for path, data in pages:
        ident = story.file_id(data)
        for pointer, text, field in story.ledger_prose_fields(data):
            fields += 1
            _check_text(report, path, ident, pointer, text, LEDGER_LIMITS[field], patterns)
    for path, data in story.road_files(root):
        for index, section in story.road_sections(data):
            for pointer, text, field in story.road_prose_fields(section, index):
                fields += 1
                _check_text(report, path, story.file_id(data), pointer, text, ROAD_LIMITS[field], patterns)
    for path, data in story.email_files(root):
        for pointer, text, field in story.email_prose_fields(data):
            fields += 1
            _check_text(report, path, story.file_id(data), pointer, text, EMAIL_LIMITS[field], patterns)
        # The lines' limit is for all of them together.
        words = sum(len(text.split()) for _p, text, field in story.email_prose_fields(data) if field == "lines")
        if words > EMAIL_LIMITS["lines"]:
            report.fail("too-long", path, "/lines have %d words in all; at most %d allowed"
                        % (words, EMAIL_LIMITS["lines"]), story.file_id(data))
    for path, data in story.looks_files(root):
        for pointer, text, field in story.looks_prose_fields(data):
            fields += 1
            _check_text(report, path, story.file_id(data), pointer, text, LOOKS_LIMITS[field], patterns)
    unset = sorted(name for name, value in (("LEDGER_TITLE_MAX_WORDS", LEDGER_TITLE_MAX_WORDS),
                                            ("LEDGER_TEXT_MAX_WORDS", LEDGER_TEXT_MAX_WORDS))
                   if value is None)
    if pages and unset:
        report.warn("limit-unset", None,
                    "%s unset in check_style.py: no canon word limit for Ledger Pages yet, so "
                    "%d page(s) were checked for banned words only" % (" and ".join(unset), len(pages)))
    storylets, letters = story.count_kinds(files)
    done = sorted(reading_words(data) for _p, data in files if shortened(data))
    if done:
        middle = len(done) // 2
        median = done[middle] if len(done) % 2 else (done[middle - 1] + done[middle]) / 2.0
        report.note("%d of %d scenes shortened (work order 054); the median of those reads in "
                    "%.0f words" % (len(done), len(files), median))
    report.note("%d storylet file(s), %d letter file(s), %d guide file(s), %d Work Order "
                "file(s), %d Ledger Page file(s), %d prose field(s); banned: %s%s"
                % (storylets, letters, len(guides), len(orders), len(pages), fields,
                   ", ".join(repr(p) for p in phrases),
                   "; nothing to check"
                   if not files and not guides and not orders and not pages else ""))
    return report


def main(argv):
    return run(lib.parse_root(argv)).emit()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
