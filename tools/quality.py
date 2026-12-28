#!/usr/bin/env python3
"""Measure one grammar's coverage of the committed word lists and write it as JSON.

    python tools/quality.py measure ceb --pangloss PATH --pangloss-version v1.2.3 --out ceb.json
    python tools/quality.py held-out ceb --pangloss PATH --pangloss-version v1.2.3 --out ceb-held.json
    python tools/quality.py held-langs
    python tools/quality.py pins
    python tools/quality.py key ceb --pangloss-version v1.2.3
    python tools/quality.py cacheable ceb --out ceb.json

Coverage is the share of words the grammar gives at least one analysis. It is not accuracy.
Words are asked through `pangloss serve`'s `check` operation under the site's case policy,
with the root guesser off. `measure` leaves held-out sets to `held-out`; `held-langs` lists the grammars that
have one. A held-out set (tools/heldout.py) is asked twice, with the grammar
as it is and with its added stems loaded; there a word with a single spelling fix counts as parsed (a change
of accents only once a reader has confirmed it). Only counts are written or printed for it, never
its words; `to-judge` writes the words to judge to a git-ignored file, and never in CI. `key` prints the cache key of those inputs. `cacheable` fails when a
result holds main figures with undecided words, which another run might decide. Held-out figures
are always kept; an engine failure is tried once more in the same run.
"""
import argparse
import datetime
import gzip
import hashlib
import json
import os
import random
import re
import subprocess
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import heldout as M  # noqa: E402
import wordstates as G  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = 1
CASE_POLICY = "written-then-lower"  # the policy of site/assets/pangloss-worker.js
WORD_TIMEOUT_MS = 10000
NON_WORDS = 1000
SEED = 20261228
GROUPS = ("nt", "other")
HELD_OUT = M.GROUP
BATCH = 500
FIX_KINDS = ("script", "case", "diacritic")  # a `suggest` answer that changes no letter
FIX_TIMEOUT_MS = 10000
PINS = ("PANGLOSS_VERSION", "PANGLOSS_CLI_SHA256")
# For all held-out sets of one grammar together. Their job (held-out.yml) has 60 minutes; this leaves
# 10 to set up and keep the result. With added stems loaded `suggest` has no screen and is several times slower.
HELD_SECONDS = 3000
TIME_RAN_OUT = "the time allowed for held-out sets ran out"
ENGINE_FAILED = "the engine did not complete the measurement"
LOCAL_SECONDS = 3600  # `to-judge`, on a reader's own machine


def file_sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def corpora_of(lang, root=ROOT):
    all_corpora = json.loads((root / "quality" / "corpora.json").read_text(encoding="utf-8"))["corpora"]
    return [c for c in all_corpora if c["lang"] == lang]


def list_path(corpus, root=ROOT):
    return M.list_path(corpus, root)


def inputs_of(lang, version, root=ROOT):
    """Everything a result depends on. site/lib/quality.mjs computes the same hashes."""
    project = root / "grammars" / lang / "project"
    files = sorted((p.relative_to(project).as_posix(), p) for p in project.rglob("*") if p.is_file())
    grammar = "".join(f"{name}\t{file_sha256(p)}\n" for name, p in files)
    def sha_or_dash(path):
        return file_sha256(path) if path.is_file() else "-"

    ordered = sorted(corpora_of(lang, root), key=lambda c: c["id"])
    lists = "".join(f"{c['id']}\t{c['group']}\t{sha_or_dash(list_path(c, root))}\n" for c in ordered)
    added = "".join(
        "\t".join([c["id"], *(sha_or_dash(p) for p in M.files_of(c, root))]) + "\n"
        for c in ordered if c["group"] == HELD_OUT
    )
    return {
        "grammarSha256": hashlib.sha256(grammar.encode()).hexdigest(),
        "pangloss": version.removeprefix("v"),
        "wordlistsSha256": hashlib.sha256(lists.encode()).hexdigest(),
        "addedStemsSha256": hashlib.sha256(added.encode()).hexdigest(),
        "scriptSha256": hashlib.sha256(
            "".join(file_sha256(root / "tools" / n) for n in ("quality.py", "heldout.py", "wordstates.py")).encode()).hexdigest(),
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


class ServeError(SystemExit):
    """`pangloss serve` failed or refused a request. `code` is its error code, if it gave one."""

    def __init__(self, message, request=None, code=None):
        super().__init__(message)
        self.request, self.code = request, code


def serve(pangloss, fwdata, requests, private=False, timeout=900):
    """One `serve` process: its replies by request id. `private` keeps words out of failure messages."""
    run = subprocess.run(
        [str(pangloss), "serve", "--project", str(fwdata), "--guess=false",
         "--word-timeout-ms", str(WORD_TIMEOUT_MS)],
        input="".join(json.dumps(r, ensure_ascii=False) + "\n" for r in requests),
        capture_output=True, encoding="utf-8", timeout=timeout,
    )
    if run.returncode != 0:
        detail = "" if private else f": {run.stderr[-2000:]}"
        raise ServeError(f"pangloss serve failed ({run.returncode}){detail}")
    replies = {}
    for line in run.stdout.splitlines():
        reply = json.loads(line)
        if reply.get("type") == "result":
            replies[reply["id"]] = reply
        elif reply.get("type") != "ready":
            what = f"{reply.get('id')}: {reply.get('code')}" if private else line[:500]
            raise ServeError(f"pangloss serve answered: {what}", reply.get("id"), reply.get("code"))
    return replies


def lexicon_request(document):
    return {"id": "lexicon", "op": "lexicon", "document": document}


def ask(pangloss, fwdata, words, document=None, private=False, timeout=900):
    """The `check` result of every word, in order, with the added stems of `document` if given."""
    requests = [] if document is None else [lexicon_request(document)]
    requests += [{"id": str(i), "op": "check", "casePolicy": CASE_POLICY,
                  "checks": [{"word": w} for w in words[i:i + BATCH]]} for i in range(0, len(words), BATCH)]
    replies = serve(pangloss, fwdata, requests, private, timeout)
    results = [r for i in range(0, len(words), BATCH) for r in replies.get(str(i), {}).get("results", [])]
    if len(results) != len(words):
        raise SystemExit(f"pangloss serve answered {len(results)} of {len(words)} words")
    return results


def outcome(result, held_out=False):
    """accepted, rejected, or the reason the search gave no answer.

    For a held-out set, a word the engine passes over (ignored, or in the wrong or another script)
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


def check_words(pangloss, fwdata, words, jobs, document=None, held_out=False, timeout=900):
    """The outcome of every word. `held_out` also keeps the words out of failure messages."""
    shares = [words[i::jobs] for i in range(jobs)]
    with ThreadPoolExecutor(jobs) as pool:
        answers = list(pool.map(
            lambda share: ask(pangloss, fwdata, share, document, held_out, timeout) if share else [], shares))
    return {w: outcome(r, held_out) for share, results in zip(shares, answers) for w, r in zip(share, results)}


def cacheable(result):
    """Whether the main figures may be kept: a search that hit a limit or timed out may end
    elsewhere next time. The figures of held-out sets are too costly to repeat and are always kept."""
    return all(row["capped"] == 0 and row["timedOut"] == 0 for row in result["sources"])


def pins(root=ROOT):
    """The PanGloss release pages.yml names, as `NAME=value` lines for another workflow."""
    text = (root / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
    return [f"{name}={re.search(rf'^  {name}: (\S+)$', text, re.M).group(1)}" for name in PINS]


def casings(stem):
    """The stem as written, in lower case and capitalised, also with the Turkic dotted capital."""
    stem = G.nfc(stem)
    low = stem.lower()
    return {stem, low, low[:1].upper() + low[1:]} | ({"\u0130" + low[1:]} if low.startswith("i") else set())


def has_entry(stem, rows):
    """Whether a `lexiconSearch` reply has a root entry of this form, ignoring case."""
    wanted = G.nfc(stem).casefold()
    return any(
        row.get("kind") == "root" and isinstance(form, str) and G.nfc(form).casefold() == wanted
        for row in rows for form in [row.get("form"), row.get("lexemeForm"), *row.get("allomorphs", [])])


def left(deadline):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise M.Refused(TIME_RAN_OUT)
    return seconds


def load_added(pangloss, fwdata, document, same_word, deadline):
    """The list of added stems as this grammar can load it, and what became of each entry.

    An entry whose class the grammar does not have is left out. One the grammar already has (the
    stem parses, or a root entry has its form) is not counted. PanGloss must take every other.
    Each entry counted is a word of its own unless `same_word` says which entries are one word.
    """
    entries = document["entries"]
    words = sorted({w for e in entries for w in casings(e["stem"])})
    searches = [{"id": f"s{n}", "op": "lexiconSearch", "query": e["stem"], "wholeWord": True, "limit": 500}
                for n, e in enumerate(entries)]
    first = serve(pangloss, fwdata, [{"id": "inventory", "op": "inventory"}, *searches], True, left(deadline))
    rows = first["inventory"].get("stemClasses", [])
    classes = {row["id"] for row in rows}
    # PanGloss flags proper-noun classes only where the project has catalog ids; these grammars name
    # that part of speech `prop`.
    naming = {row["id"] for row in rows if row.get("properNoun") or row.get("pos", {}).get("label") == "prop"}
    dropped = [e for e in entries if not set(e["signatures"]) <= classes]
    kept = [e for e in entries if set(e["signatures"]) <= classes]
    used = {i for e in kept for i in e["signatures"]}
    loadable = {**document, "signatures": [s for s in document["signatures"] if s["id"] in used], "entries": kept}
    parses = dict(zip(words, (r["status"] == "accepted" for r in ask(
        pangloss, fwdata, words, private=True, timeout=left(deadline))))) if words else {}
    try:
        reply = serve(pangloss, fwdata, [lexicon_request(loadable)], True, left(deadline))["lexicon"]
    except ServeError as error:
        if error.request != "lexicon":
            raise
        raise M.Refused(f"PanGloss refused the list of added stems ({error.code})") from None
    if reply["inactiveEntries"]:
        codes = {}
        for e in reply.get("inactive", []):
            for code in {d.split(":")[0] for d in e["diagnostics"]}:
                codes[code] = codes.get(code, 0) + 1
        why = ", ".join(f"{code} {n}" for code, n in sorted(codes.items()))
        raise M.Refused(f"PanGloss cannot use {len(reply['inactiveEntries'])} added stems ({why})")
    had = set(reply["supersededEntries"])
    had |= {e["id"] for n, e in enumerate(entries) if e in kept and (
        any(parses[w] for w in casings(e["stem"])) or has_entry(e["stem"], first[f"s{n}"].get("rows", [])))}
    added = {e["id"] for e in kept} - had

    def words_among(ids):
        return len(ids) - sum(len(group & ids) - 1 for group in same_word if group & ids)

    names = {e["id"] for e in kept if set(e["signatures"]) & naming} & added
    return {"document": loadable, "words": words_among(added), "names": words_among(names),
            "had": len(had), "dropped": dropped}


def fix_of(group):
    """The one spelling fix a `suggest` group offers, or "ambiguous", "incomplete", "deadline" or None."""
    suggestions = group.get("suggestions", [])
    if len(suggestions) > 1:
        return "ambiguous"
    if not group.get("complete") or any(not x.startswith("ball_") for x in group.get("limits", [])):
        return "deadline" if group.get("stopReason") == "deadline" or "timed_out" in group.get("limits", []) else "incomplete"
    if suggestions and suggestions[0]["kind"] in FIX_KINDS:
        return suggestions[0]
    return None


def suggest_fixes(pangloss, fwdata, words, jobs, document=None, deadline=None):
    """`fix_of` for each word, asked without edits. A word over the engine's 64 letters is not asked."""
    words = [w for w in words if len(G.nfc(w)) <= 64]
    timeout = left(deadline) if deadline else HELD_SECONDS

    def ask_share(share):
        requests = [] if document is None else [lexicon_request(document)]
        requests += [{"id": str(i), "op": "suggest", "word": w, "maxEdits": 0, "maxSuggestions": 10,
                      "timeoutMs": FIX_TIMEOUT_MS} for i, w in enumerate(share)]
        replies = serve(pangloss, fwdata, requests, private=True, timeout=timeout)
        return {w: fix_of(replies[str(i)]["results"][0]) for i, w in enumerate(share)}

    fixes = {}
    with ThreadPoolExecutor(jobs) as pool:
        for part in pool.map(ask_share, [words[i::jobs] for i in range(jobs) if words[i::jobs]]):
            fixes.update(part)
    return fixes


def parse_results(pangloss, fwdata, words, jobs, deadline, document=None):
    """One pass: each word's `check` outcome and, if not accepted, its `suggest` answer (tools/wordstates.py)."""
    outcomes = check_words(pangloss, fwdata, words, jobs, document, held_out=True, timeout=left(deadline))
    said = suggest_fixes(pangloss, fwdata, [w for w in words if outcomes[w] != "accepted"], jobs, document, deadline)
    return {w: (outcomes[w], (f["word"], f["kind"]) if isinstance(f := said.get(w), dict) else f) for w in words}


def measure_held_out(pangloss, fwdata, corpus, jobs, root=ROOT, deadline=None, found=None):
    """A held-out set's pair and word states, or why it has none. Its failure costs no other figure.

    `found`, for `to-judge` only, takes what a judge has to read: this holds words.
    """
    deadline = deadline or time.monotonic() + HELD_SECONDS
    try:
        held = M.read(corpus, root)
        counts = held["words"]
        valid = sorted(w for w in counts if G.nfc(w) not in held["setAside"])
        if not valid:
            raise M.Refused("the set has no valid word")
        stems = load_added(pangloss, fwdata, held["document"], held["sameWord"], deadline)
        without = parse_results(pangloss, fwdata, valid, jobs, deadline)
        with_stems = parse_results(pangloss, fwdata, valid, jobs, deadline, stems["document"])
        counted = G.count(counts, without, with_stems, held["setAside"], held["rightFixes"], held["grammarGaps"])
    except M.Refused as why:
        return not_measured(corpus, str(why))
    except subprocess.TimeoutExpired:
        return not_measured(corpus, TIME_RAN_OUT)
    except (Exception, SystemExit) as error:  # their text may quote the word being asked
        return not_measured(corpus, ENGINE_FAILED, type(error).__name__)
    words, unread = counted.pop("words"), counted.pop("unread")  # these hold words
    if found is not None:
        found["fixes"] = unread
        found["dropped"] = [(e["id"], e["stem"], "its class is not in this grammar") for e in stems["dropped"]]
        found["notJudged"] = sorted(((w, counts[w]) for w, state in words.items() if state == "notJudged"),
                                    key=lambda row: (-row[1], row[0]))
    return {
        "id": corpus["id"],
        **counted,
        "judges": held["judges"],
        "stemsAdded": stems["words"],
        "namesAdded": stems["names"],
        "alreadyInGrammar": stems["had"],
        "droppedStems": len(stems["dropped"]),
        "numerals": held["numerals"],
    }


def not_measured(corpus, why, kind=None):
    print(f"::warning title=Quality pair not measured::{corpus['id']}: {why}" + (f" ({kind})" if kind else ""))
    return {"id": corpus["id"], "notMeasured": why}


def write_to_judge(lang, pangloss, out=None, root=ROOT, jobs=None):
    """Write what a judge of each held-out set has to read, to git-ignored files on their machine."""
    if os.environ.get("CI"):
        raise SystemExit("`to-judge` writes words of a held-out set, so it does not run in CI")
    out = (out or M.local_dir(root)).resolve()
    held = [c for c in corpora_of(lang, root) if c["group"] == HELD_OUT]
    if not held:
        raise SystemExit(f"quality/corpora.json registers no held-out set for {lang}")
    kinds = (("fixes", "unread-fixes", "word\tfix\tkind\tcount"), ("dropped", "dropped-stems", "entry\tstem\treason"),
             ("notJudged", "not-judged", "word\tcount"))
    files = {c["id"]: {key: out / f"{c['id']}.{name}.tsv" for key, name, _ in kinds} for c in held}
    for path in (p for paths in files.values() for p in paths.values()):
        if subprocess.run(["git", "-C", str(root), "check-ignore", "-q", str(path)],
                          capture_output=True).returncode != 0:
            raise SystemExit(f"{path} is not ignored by git, so no words are written there")
    fwdata = sorted((root / "grammars" / lang / "project").glob("*.fwdata"))[0]
    out.mkdir(parents=True, exist_ok=True)
    for corpus in held:
        found = {}
        result = measure_held_out(pangloss, fwdata, corpus, jobs or min(4, os.cpu_count() or 1), root,
                                  time.monotonic() + LOCAL_SECONDS, found)
        if "notMeasured" in result:
            raise SystemExit(f"{corpus['id']}: {result['notMeasured']}")
        for key, _, header in kinds:
            path = files[corpus["id"]][key]
            path.write_text("".join(f"{line}\n" for line in [header, *("\t".join(map(str, r)) for r in found[key])]),
                            encoding="utf-8")
            print(f"{corpus['id']}: {len(found[key])} lines in {path}")


def unmeasured(result):
    """Each held-out set of a result that has no figures, with the reason; no words."""
    return [f"{text['id']}: {text['notMeasured']}" for text in result.get("heldOut", []) if "notMeasured" in text]


def check_version(pangloss, version):
    said = subprocess.run([str(pangloss), "--version"], capture_output=True, text=True, check=True).stdout.split()
    if said[:2] != ["pangloss", version.removeprefix("v")]:
        raise SystemExit(f"{pangloss} is {' '.join(said[:2])}, not {version}")


def header(lang, version, root):
    return {
        "schema": SCHEMA,
        "language": lang,
        "date": datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
        "inputs": inputs_of(lang, version, root),
        "casePolicy": CASE_POLICY,
        "wordTimeoutMs": WORD_TIMEOUT_MS,
    }


def project_of(lang, root):
    return sorted((root / "grammars" / lang / "project").glob("*.fwdata"))[0]


def held_langs(root=ROOT):
    """The grammars with a held-out set, which alone need the job that measures them."""
    listed = json.loads((root / "quality" / "corpora.json").read_text(encoding="utf-8"))["corpora"]
    return sorted({c["lang"] for c in listed if c["group"] == HELD_OUT})


def measure_held_sets(lang, pangloss, version, root=ROOT, jobs=None):
    check_version(pangloss, version)
    held = [c for c in corpora_of(lang, root) if c["group"] == HELD_OUT]
    if not held:
        raise SystemExit(f"quality/corpora.json registers no held-out set for {lang}")
    fwdata, jobs = project_of(lang, root), jobs or min(4, os.cpu_count() or 1)
    result = header(lang, version, root)
    deadline = time.monotonic() + HELD_SECONDS

    def figures(corpus):
        row = measure_held_out(pangloss, fwdata, corpus, jobs, root, deadline)
        if row.get("notMeasured") == ENGINE_FAILED:  # once more, within the same time
            row = measure_held_out(pangloss, fwdata, corpus, jobs, root, deadline)
        return row

    return {**result, "heldOut": [figures(c) for c in held]}


def measure(lang, pangloss, version, root=ROOT, jobs=None):
    """The figures of every list but the held-out sets, which nothing else sees."""
    check_version(pangloss, version)
    corpora = [c for c in corpora_of(lang, root) if c["group"] != HELD_OUT]
    if not corpora:
        raise SystemExit(f"quality/corpora.json lists no text for {lang}")
    result = header(lang, version, root)
    lists = {c["id"]: read_list(list_path(c, root)) for c in corpora}
    listed = {w for counts in lists.values() for w in counts}
    made = non_words(listed)
    fwdata = project_of(lang, root)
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
            groups[group] = G.tally(total, outcomes)
    return {
        **result,
        "sources": [{"id": c["id"], "group": c["group"], **G.tally(lists[c["id"]], outcomes)} for c in corpora],
        "groups": groups,
        "nonWords": {
            "accepted": sum(1 for w in made if outcomes[w] == "accepted"),
            "total": len(made),
            "seed": SEED,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("measure", "key", "cacheable", "to-judge", "held-out", "held-langs", "pins"))
    parser.add_argument("lang", nargs="?", help="(all but held-langs and pins)")
    parser.add_argument("--pangloss-version", help="(measure, held-out, key)")
    parser.add_argument("--pangloss", type=Path, help="the pangloss binary (measure, held-out, to-judge)")
    parser.add_argument("--out", type=Path, help="the result JSON (measure, cacheable) or a git-ignored folder (to-judge)")
    parser.add_argument("--all-or-fail", action="store_true",
                        help="(held-out) fail when a set was not measured, so that the result is not kept")
    args = parser.parse_args()
    if args.command == "held-langs":
        print(json.dumps(held_langs()))
        return
    if args.command == "pins":
        print("\n".join(pins()))
        return
    if not args.lang:
        parser.error(f"{args.command} needs a language")
    if args.command == "cacheable":
        if not args.out:
            parser.error("cacheable needs --out")
        if not cacheable(json.loads(args.out.read_text(encoding="utf-8"))):
            raise SystemExit("some words were not decided: the result is not kept")
        return
    if args.command == "to-judge":
        if not args.pangloss:
            parser.error("to-judge needs --pangloss")
        write_to_judge(args.lang, args.pangloss.resolve(), args.out)
        return
    if not args.pangloss_version:
        parser.error(f"{args.command} needs --pangloss-version")
    if args.command == "key":
        print(cache_key(args.lang, inputs_of(args.lang, args.pangloss_version)))
        return
    if not args.pangloss or not args.out:
        parser.error(f"{args.command} needs --pangloss and --out")
    run = measure_held_sets if args.command == "held-out" else measure
    result = run(args.lang, args.pangloss.resolve(), args.pangloss_version)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    for row in result.get("sources", []):
        print(f"{row['id']}: {row['types']['covered']}/{row['types']['total']} distinct, "
              f"{row['tokens']['covered']}/{row['tokens']['total']} running")
    for text in result.get("heldOut", []):
        if "notMeasured" in text:
            continue
        for name, row in (("as is", text["before"]), ("with added stems", text["after"])):
            print(f"{text['id']} {name}: {row['tokens']['covered']}/{row['tokens']['total']} running, "
                  f"{row['types']['covered']}/{row['types']['total']} distinct; spelling fixes "
                  f"{row['fixed']['tokens']} running, {row['fixed']['types']} distinct; "
                  f"{row['ambiguous']} ambiguous, {row['incomplete']} incomplete, "
                  f"{row['unread']['types']} unread accent fixes, {row['skipped']} skipped")
        print(f"{text['id']}: {text['limited']['types']} words stopped by a limit")
        states = ", ".join(f"{k} {v['types']} ({v['tokens']} running)" for k, v in text["states"].items())
        print(f"{text['id']}: {states}")
        print(f"{text['id']}: {text['stemsAdded']} added stems, {text['alreadyInGrammar']} already in the "
              f"grammar, {text['droppedStems']} left out for an unknown class, {text['staleFixes']} confirmed "
              f"fixes and {text['staleGaps']} gaps matching nothing, {text['numerals']} numerals or symbols, "
              f"judgements by agent {text['judges']['agent']}, by a person {text['judges']['person']}")
    for line in unmeasured(result):
        print(f"not measured: {line}")
    if args.all_or_fail and unmeasured(result):
        raise SystemExit("a set was not measured, so this result is not kept and the earlier one stays")
    if "nonWords" in result:
        print(f"non-words accepted: {result['nonWords']['accepted']}/{result['nonWords']['total']}")


if __name__ == "__main__":
    main()
