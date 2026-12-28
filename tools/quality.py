#!/usr/bin/env python3
"""Measure one grammar's coverage of the committed word lists and write it as JSON.

    python tools/quality.py measure ceb --pangloss PATH --pangloss-version v1.2.3 --out ceb.json
    python tools/quality.py key ceb --pangloss-version v1.2.3
    python tools/quality.py cacheable ceb --out ceb.json

Coverage is the share of words the grammar gives at least one analysis. It is not accuracy.
Words are asked through `pangloss serve`'s `check` operation under the site's case policy,
with the root guesser off. A held-out text is asked twice: with the grammar as it is, then with
its list of added stems loaded (quality/added-stems/). Only counts are written or printed for it,
never its words. `key` prints the cache key of those inputs. `cacheable` fails when a
result holds words whose search did not finish, which another run might decide.
"""
import argparse
import datetime
import gzip
import hashlib
import json
import os
import random
import subprocess
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = 1
CASE_POLICY = "written-then-lower"  # the policy of site/assets/pangloss-worker.js
WORD_TIMEOUT_MS = 10000
NON_WORDS = 1000
SEED = 20261228
GROUPS = ("nt", "other")
HELD_OUT = "heldout"  # measured apart: with and without added stems
BATCH = 500


def file_sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def corpora_of(lang, root=ROOT):
    all_corpora = json.loads((root / "quality" / "corpora.json").read_text(encoding="utf-8"))["corpora"]
    return [c for c in all_corpora if c["lang"] == lang]


def list_path(corpus, root=ROOT):
    return root / "quality" / "wordlists" / f"{corpus['id']}.tsv.gz"


def stems_path(corpus, root=ROOT):
    """The added stems of a held-out text: a PanGloss LexiconDocument."""
    return root / "quality" / "added-stems" / f"{corpus['id']}.roots.json"


def judged_path(corpus, root=ROOT):
    """The words of a held-out text judged not valid. Optional."""
    return root / "quality" / "added-stems" / f"{corpus['id']}.judged.json"


def inputs_of(lang, version, root=ROOT):
    """Everything a result depends on. site/lib/quality.mjs computes the same hashes."""
    project = root / "grammars" / lang / "project"
    files = sorted((p.relative_to(project).as_posix(), p) for p in project.rglob("*") if p.is_file())
    grammar = "".join(f"{name}\t{file_sha256(p)}\n" for name, p in files)
    lists = "".join(
        f"{c['id']}\t{c['group']}\t{file_sha256(list_path(c, root))}\n"
        for c in sorted(corpora_of(lang, root), key=lambda c: c["id"])
    )
    added = "".join(
        "\t".join([c["id"], *(file_sha256(p) if p.is_file() else "-"
                              for p in (stems_path(c, root), judged_path(c, root)))]) + "\n"
        for c in sorted(corpora_of(lang, root), key=lambda c: c["id"]) if c["group"] == HELD_OUT
    )
    return {
        "grammarSha256": hashlib.sha256(grammar.encode()).hexdigest(),
        "pangloss": version.removeprefix("v"),
        "wordlistsSha256": hashlib.sha256(lists.encode()).hexdigest(),
        "addedStemsSha256": hashlib.sha256(added.encode()).hexdigest(),
        "scriptSha256": file_sha256(root / "tools" / "quality.py"),
    }


def cache_key(lang, inputs):
    return hashlib.sha256(json.dumps([lang, inputs], sort_keys=True).encode()).hexdigest()


def read_list(path):
    words = {}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            if not line.startswith("#"):
                word, count = line.rstrip("\n").split("\t")
                words[word] = int(count)
    return words


def clusters(word):
    """A letter with the marks that follow it, so that an edit keeps a syllable whole."""
    out = []
    for ch in word:
        if out and (unicodedata.category(ch)[0] == "M" or ch in "\u200c\u200d"):
            out[-1] += ch
        else:
            out.append(ch)
    return out


def lowered(word):
    return {word.lower(), word.replace("I", "\u0131").replace("\u0130", "i").lower()}


def non_words(words, count=NON_WORDS, seed=SEED):
    """Strings one random edit (delete, insert, replace, swap neighbours) away from a listed word.

    The same words and seed always give the same strings. None of them is in `words`, in any case,
    but some may still be real words that the lists happen not to hold.
    """
    words = sorted(words)
    known = {form for w in words for form in lowered(w)}
    pool = [clusters(w) for w in words if w == w.lower() and all(unicodedata.category(c)[0] in "LM" for c in w)]
    pool = [c for c in pool if 4 <= len(c) <= 15]
    frequency = {}
    for word in pool:
        for c in word:
            frequency[c] = frequency.get(c, 0) + 1
    letters = sorted(frequency)
    weights = [frequency[c] for c in letters]
    rng = random.Random(seed)
    made = []
    seen = set()
    for _ in range(count * 100):
        if len(made) == count or not pool:
            break
        chars = list(rng.choice(pool))
        edit = rng.choice(("delete", "insert", "replace", "swap"))
        at = rng.randrange(len(chars) - (1 if edit == "swap" else 0))
        if edit == "delete":
            del chars[at]
        elif edit == "insert":
            chars.insert(at, rng.choices(letters, weights)[0])
        elif edit == "replace":
            chars[at] = rng.choices(letters, weights)[0]
        else:
            chars[at], chars[at + 1] = chars[at + 1], chars[at]
        candidate = "".join(chars)
        if candidate not in seen and not (lowered(candidate) & known):
            seen.add(candidate)
            made.append(candidate)
    return made


def serve(pangloss, fwdata, requests, private=False):
    """One `serve` process: its replies by request id. `private` keeps words out of failure messages."""
    run = subprocess.run(
        [str(pangloss), "serve", "--project", str(fwdata), "--guess=false",
         "--word-timeout-ms", str(WORD_TIMEOUT_MS)],
        input="".join(json.dumps(r, ensure_ascii=False) + "\n" for r in requests),
        capture_output=True, encoding="utf-8", timeout=900,
    )
    if run.returncode != 0:
        detail = "" if private else f": {run.stderr[-2000:]}"
        raise SystemExit(f"pangloss serve failed ({run.returncode}){detail}")
    replies = {}
    for line in run.stdout.splitlines():
        reply = json.loads(line)
        if reply.get("type") in ("result", "error") and "id" in reply:
            replies[reply["id"]] = reply
        if reply.get("type") not in ("result", "ready"):
            what = f"{reply.get('id')}: {reply.get('code')}" if private else line[:500]
            raise SystemExit(f"pangloss serve answered: {what}")
    return replies


def lexicon_request(document):
    return {"id": "lexicon", "op": "lexicon", "document": document}


def ask(pangloss, fwdata, words, document=None, private=False):
    """The `check` result of every word, in order, with the added stems of `document` if given."""
    requests = [] if document is None else [lexicon_request(document)]
    requests += [{"id": str(i), "op": "check", "casePolicy": CASE_POLICY,
                  "checks": [{"word": w} for w in words[i:i + BATCH]]} for i in range(0, len(words), BATCH)]
    replies = serve(pangloss, fwdata, requests, private)
    results = [r for i in range(0, len(words), BATCH) for r in replies.get(str(i), {}).get("results", [])]
    if len(results) != len(words):
        raise SystemExit(f"pangloss serve answered {len(results)} of {len(words)} words")
    return results


def outcome(result, held_out=False):
    """accepted, rejected, or the reason the search gave no answer.

    For a held-out text, a word the engine passes over (ignored, or in the wrong or another script)
    counts as skipped: it stays in the total and is not covered.
    """
    status = result["status"]
    if status == "accepted":
        return "accepted"
    if held_out and status in ("ignored", "wrong-script", "other-script"):
        return "skipped"
    if status in ("unknown-language", "skipped"):
        raise SystemExit(f"pangloss check did not judge a word: {result}")
    limits = result.get("limits", [])
    if status == "incomplete":
        if "timed_out" in limits:
            return "timedOut"
        if "capped" in limits or "capture_capped" in limits:
            return "capped"
        return "skipped"  # the grammar's characters cannot spell the word
    return "rejected"


def check_words(pangloss, fwdata, words, jobs, document=None, held_out=False):
    """The outcome of every word. `held_out` also keeps the words out of failure messages."""
    shares = [words[i::jobs] for i in range(jobs)]
    with ThreadPoolExecutor(jobs) as pool:
        answers = list(pool.map(
            lambda share: ask(pangloss, fwdata, share, document, held_out) if share else [], shares))
    return {w: outcome(r, held_out) for share, results in zip(shares, answers) for w, r in zip(share, results)}


def tally(counts, outcomes):
    hit = [w for w in counts if outcomes[w] == "accepted"]
    row = {
        "types": {"covered": len(hit), "total": len(counts)},
        "tokens": {"covered": sum(counts[w] for w in hit), "total": sum(counts.values())},
    }
    for name in ("capped", "timedOut", "skipped"):
        row[name] = sum(1 for w in counts if outcomes[w] == name)
    return row


def cacheable(result):
    """Whether every word was decided: a search that hit a limit or timed out may end elsewhere next time."""
    rows = result["sources"] + [held[k] for held in result.get("heldOut", []) for k in ("before", "after")]
    return all(row["capped"] == 0 and row["timedOut"] == 0 for row in rows)


def load_added(pangloss, fwdata, path):
    """The LexiconDocument of a held-out text, and how many words and entries it adds.

    Fails unless PanGloss takes every entry. Entries with the same gloss and part of speech are the
    forms of one word; an entry without a gloss is a word of its own.
    """
    if not path.is_file():
        raise SystemExit(f"{path.name} is missing: a held-out text needs its list of added stems")
    document = json.loads(path.read_text(encoding="utf-8"))
    try:
        replies = serve(pangloss, fwdata, [{"id": "inventory", "op": "inventory"}, lexicon_request(document)])
    except SystemExit as refused:
        raise SystemExit(f"{path.name}: PanGloss refused the document: {refused}") from None
    classes = {row["id"]: row for row in replies["inventory"].get("stemClasses", [])}
    reply = replies["lexicon"]
    if reply["inactiveEntries"]:
        why = "; ".join(f"{e['id']} ({', '.join(e['diagnostics'])})" for e in reply.get("inactive", []))
        raise SystemExit(f"{path.name}: PanGloss cannot use {len(reply['inactiveEntries'])} entries: {why}")

    def ids(signature):
        return ((signature.get("pos") or {}).get("id"), sorted(m["id"] for m in signature.get("mpr", [])))

    signatures = {s["id"]: s for s in document["signatures"]}
    used = {i for e in document["entries"] for i in e["signatures"]}
    wrong = sorted(i for i in used if i not in classes or ids(classes[i]) != ids(signatures[i]))
    if wrong:
        raise SystemExit(f"{path.name}: the part of speech or class written for {', '.join(wrong)} "
                         "is not what the grammar has under that id")
    # An entry the grammar has taken over under the same id is no longer an added stem.
    promoted = set(reply["supersededEntries"])
    if promoted:
        print(f"{path.name}: not counted, now in the grammar: {', '.join(sorted(promoted))}")
    added = [e for e in document["entries"] if e["id"] not in promoted]
    words = {
        (e["gloss"].strip(), tuple(sorted({ids(signatures[i])[0] or "" for i in e["signatures"]})))
        if e["gloss"].strip() else e["id"]
        for e in added
    }
    return document, len(words), len(added)


def load_judged(corpus, counts, root=ROOT):
    """(who judged, the words of `counts` judged not valid)."""
    path = judged_path(corpus, root)
    if not path.is_file():
        return None, set()
    judged = json.loads(path.read_text(encoding="utf-8"))
    who, entries = judged.get("judgedBy"), judged.get("notValid", [])
    if not isinstance(who, str) or not who.strip():
        raise SystemExit(f"{path.name}: judgedBy must say \"AI\" or name a person")
    words = set()
    for number, entry in enumerate(entries, 1):
        word = entry.get("word")
        if word not in counts or word in words or not str(entry.get("reason") or "").strip():
            raise SystemExit(f"{path.name}: notValid item {number} needs a reason and a word that is "
                             "in the text's list and not named twice")
        words.add(word)
    return who.strip(), words


def measure_held_out(pangloss, fwdata, corpus, jobs, root=ROOT):
    counts = read_list(list_path(corpus, root))
    who, not_valid = load_judged(corpus, counts, root)
    valid = {w: n for w, n in counts.items() if w not in not_valid}
    document, stems, entries = load_added(pangloss, fwdata, stems_path(corpus, root))
    words = sorted(valid)
    return {
        "id": corpus["id"],
        "before": tally(valid, check_words(pangloss, fwdata, words, jobs, held_out=True)),
        "after": tally(valid, check_words(pangloss, fwdata, words, jobs, document, held_out=True)),
        "stemsAdded": stems,
        "entries": entries,
        "excluded": {"types": len(not_valid), "tokens": sum(counts[w] for w in not_valid)},
        "judgedBy": who if not_valid else None,
    }


def measure(lang, pangloss, version, root=ROOT, jobs=None):
    said = subprocess.run([str(pangloss), "--version"], capture_output=True, text=True, check=True).stdout.split()
    if said[:2] != ["pangloss", version.removeprefix("v")]:
        raise SystemExit(f"{pangloss} is {' '.join(said[:2])}, not {version}")
    corpora = corpora_of(lang, root)
    if not corpora:
        raise SystemExit(f"quality/corpora.json lists no text for {lang}")
    inputs = inputs_of(lang, version, root)
    held = [c for c in corpora if c["group"] == HELD_OUT]
    corpora = [c for c in corpora if c["group"] != HELD_OUT]  # nothing else sees a held-out text
    lists = {c["id"]: read_list(list_path(c, root)) for c in corpora}
    listed = {w for counts in lists.values() for w in counts}
    made = non_words(listed)
    fwdata = sorted((root / "grammars" / lang / "project").glob("*.fwdata"))[0]
    jobs = jobs or min(4, os.cpu_count() or 1)
    outcomes = check_words(pangloss, fwdata, sorted(listed) + made, jobs)

    groups = {}
    for group in GROUPS:
        total = {}
        for c in corpora:
            if c["group"] == group:
                for word, n in lists[c["id"]].items():
                    total[word] = total.get(word, 0) + n
        if total:
            groups[group] = tally(total, outcomes)
    held_out = [measure_held_out(pangloss, fwdata, c, jobs, root) for c in held]
    return {
        "schema": SCHEMA,
        "language": lang,
        "date": datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
        "inputs": inputs,
        "casePolicy": CASE_POLICY,
        "wordTimeoutMs": WORD_TIMEOUT_MS,
        "sources": [{"id": c["id"], "group": c["group"], **tally(lists[c["id"]], outcomes)} for c in corpora],
        "groups": groups,
        **({"heldOut": held_out} if held_out else {}),
        "nonWords": {
            "accepted": sum(1 for w in made if outcomes[w] == "accepted"),
            "total": len(made),
            "seed": SEED,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("measure", "key", "cacheable"))
    parser.add_argument("lang")
    parser.add_argument("--pangloss-version", help="(measure, key)")
    parser.add_argument("--pangloss", type=Path, help="the pangloss binary (measure)")
    parser.add_argument("--out", type=Path, help="the result JSON (measure writes it, cacheable reads it)")
    args = parser.parse_args()
    if args.command == "cacheable":
        if not args.out:
            parser.error("cacheable needs --out")
        if not cacheable(json.loads(args.out.read_text(encoding="utf-8"))):
            raise SystemExit("some words were not decided: the result is not kept")
        return
    if not args.pangloss_version:
        parser.error(f"{args.command} needs --pangloss-version")
    if args.command == "key":
        print(cache_key(args.lang, inputs_of(args.lang, args.pangloss_version)))
        return
    if not args.pangloss or not args.out:
        parser.error("measure needs --pangloss and --out")
    result = measure(args.lang, args.pangloss.resolve(), args.pangloss_version)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    for row in result["sources"]:
        print(f"{row['id']}: {row['types']['covered']}/{row['types']['total']} distinct, "
              f"{row['tokens']['covered']}/{row['tokens']['total']} running")
    for row in result.get("heldOut", []):
        before, after = row["before"]["tokens"], row["after"]["tokens"]
        print(f"{row['id']}: {before['covered']}/{before['total']} running as is, "
              f"{after['covered']}/{after['total']} with {row['stemsAdded']} added stems; "
              f"{row['before']['skipped']} distinct words skipped as is, {row['after']['skipped']} with them")
    print(f"non-words accepted: {result['nonWords']['accepted']}/{result['nonWords']['total']}")


if __name__ == "__main__":
    main()
