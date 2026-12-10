"""Check every grammar under grammars/ (or those named): schema, licence rule,
README up to date, LICENSE present.  Usage: check.py [--write] [lang ...]
--write regenerates README.md instead of failing on a stale one."""
import json
import sys
from pathlib import Path

import jsonschema
import yaml

sys.path.insert(0, str(Path(__file__).parent))
from licence import DISPLAY, LicenceError, outgoing_licence  # noqa: E402
from readme_gen import render  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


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
    lic = gdir / "LICENSE"
    if not lic.is_file() or DISPLAY[required] not in lic.read_text(encoding="utf-8"):
        errs.append(f"{gdir.name}: LICENSE missing or does not name {DISPLAY[required]}")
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
