"""Generate a grammar README from its SOURCES.yaml."""
from licence import DISPLAY

NOTICE = (
    "Material copied from the sources listed in SOURCES keeps its original licence, "
    "and those terms govern that material. The rest of this grammar is under {licence}. "
    "It was AI-generated with Motif from these sources. If you find a provenance or "
    "licensing mistake, open an issue and we will correct it."
)

UNKNOWN_NOTICE = (
    "This grammar is not currently published on the website. Its outgoing licence is currently "
    "unknown pending verification of the original import. Material copied from the sources listed "
    "in SOURCES keeps its original licence, and those terms govern that material. It was "
    "AI-generated with Motif from these sources. If you find a provenance or licensing mistake, "
    "open an issue and we will correct it."
)


def _c(text):
    return str(text).replace("|", "\\|").replace("\n", " ")


def _table(sources):
    lines = ["| Name | Licence | What was copied |", "| --- | --- | --- |"]
    for s in sources:
        lines.append(f"| [{_c(s['name'])}]({s['url']}) | {_c(s['licence'])} | {_c(s['copied'])} |")
    return lines


def render(data):
    lang = data["language"]
    out = data["outgoing_licence"]
    copied = [s for s in data["sources"] if s["use"] == "copied"]
    consulted = [s for s in data["sources"] if s["use"] == "consulted"]
    if out == "unknown":
        lic_line = "Licence of the rest of this grammar: unknown (not currently published; pending verification of the original import)."
        notice = UNKNOWN_NOTICE
    else:
        lic_line = f"Licence of the rest of this grammar: {DISPLAY[out]} (`{out}`)."
        notice = NOTICE.format(licence=DISPLAY[out])
    L = [
        "<!-- Generated from SOURCES.yaml by tools/readme_gen.py. Do not edit by hand. -->",
        f"# {lang['name']} ({lang['code']}) sample grammar",
        "",
        lic_line,
        "",
        notice,
        "",
        "## Sources copied",
        "",
    ]
    L += _table(copied) if copied else ["None."]
    L += ["", "## Sources consulted (cited, not copied)", ""]
    if consulted:
        L += ["| Name | Licence |", "| --- | --- |"]
        L += [f"| [{_c(s['name'])}]({s['url']}) | {_c(s['licence'])} |" for s in consulted]
    else:
        L.append("None.")
    return "\n".join(L) + "\n"
