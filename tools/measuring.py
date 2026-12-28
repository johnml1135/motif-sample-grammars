"""The files of a measuring text: where they are, what they may hold, and how its words are split.

Everything that knows the layout of these files is here, so that a new layout changes only this
module (and the list of files in site/lib/quality.mjs that are hashed). The files hold judgements
only; every figure is computed. Messages name counts and item numbers, never a word.
"""
import gzip
import json
import re
import unicodedata

GROUP = "heldout"  # the group in quality/corpora.json: measured apart, with and without added stems
TOKENISER = "whitespace-dash-slash-1"  # recorded in the header of a measuring text's word list
BREAKS = re.compile(r"[\s\u2013\u2014\u2026]+|\.{2,}")
ENTRY_ID = re.compile(r"pgl_[A-Za-z0-9_-]{21}[AQgw]")
CORPUS_FIELDS = ("title", "attribution", "licence", "licenceUrl", "sourceMatch")


class Refused(Exception):
    """Why a measuring text cannot be measured as its files are written."""


def stems_path(corpus, root):
    """The added stems: a PanGloss LexiconDocument."""
    return root / "quality" / "added-stems" / f"{corpus['id']}.roots.json"


def judged_path(corpus, root):
    """Our judgements on the text. Optional."""
    return root / "quality" / "added-stems" / f"{corpus['id']}.judged.json"


def files_of(corpus, root):
    return [stems_path(corpus, root), judged_path(corpus, root)]


def list_path(corpus, root):
    return root / "quality" / "wordlists" / f"{corpus['id']}.tsv.gz"


def _has(text, *categories):
    return any(unicodedata.category(c)[0] in categories for c in text)


def _strip_punctuation(token):
    start, end = 0, len(token)
    while start < end and unicodedata.category(token[start])[0] == "P":
        start += 1
    while end > start and unicodedata.category(token[end - 1])[0] == "P":
        end -= 1
    return token[start:end]


def tokens(text):
    """Each token of a measuring text as (token, is a word).

    Split at white space, en and em dashes, ellipses and a slash between words; punctuation at the
    outer edges is removed. A hyphen, apostrophe or digit never splits. A token with a digit or
    symbol and no letter is not a word. Punctuation standing alone is nothing.
    """
    for chunk in BREAKS.split(unicodedata.normalize("NFC", text)):
        parts = chunk.split("/")
        if len(parts) > 1 and not all(_has(p, "L") for p in parts):
            parts = [chunk]
        for part in parts:
            token = _strip_punctuation(part)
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
    """The word list, added stems and judgements of a measuring text, or Refused."""
    try:
        words, tokeniser, set_aside = read_list(list_path(corpus, root))
    except (OSError, ValueError, EOFError):
        raise Refused("the word list is missing or cannot be read") from None
    if tokeniser != TOKENISER:
        raise Refused("the word list was not made with the rule for measuring texts")
    if not stems_path(corpus, root).is_file():
        raise Refused("the list of added stems is missing")
    document = _json(stems_path(corpus, root), "the list of added stems")
    ids = _check_document(document)
    judged = _json(judged_path(corpus, root), "the judged file") if judged_path(corpus, root).is_file() else {}
    lists = ("notValid", "wrongFixes", "sameWord")
    if set(judged) - {"judgedBy", *lists} or not all(isinstance(judged.get(k, []), list) for k in lists):
        raise Refused("the judged file has a field it may not have")
    if judged and not _text(judged.get("judgedBy")):
        raise Refused('judgedBy in the judged file must say "AI" or name a person')

    not_valid, wrong = set(), set()
    for number, item in enumerate(judged.get("notValid", []), 1):
        word = item.get("word") if isinstance(item, dict) else None
        if not isinstance(word, str) or word not in words or word in not_valid or not _text(item.get("reason")):
            raise Refused(f"notValid item {number} needs a reason and a word of the list, named once")
        not_valid.add(word)
    for number, item in enumerate(judged.get("wrongFixes", []), 1):
        word = item.get("word") if isinstance(item, dict) else None
        if not isinstance(word, str) or word not in words or not _text(item.get("fix")) or not _text(item.get("reason")):
            raise Refused(f"wrongFixes item {number} needs a word of the list, a fix and a reason")
        wrong.add((word, unicodedata.normalize("NFC", item["fix"])))
    same, grouped = [], set()
    for number, group in enumerate(judged.get("sameWord", []), 1):
        if not (isinstance(group, list) and len(group) > 1 and all(isinstance(i, str) and i in ids for i in group)
                and len(set(group)) == len(group) and not grouped & set(group)):
            raise Refused(f"sameWord item {number} needs two or more entry ids of the list, each in one item")
        grouped |= set(group)
        same.append(set(group))
    return {
        "words": words, "setAside": set_aside, "document": document, "notValid": not_valid,
        "judgedBy": judged["judgedBy"].strip() if judged else None, "wrongFixes": wrong, "sameWord": same,
    }


def problems(corpora, root):
    """What is wrong with the committed files of the measuring texts, without running the engine."""
    found = []
    for corpus in corpora:
        if corpus["group"] != GROUP:
            continue
        missing = [k for k in CORPUS_FIELDS if not corpus.get(k)]
        if missing:
            found.append(f"{corpus['id']}: quality/corpora.json lacks {', '.join(missing)}")
        try:
            read(corpus, root)
        except Refused as why:
            found.append(f"{corpus['id']}: {why}")
    return found
