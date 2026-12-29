"""Check every grammar under grammars/ (or those named): schema, licence rule,
README up to date, LICENSE present, FieldWorks set to HermitCrab, every FieldWorks Text listed.  Usage: check.py [--write] [lang ...]
--write regenerates README.md instead of failing on a stale one."""
import html
import json
import re
import sys
import unicodedata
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
NO_PARSER_SET = set()

ROOT = Path(__file__).resolve().parent.parent


# A Text is class Text only, so StText records do not match. The pattern starts with a literal, which keeps
# the scan of a large project fast, and allows any quote style and spacing.
TEXT_CLASS = re.compile(r"""class\s*=\s*(["'])Text\1""")
GUID = re.compile(r"""\sguid\s*=\s*(["'])(.*?)\1""")
ALTERNATIVE = re.compile(r"<AUni\b[^>]*?(?:/>|>(.*?)</AUni\s*>)", re.S)


def read_projects(gdir):
    """(path, content) of each FieldWorks project of a grammar, read once for every check."""
    return [(p, p.read_text(encoding="utf-8")) for p in sorted((gdir / "project").glob("*.fwdata"))]


def unread_projects(gdir):
    """Files under project/ that look like a project and that read_projects does not read."""
    top = gdir / "project"
    return [p for p in sorted(top.rglob("*")) if p.is_file() and re.search(r"\.fw(data|backup)", p.name, re.I)
            and not (p.parent == top and p.name.endswith(".fwdata"))]


def names_hermitcrab(text):
    """Whether a FieldWorks project selects HermitCrab. Without a choice FieldWorks uses XAmple."""
    params = re.search(r"<ParserParameters>\s*<Uni>(.*?)</Uni>", text, re.S)
    return bool(params and re.search(r"<ActiveParser>HC</ActiveParser>", html.unescape(params.group(1))))


def check_parser(gdir, projects=None):
    """Return an error string for each project whose parser choice is not as expected."""
    known = gdir.name in NO_PARSER_SET
    errs = []
    for fwdata, text in read_projects(gdir) if projects is None else projects:
        if names_hermitcrab(text):
            if known:
                errs.append(f"{gdir.name}: {fwdata.name} now names HermitCrab: "
                            "remove it from NO_PARSER_SET in tools/check.py")
        elif not known:
            errs.append(f"{gdir.name}: {fwdata.name} does not name HermitCrab, so FieldWorks opens it with "
                        "XAmple (ParserParameters needs <ActiveParser>HC</ActiveParser>)")
    return errs


def _plain(title):
    return unicodedata.normalize("NFC", title).strip()


def text_records(content):
    """(opening tag, body) of each record of class Text, wherever `class` stands in the tag."""
    for m in TEXT_CLASS.finditer(content):
        start = content.rfind("<", 0, m.start())
        if not (content[m.start() - 1].isspace() and re.fullmatch(r"<rt\s[^>]*", content[start:m.start()])):
            continue
        end = content.find(">", m.end())
        tag = content[start:end + 1]
        yield tag, "" if tag.endswith("/>") else content[end + 1:content.find("</rt", end)]


def project_texts(projects):
    """{guid: names of the Text, one per writing system} for the Texts in the projects."""
    found = {}
    for _, content in projects:
        for tag, body in text_records(content):
            guid = GUID.search(tag)
            name = re.search(r"<Name>(.*?)</Name>", body, re.S)
            names = [_plain(html.unescape(n)) for n in ALTERNATIVE.findall(name.group(1))] if name else []
            found[guid.group(2).lower() if guid else ""] = [n for n in names if n]
    return found


def held_out_sets():
    """The held-out sets registered in quality/corpora.json."""
    corpora = json.loads((ROOT / "quality" / "corpora.json").read_text(encoding="utf-8"))["corpora"]
    return [c for c in corpora if c["group"] == "heldout"]


def _address(url):
    return re.sub(r"^https?://", "", url).rstrip("/")


def held_out_matches(titles, url):
    """The ids of the held-out sets that have one of the titles (of the set or an article) or the URL."""
    wanted = {_plain(t).casefold() for t in titles}
    found = []
    for s in held_out_sets():
        articles = s.get("texts", [])
        names = [s["id"], s["title"], *(t.get("title") for t in articles)]
        urls = [s.get("url"), *(t.get("url") for t in articles)]
        if (wanted & {_plain(n).casefold() for n in names if n}
                or _address(url) in {_address(u) for u in urls if u}):
            found.append(s["id"])
    return found


def check_texts(gdir, data, projects):
    """Return the errors in how `texts` in SOURCES.yaml matches the Texts in the projects."""
    errs = []
    present = project_texts(projects)
    sources = {}
    for s in data["sources"]:
        sources.setdefault(s["name"], []).append(s)
    listed = set()
    for t in data.get("texts", []):
        guid, title = t["guid"].lower(), t["title"]
        where = f"{gdir.name}: text {title!r} ({guid})"
        if guid in listed:
            errs.append(f"{where} is listed twice: keep one row per guid under texts in SOURCES.yaml")
            continue
        listed.add(guid)
        names = present.get(guid)
        if names is None:
            errs.append(f"{where} is not in the project: remove its row from texts, or correct the guid")
        elif _plain(title) not in (names or [""]):
            actual = " or ".join(map(repr, names)) or "no name"
            errs.append(f"{where}: the project calls it {actual}: copy that into title")
        entries = sources.get(t.get("source"), [])
        if "source" in t and not entries:
            errs.append(f"{where}: source {t['source']!r} names no entry under sources: copy the name exactly")
        if t["purpose"] != "read":
            continue
        copied = [s for s in entries if s["use"] == "copied"]
        if not copied:
            errs.append(f"{where} has purpose read, so it needs source: the name of a sources entry with "
                        "use: copied (or set purpose: evidence)")
        for s in copied or [{"url": ""}]:
            for set_id in held_out_matches([title, *(names or [])], s["url"]):
                errs.append(f"{where} is the held-out set {set_id} of quality/corpora.json, and a published text "
                            "can no longer be used as unseen text: take it out of the project through Motif and "
                            "use a text that no held-out set holds")
    for guid, names in present.items():
        if guid not in listed:
            errs.append(f"{gdir.name}: text {names[0] if names else ''!r} ({guid}) is in the project and not listed: "
                        "add it under texts in SOURCES.yaml (guid, title, purpose: read or evidence), "
                        "or remove it from the project through Motif")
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
    unpublished_unknown = data.get("published", True) is False and data["outgoing_licence"] == "unknown"
    if unpublished_unknown:
        required = None
    else:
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
        projects = read_projects(gdir)
        errs += check_parser(gdir, projects)
        errs += [f"{gdir.name}: {p.relative_to(gdir)} is not checked: keep only project/*.fwdata, "
                 "and remove other copies and backups" for p in unread_projects(gdir)]
        errs += check_texts(gdir, data, projects)
        lic = gdir / "LICENSE"
        text = lic.read_text(encoding="utf-8") if lic.is_file() else ""
        if unpublished_unknown:
            if not text.strip():
                errs.append(f"{gdir.name}: LICENSE missing or empty")
            elif any(all(m in text for m in markers) for markers in FULL_TEXT.values()):
                errs.append(f"{gdir.name}: LICENSE must not contain a full public licence text "
                            "when outgoing_licence is unknown")
            elif "unknown" not in text.lower():
                errs.append(f"{gdir.name}: LICENSE must state that the outgoing licence is unknown")
        elif len(text) < MIN_LICENCE_CHARS or not all(m in text for m in FULL_TEXT[required]):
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
