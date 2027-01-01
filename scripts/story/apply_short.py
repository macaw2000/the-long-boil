"""Puts the short tellings in docs/drafts/ into the scenes (work order 054).

The drafts are a Markdown file Jeremy edits. For each scene it names, this
moves the text the scene has today, as it stands, into "full", and puts the
draft's short text and labels in its place. Nothing else in the scene changes:
ids, requirements, odds and effects are not in the drafts at all.

A scene in the drafts looks like this; every option and outcome must be there:

    ## prologue.sprocket_row.who_you_are
    The short description.
    ### 1. The option's label
    The short outcome.
    ### 3. A label with a challenge
    What happens on a success.
    **Failure:** What happens on a failure.

Lines starting with ">" are notes and are ignored. Run it again after another
edit: a scene already shortened keeps its "full" and takes the new short text.

  python3 scripts/story/apply_short.py docs/drafts/054-prologue.md           # check only
  python3 scripts/story/apply_short.py docs/drafts/054-prologue.md --write   # change content/

Then: python3 scripts/validate/run.py, and the registrar's rows for the scenes.
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# docs/canon/style.md, Limits. The style check enforces them; this says so sooner.
LIMITS = {"description": 45, "label": 12, "outcome": 40}


def squash(lines):
    return " ".join(" ".join(lines).split())


def read_drafts(text):
    """{scene id: (description, [(label, success, failure or None)])}"""
    scenes = {}
    for block in re.split(r"^## ", text, flags=re.M)[1:]:
        lines = [l for l in block.split("\n") if not l.startswith(">")]
        ident = lines[0].strip()
        if not re.match(r"^(prologue|act[1-3])\.", ident):
            continue
        parts = re.split(r"^### \d+\. ", "\n".join(lines[1:]), flags=re.M)
        options = []
        for part in parts[1:]:
            label, _, body = part.partition("\n")
            success, failure = (re.split(r"^\*\*Failure:\*\*", body, flags=re.M) + [None])[:2]
            options.append((label.strip(), squash([success]), squash([failure]) if failure else None))
        scenes[ident] = (squash([parts[0]]), options)
    return scenes


def shorten(scene, draft):
    """The scene with the draft's text, and its own kept in "full". Raises ValueError if they do not match."""
    description, options = draft
    if len(options) != len(scene["options"]):
        raise ValueError("has %d options; the draft has %d" % (len(scene["options"]), len(options)))
    out = {}
    for key, value in scene.items():
        if key == "full":
            continue
        out[key] = description if key == "description" else value
        if key == "description":
            out["full"] = scene.get("full", value)
    out["options"] = []
    for n, (option, (label, success, failure)) in enumerate(zip(scene["options"], options), 1):
        if ("failure" in option) != (failure is not None):
            raise ValueError("option %d %s a failure in the scene" % (n, "has" if "failure" in option else "has not"))
        new = dict(option, label=label)
        for key, text in (("success", success), ("failure", failure)):
            if key in option:
                old = option[key]
                new[key] = dict([("text", text), ("full", old.get("full", old["text"]))]
                                + [(k, v) for k, v in old.items() if k not in ("text", "full")])
        out["options"].append(new)
    return out


def over(draft):
    description, options = draft
    fields = [("description", "description", description)]
    for n, (label, success, failure) in enumerate(options, 1):
        fields += [("label", "option %d's label" % n, label), ("outcome", "option %d" % n, success)]
        if failure:
            fields.append(("outcome", "option %d's failure" % n, failure))
    for kind, name, text in fields:
        words = len(text.split())
        if not words:
            yield "%s is empty" % name
        elif words > LIMITS[kind]:
            yield "%s has %d words; at most %d" % (name, words, LIMITS[kind])


def main(argv):
    paths = [a for a in argv if not a.startswith("--")]
    if len(paths) != 1:
        sys.exit(__doc__)
    with open(paths[0], encoding="utf-8") as fh:
        drafts = read_drafts(fh.read())
    bad, ready = 0, []
    for ident, draft in drafts.items():
        found = [p for p in (os.path.join(ROOT, "content", d, ident + ".json") for d in ("storylets", "letters")) if os.path.exists(p)]
        problems = list(over(draft)) if found else ["no such scene"]
        if found and not problems:
            with open(found[0], encoding="utf-8") as fh:
                scene = json.load(fh)
            try:
                ready.append((found[0], shorten(scene, draft)))
            except ValueError as exc:
                problems = [str(exc)]
        for problem in problems:
            bad += 1
            print("%s: %s" % (ident, problem))
    print("%d scene(s) ready, %d problem(s)" % (len(ready), bad))
    if bad or not ready:
        return 1
    if "--write" in argv:
        for path, scene in ready:
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(scene, indent=2, ensure_ascii=False) + "\n")
        print("written")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
