"""Check every grammar under grammars/ (or those named): schema, licence rule,
README up to date, LICENSE present, FieldWorks set to HermitCrab.  Usage: check.py [--write] [lang ...]
--write regenerates README.md instead of failing on a stale one."""
import html
import json
import re
import sys
from pathlib import Path

import jsonschema
import yaml

sys.path.insert(0, str(Path(__file__).parent))
from licence import DISPLAY, LicenceError, outgoing_licence  # noqa: E402
from readme_gen import render  # noqa: E402

FULL_TEXT = {  # distinctive lines of the canonical licence texts
    "CC-BY-4.0": ["Creative Commons Attribution 4.0 International Public License"],
    "CC-BY-SA-4.0": ["Creative Commons Attribution-ShareAlike 4.0 International Public License"],
    "GPL-3.0-only": ["GNU GENERAL PUBLIC LICENSE", "Version 3, 29 June 2007"],
}
MIN_LICENCE_CHARS = 5000
EXAMPLE_MARKER = ".example"  # exempts a placeholder from content checks; release refuses it

# Published before this check. FieldWorks opens them with XAmple; each leaves the list at its next release.
NO_PARSER_SET = {"ceb", "isl", "swh", "tam", "tur"}

ROOT = Path(__file__).resolve().parent.parent


def names_hermitcrab(fwdata):
    """Whether a FieldWorks project selects HermitCrab. Without a choice FieldWorks uses XAmple."""
    text = html.unescape(fwdata.read_text(encoding="utf-8"))
    params = re.search(r"<ParserParameters>\s*<Uni>(.*?)</Uni>", text, re.S)
    return bool(params and re.search(r"<ActiveParser>HC</ActiveParser>", params.group(1)))


def check_parser(gdir):
    """Return an error string for each project whose parser choice is not as expected."""
    known = gdir.name in NO_PARSER_SET
    errs = []
    for fwdata in sorted((gdir / "project").glob("*.fwdata")):
        if names_hermitcrab(fwdata):
            if known:
                errs.append(f"{gdir.name}: {fwdata.name} now names HermitCrab: "
                            "remove it from NO_PARSER_SET in tools/check.py")
        elif not known:
            errs.append(f"{gdir.name}: {fwdata.name} does not name HermitCrab, so FieldWorks opens it with "
                        "XAmple (ParserParameters needs <ActiveParser>HC</ActiveParser>)")
    return errs


def check_grammar(gdir, write=False):
    """Return a list of error strings for one grammar directory."""
    errs = []
    sp = gdir / "SOURCES.yaml"
    if not sp.is_file():
        return [f"{gdir.name}: SOURCES.yaml missing"]
    data = yaml.safe_load(sp.read_text(encoding="utf-8"))
    schema = json.loads((ROOT / "schema" / "sources.schema.json").read_text())
    schema_errs = sorted(jsonschema.Draft202012Validator(schema).iter_errors(data), key=str)
    if schema_errs:
        return [f"{gdir.name}: schema: {e.message}" for e in schema_errs]
    if data["language"]["code"] != gdir.name:
        errs.append(f"{gdir.name}: language.code {data['language']['code']!r} != directory name")
    try:
        required = outgoing_licence(data["sources"])
    except LicenceError as e:
        return errs + [f"{gdir.name}: {e}"]
    if data["outgoing_licence"] != required:
        errs.append(f"{gdir.name}: outgoing_licence is {data['outgoing_licence']} "
                    f"but the copied sources require {required}")
        return errs
    if not (gdir / EXAMPLE_MARKER).exists():
        for sub in ("project", "guide"):
            d = gdir / sub
            if not d.is_dir() or not any(p.is_file() for p in d.rglob("*")):
                errs.append(f"{gdir.name}: {sub}/ missing or empty")
        errs += check_parser(gdir)
        lic = gdir / "LICENSE"
        text = lic.read_text(encoding="utf-8") if lic.is_file() else ""
        if len(text) < MIN_LICENCE_CHARS or not all(m in text for m in FULL_TEXT[required]):
            errs.append(f"{gdir.name}: LICENSE is not the full {DISPLAY[required]} text")
    readme = gdir / "README.md"
    want = render(data)
    if write:
        readme.write_text(want, encoding="utf-8")
    elif not readme.is_file() or readme.read_text(encoding="utf-8") != want:
        errs.append(f"{gdir.name}: README.md is not the generator output (run tools/check.py --write)")
    return errs


def main(argv):
    write = "--write" in argv
    names = [a for a in argv if not a.startswith("--")]
    gdirs = [ROOT / "grammars" / n for n in names] or sorted(
        p for p in (ROOT / "grammars").iterdir() if p.is_dir())
    errs = []
    for g in gdirs:
        errs += check_grammar(g, write)
    for e in errs:
        print("FAIL", e)
    print(f"checked {len(gdirs)} grammar(s), {len(errs)} error(s)")
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
