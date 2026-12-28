#!/usr/bin/env python3
"""Make the committed word lists in quality/wordlists/ from the pinned sources in quality/corpora.json.

Run once when a source is added or its pin changes; publishing never runs this.
Only words and their counts are written, never running text.

    python tools/wordlists.py --cache DIR [id ...]
"""
import argparse
import collections
import gzip
import hashlib
import io
import json
import re
import tarfile
import unicodedata
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QUALITY = ROOT / "quality"
NT_BOOKS = frozenset(
    "MAT MRK MAR LUK JHN JOH ACT ROM 1CO 2CO GAL EPH PHP PHI COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS JAM "
    "1PE 2PE 1JN 1JO 2JN 2JO 3JN 3JO JUD REV".split()
)

# Recorded in every word list's header line. Change the number when the rule below changes.
TOKENISER = "letters-and-marks-1"


def tokens(text):
    """NFC text split into words: runs of letters, marks and zero width (non-)joiners.

    An apostrophe or hyphen stays inside a word when a letter follows it. Digits and everything
    else separate words. The case written in the source is kept.
    """
    text = unicodedata.normalize("NFC", text)
    word = ""
    for i, ch in enumerate(text):
        if unicodedata.category(ch)[0] in "LM" or ch in "\u200c\u200d":
            word += ch
        elif ch in "'\u2019-" and word and i + 1 < len(text) and unicodedata.category(text[i + 1])[0] == "L":
            word += ch
        elif word:
            yield word
            word = ""
    if word:
        yield word


def fetch(url, cache, sha256=None):
    path = cache / hashlib.sha256(url.encode()).hexdigest()[:16]
    if not path.is_file():
        request = urllib.request.Request(url, headers={"User-Agent": "wordlists"})
        with urllib.request.urlopen(request, timeout=300) as response:
            path.write_bytes(response.read())
    data = path.read_bytes()
    found = hashlib.sha256(data).hexdigest()
    if sha256 and found != sha256:
        raise SystemExit(f"{url}: sha256 is {found}, expected {sha256}")
    return data


def lines_of(corpus, cache):
    data = fetch(corpus["url"], cache, corpus["sha256"])
    kind = corpus["format"]
    if kind == "lines":
        yield from data.decode("utf-8-sig").splitlines()
    elif kind == "biblenlp":
        refs = fetch(corpus["vrefUrl"], cache).decode().splitlines()
        verses = data.decode("utf-8-sig").split("\n")
        for ref, verse in zip(refs, verses):
            if ref.split(" ")[0] in NT_BOOKS and verse.strip() != "<range>":
                yield verse
    elif kind == "ebible-vpl":
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            name = next(n for n in archive.namelist() if n.endswith("_vpl.txt"))
            for line in archive.read(name).decode("utf-8-sig").splitlines():
                match = re.match(r"(\w{3}) \d+:\d+\s(.*)", line)
                if match and match[1] in NT_BOOKS:
                    yield match[2]
    elif kind == "flores":
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            for part in ("dev", "devtest"):
                member = archive.extractfile(f"./flores200_dataset/{part}/{corpus['member']}.{part}")
                yield from member.read().decode("utf-8-sig").splitlines()
    else:
        raise SystemExit(f"{corpus['id']}: unknown format {kind}")


def list_path(corpus):
    return QUALITY / "wordlists" / f"{corpus['id']}.tsv.gz"


def write_list(corpus, counts):
    header = f"# {corpus['id']}\ttokeniser={TOKENISER}\tlicence={corpus['licence']}\n"
    body = "".join(f"{w}\t{n}\n" for w, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])))
    path = list_path(corpus)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as out:
        out.write((header + body).encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cache", type=Path, required=True, help="folder for downloads, outside the repository")
    parser.add_argument("ids", nargs="*", help="corpus ids (default: all)")
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    corpora = json.loads((QUALITY / "corpora.json").read_text(encoding="utf-8"))["corpora"]
    for corpus in corpora:
        if args.ids and corpus["id"] not in args.ids:
            continue
        counts = collections.Counter(w for line in lines_of(corpus, args.cache) for w in tokens(line))
        write_list(corpus, counts)
        print(f"{corpus['id']}: {len(counts)} distinct words, {sum(counts.values())} running words")


if __name__ == "__main__":
    main()
