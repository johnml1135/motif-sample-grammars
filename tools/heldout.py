"""The files of a held-out set: where they are, what they may hold, and how its words are split.

Everything that knows the layout of these files is here, so that a new layout changes only this
module (and the list of files in site/lib/quality.mjs that are hashed). The files hold judgements
only; every figure and every word's state is computed. Messages name counts and item numbers,
never a word.
"""
import gzip
import json
import re
import unicodedata

GROUP = "heldout"  # the group in quality/corpora.json: measured apart, with and without added stems
TOKENISER = "whitespace-dash-slash-2"  # recorded in the header of a held-out set's word list
DOMAINS = ("Scripture", "news", "encyclopedia", "conversation", "fiction", "official")  # one per set
AGENT = "agent"  # `judgedBy` of a judgement no person made; any other value names a person
# Each list of the judged file, and the fields of an item besides `judgedBy`.
JUDGEMENTS = {"setAside": ("word", "reason"), "addedStems": ("id",), "rightFixes": ("word", "fix"),
              "grammarGaps": ("word",)}
APOSTROPHES = "'\u2019\u02bc"
QUOTE_OPENERS = "'\u2018\u201a"
# Invisible marks removed wherever they are. The two joiners spell words, so they go only at an edge.
INVISIBLE = dict.fromkeys(map(ord, "\u00ad\u200b\u200e\u200f\u2060\ufeff\u202a\u202b\u202c\u202d\u202e"
                                   "\u2066\u2067\u2068\u2069"))
BREAKS = re.compile(r"[\s\u2013\u2014\u2026]+|\.{2,}")
ENTRY_ID = re.compile(r"pgl_[A-Za-z0-9_-]{21}[AQgw]")
CORPUS_FIELDS = ("title", "domain", "attribution", "licence", "licenceUrl", "sourceMatch")
# A set made of several texts may list each in `texts`, and may record in `crossCheck` how a second
# judge checked the first one's judgements.
TEXT_FIELDS = ("title", "author", "publisher", "url", "licence", "licenceUrl")


class Refused(Exception):
    """Why a held-out set cannot be measured as its files are written."""


def stems_path(corpus, root):
    """The added stems: a PanGloss LexiconDocument."""
    return root / "quality" / "added-stems" / f"{corpus['id']}.roots.json"


def judged_path(corpus, root):
    """Our judgements on the set."""
    return root / "quality" / "added-stems" / f"{corpus['id']}.judged.json"


def files_of(corpus, root):
    return [stems_path(corpus, root), judged_path(corpus, root)]


def local_dir(root):
    """Where words are written for a reader, on their own machine. Git ignores it."""
    return root / "quality" / "local"


def list_path(corpus, root):
    return root / "quality" / "wordlists" / f"{corpus['id']}.tsv.gz"


def _has(text, *categories):
    return any(unicodedata.category(c)[0] in categories for c in text)


def _is_edge(char):
    return unicodedata.category(char)[0] in "PS" or unicodedata.category(char) == "Cf"


def tokens(text):
    """Each token of one line of a held-out set as (token, is a word).

    Split at white space, en and em dashes, ellipses and a slash between words; punctuation,
    symbols and invisible marks are removed from the outer edges, and zero-width spaces, soft
    hyphens and direction marks from anywhere. A hyphen, apostrophe or digit never splits. An
    apostrophe straight after the last letter belongs to the word, unless the line has an open
    single quote, which it then closes. A token with a digit or symbol and no letter is not a word.
    Punctuation standing alone is nothing.
    """
    quoted = False
    for chunk in BREAKS.split(unicodedata.normalize("NFC", text).translate(INVISIBLE)):
        parts = chunk.split("/")
        if len(parts) > 1 and not all(_has(p, "L") for p in parts):
            parts = [chunk]
        for part in parts:
            start, end = 0, len(part)
            while start < end and _is_edge(part[start]):
                quoted = quoted or part[start] in QUOTE_OPENERS
                start += 1
            while end > start and _is_edge(part[end - 1]):
                if part[end - 1] in APOSTROPHES:
                    if not quoted and end - 1 > start and _has(part[end - 2], "L", "M"):
                        break
                    quoted = False
                end -= 1
            token = part[start:end]
            if _has(token, "L"):
                yield token, True
            elif _has(part, "N", "S"):
                yield token, False


def read_list(path):
    """(words and counts, tokeniser, number of tokens set aside as numerals or symbols)."""
    words, header = {}, {}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            if line.startswith("#"):
                header.update(p.split("=", 1) for p in line.rstrip("\n").split("\t") if "=" in p)
            else:
                word, count = line.rstrip("\n").split("\t")
                words[word] = int(count)
    return words, header.get("tokeniser"), int(header.get("setAside", 0))


def _json(path, what):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Refused(f"{what} cannot be read as JSON") from None
    if not isinstance(data, dict):
        raise Refused(f"{what} is not a JSON object")
    return data


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _check_document(document):
    """The parts of the LexiconDocument schema that can be checked without the engine."""
    top = {"schemaVersion", "grammarName", "sourceGrammarFingerprint", "glossLanguage", "signatures", "entries"}
    fields = {"id", "stem", "gloss", "signatures", "dateCreated", "dateModified", "authority", "state"}
    if document.get("schemaVersion") != 2 or set(document) - top or top - {"glossLanguage"} - set(document):
        raise Refused("the list of added stems is not a LexiconDocument of schema 2")
    signatures, entries = document["signatures"], document["entries"]
    if not isinstance(signatures, list) or not all(isinstance(s, dict) and _text(s.get("id")) for s in signatures):
        raise Refused("the list of added stems has a class without an id")
    mapped = {s["id"] for s in signatures}
    if not isinstance(entries, list):
        raise Refused("the list of added stems has no entries list")
    seen = set()
    for number, e in enumerate(entries, 1):
        good = (
            isinstance(e, dict) and set(e) == fields
            and isinstance(e["id"], str) and ENTRY_ID.fullmatch(e["id"]) and e["id"] not in seen
            and _text(e["stem"]) and len(e["stem"].split()) == 1 and isinstance(e["gloss"], str)
            and (not e["gloss"] or _text(document.get("glossLanguage")))
            and isinstance(e["signatures"], list) and e["signatures"]
            and all(isinstance(i, str) and i in mapped for i in e["signatures"])
        )
        if not good:
            raise Refused(f"entry {number} of the list of added stems is not well formed")
        seen.add(e["id"])
    return seen


def read(corpus, root):
    """The word list, added stems and judgements of a held-out set, or Refused."""
    if corpus.get("domain") not in DOMAINS:
        raise Refused(f"quality/corpora.json must give the set one domain of: {', '.join(DOMAINS)}")
    try:
        words, tokeniser, numerals = read_list(list_path(corpus, root))
    except (OSError, ValueError, EOFError):
        raise Refused("the word list is missing or cannot be read") from None
    if tokeniser != TOKENISER:
        raise Refused("the word list was not made with the rule for held-out sets")
    if not stems_path(corpus, root).is_file():
        raise Refused("the list of added stems is missing")
    document = _json(stems_path(corpus, root), "the list of added stems")
    ids = _check_document(document)
    judged = _json(judged_path(corpus, root), "the judged file") if judged_path(corpus, root).is_file() else {}
    lists = (*JUDGEMENTS, "sameWord")
    if set(judged) - set(lists) or not all(isinstance(judged.get(k, []), list) for k in lists):
        raise Refused("the judged file has a field it may not have")

    judges = {"agent": 0, "person": 0}
    said = {}
    for name, fields in JUDGEMENTS.items():
        said[name] = []
        for number, item in enumerate(judged.get(name, []), 1):
            if not (isinstance(item, dict) and set(item) == {*fields, "judgedBy"} and all(map(_text, item.values()))):
                raise Refused(f"{name} item {number} needs {', '.join(fields)} and judgedBy")
            who = item["judgedBy"].strip()
            if who != AGENT and who.casefold() in (AGENT, "ai"):
                raise Refused(f'{name} item {number}: judgedBy is "{AGENT}" or a person\'s name')
            judges["agent" if who == AGENT else "person"] += 1
            said[name].append(tuple(unicodedata.normalize("NFC", item[k]) for k in fields))

    set_aside = [word for word, _ in said["setAside"]]
    if len(set(set_aside)) != len(set_aside) or not set(set_aside) <= set(words):
        raise Refused("a setAside item names a word that is not in the list, or one named already")
    stems = [i for (i,) in said["addedStems"]]
    if len(set(stems)) != len(stems) or set(stems) != ids:
        raise Refused("addedStems must say once who judged each entry of the list of added stems, and no other")
    same, grouped = [], set()
    for number, group in enumerate(judged.get("sameWord", []), 1):
        if not (isinstance(group, list) and len(group) > 1 and all(isinstance(i, str) and i in ids for i in group)
                and len(set(group)) == len(group) and not grouped & set(group)):
            raise Refused(f"sameWord item {number} needs two or more entry ids of the list, each in one item")
        grouped |= set(group)
        same.append(set(group))
    return {
        "words": words, "numerals": numerals, "document": document, "judges": judges, "setAside": set(set_aside),
        "rightFixes": set(said["rightFixes"]), "grammarGaps": {word for (word,) in said["grammarGaps"]},
        "sameWord": same,
    }


def listed_sources(corpus, root):
    """The `use` of each entry of the grammar's SOURCES.yaml that is this text."""
    import yaml  # only the check needs it; the measurement runs without third-party packages

    path = root / "grammars" / corpus["lang"] / "SOURCES.yaml"
    if not path.is_file():
        return []
    uses = []
    for entry in (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).get("sources") or []:
        text = f"{entry.get('url') or ''} {entry.get('name') or ''}".lower()
        if any(match.lower() in text for match in corpus.get("sourceMatch") or []):
            uses.append(entry.get("use"))
    return uses


CHECK_FIELDS = {"by": str, "sample": int, "agreed": int, "blind": bool, "corrected": int, "listsRead": list}


def is_text(value):
    return isinstance(value, str) and value.strip() != ""


def is_cross_check(check):
    """`by` is "agent" or a person's name; `blind` says the checker did not see the first answers."""
    return (isinstance(check, dict) and all(type(check.get(k)) is t for k, t in CHECK_FIELDS.items())
            and is_text(check["by"]) and 0 <= check["agreed"] <= check["sample"] and check["corrected"] >= 0
            and all(map(is_text, check["listsRead"])))


def problems(corpora, root):
    """What is wrong with the committed files of the held-out sets, without running the engine."""
    found = []
    for corpus in corpora:
        if corpus["group"] != GROUP:
            continue
        missing = [k for k in CORPUS_FIELDS if not corpus.get(k)]
        if missing:
            found.append(f"{corpus['id']}: quality/corpora.json lacks {', '.join(missing)}")
        if not all(isinstance(t, dict) and all(is_text(t.get(k)) for k in TEXT_FIELDS) for t in corpus.get("texts", [])):
            found.append(f"{corpus['id']}: every item of `texts` needs {', '.join(TEXT_FIELDS)}")
        if "crossCheck" in corpus and not is_cross_check(corpus["crossCheck"]):
            found.append(f"{corpus['id']}: `crossCheck` needs {', '.join(CHECK_FIELDS)}")
        used = sorted({u for u in listed_sources(corpus, root) if u in ("copied", "consulted")})
        if used:
            found.append(f"{corpus['id']}: registered as held out, but grammars/{corpus['lang']}/SOURCES.yaml "
                         f"lists the same text as {' and '.join(used)}")
        try:
            read(corpus, root)
        except Refused as why:
            found.append(f"{corpus['id']}: {why}")
    return found
