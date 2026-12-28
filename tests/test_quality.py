import gzip
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import quality as Q  # noqa: E402
import wordlists as W  # noqa: E402


def make_root(tmp_path):
    (tmp_path / "grammars" / "xx" / "project").mkdir(parents=True)
    (tmp_path / "grammars" / "xx" / "project" / "xx.fwdata").write_text("grammar", encoding="utf-8")
    (tmp_path / "quality" / "wordlists").mkdir(parents=True)
    corpora = [{"id": "a", "lang": "xx", "group": "nt"}]
    (tmp_path / "quality" / "corpora.json").write_text(json.dumps({"corpora": corpora}), encoding="utf-8")
    (tmp_path / "quality" / "wordlists" / "a.tsv.gz").write_bytes(gzip.compress(b"word\t1\n", mtime=0))
    (tmp_path / "tools").mkdir()
    (tmp_path / "tools" / "quality.py").write_text("script", encoding="utf-8")
    return tmp_path


def key(root, version="v1.0.0"):
    return Q.cache_key("xx", Q.inputs_of("xx", version, root))


def test_key_is_stable_and_ignores_the_v_of_the_version(tmp_path):
    root = make_root(tmp_path)
    assert key(root) == key(root) == key(root, "1.0.0")
    assert key(root, "v1.0.1") != key(root)


@pytest.mark.parametrize("changed", [
    "grammars/xx/project/xx.fwdata", "grammars/xx/project/extra.ldml",
    "quality/wordlists/a.tsv.gz", "tools/quality.py",
])
def test_key_changes_with_each_input(tmp_path, changed):
    root = make_root(tmp_path)
    before = key(root)
    (root / changed).write_bytes(b"other")
    assert key(root) != before


def test_non_words_are_repeatable_and_not_listed():
    words = ["kitabu", "vitabu", "mtoto", "watoto", "Nyumba", "safari"]
    made = Q.non_words(words, count=50)
    assert made == Q.non_words(list(reversed(words)), count=50)
    assert len(made) == len(set(made)) == 50
    assert not {w.lower() for w in made} & {w.lower() for w in words}


def test_edits_keep_a_mark_with_its_letter():
    assert Q.clusters("e\u0301a") == ["e\u0301", "a"]


@pytest.mark.parametrize("result, expected", [
    ({"status": "accepted"}, "accepted"),
    ({"status": "misspelled"}, "rejected"),
    ({"status": "incomplete", "limits": ["timed_out"]}, "timedOut"),
    ({"status": "incomplete", "limits": ["capture_capped"]}, "capped"),
    ({"status": "incomplete", "limits": ["invalid_shape"]}, "skipped"),
])
def test_outcomes(result, expected):
    assert Q.outcome(result) == expected


def test_an_unjudged_word_fails_the_measurement():
    with pytest.raises(SystemExit):
        Q.outcome({"status": "unknown-language"})


def test_tally_counts_distinct_and_running_words():
    row = Q.tally({"a": 3, "b": 1, "c": 1}, {"a": "accepted", "b": "rejected", "c": "capped"})
    assert row["types"] == {"covered": 1, "total": 3}
    assert row["tokens"] == {"covered": 3, "total": 5}
    assert (row["capped"], row["timedOut"], row["skipped"]) == (1, 0, 0)


def test_tokens_keep_inner_apostrophes_and_hyphens_only():
    assert list(W.tokens("'Ng'ombe' wa-pili - 12a, b.")) == ["Ng'ombe", "wa-pili", "a", "b"]


def test_every_listed_corpus_has_its_committed_list():
    root = Path(__file__).resolve().parent.parent
    for lang_dir in (root / "grammars").iterdir():
        for corpus in Q.corpora_of(lang_dir.name):
            assert Q.list_path(corpus).is_file(), corpus["id"]
            assert Q.read_list(Q.list_path(corpus))


class FakePangloss:
    """Stands in for the pangloss binary: accepts the words in `accepts` and records what it was asked."""

    def __init__(self, accepts, drop=0, returncode=0, extra=None):
        self.accepts, self.drop, self.returncode, self.extra = set(accepts), drop, returncode, extra
        self.commands, self.requests = [], []

    def __call__(self, args, input=None, **kwargs):
        if args[1:] == ["--version"]:
            return subprocess.CompletedProcess(args, 0, "pangloss 1.0.0\nbuild x\n", "")
        self.commands.append(args[1:])
        lines = [json.dumps({"type": "ready"})]
        for line in input.splitlines():
            request = json.loads(line)
            self.requests.append(request)
            results = [{"status": "accepted" if c["word"] in self.accepts else "misspelled"} for c in request["checks"]]
            lines.append(json.dumps({"type": "result", "id": request["id"], "results": results[self.drop:]}))
        if self.extra:
            lines.append(json.dumps(self.extra))
        return subprocess.CompletedProcess(args, self.returncode, "\n".join(lines) + "\n", "")


def make_measured_root(tmp_path):
    root = make_root(tmp_path)
    lists = {"a": ("nt", "shared\t3\nfirst\t1\n"), "b": ("nt", "shared\t2\n"), "c": ("other", "apart\t5\n")}
    corpora = [{"id": i, "lang": "xx", "group": group} for i, (group, _) in lists.items()]
    (root / "quality" / "corpora.json").write_text(json.dumps({"corpora": corpora}), encoding="utf-8")
    for i, (_, text) in lists.items():
        (root / "quality" / "wordlists" / f"{i}.tsv.gz").write_bytes(gzip.compress(text.encode(), mtime=0))
    return root


def run_measure(monkeypatch, tmp_path, fake):
    monkeypatch.setattr(Q.subprocess, "run", fake)
    return Q.measure("xx", "pangloss", "v1.0.0", make_measured_root(tmp_path), jobs=2)


def test_measure_sums_running_words_within_a_group_only(monkeypatch, tmp_path):
    result = run_measure(monkeypatch, tmp_path, FakePangloss(["shared", "apart"]))
    assert result["groups"]["nt"]["tokens"] == {"covered": 5, "total": 6}
    assert result["groups"]["nt"]["types"] == {"covered": 1, "total": 2}
    assert result["groups"]["other"]["tokens"] == {"covered": 5, "total": 5}
    assert result["groups"]["other"]["types"] == {"covered": 1, "total": 1}
    assert [s["tokens"]["total"] for s in result["sources"]] == [4, 2, 5]


def test_measure_asks_without_the_guesser_under_the_sites_case_policy(monkeypatch, tmp_path):
    fake = FakePangloss([])
    run_measure(monkeypatch, tmp_path, fake)
    assert fake.commands and all("--guess=false" in command for command in fake.commands)
    assert fake.requests and all(r["casePolicy"] == "written-then-lower" for r in fake.requests)
    worker = Path(__file__).resolve().parent.parent / "site" / "assets" / "pangloss-worker.js"
    assert f"casePolicy: '{fake.requests[0]['casePolicy']}'" in worker.read_text(encoding="utf-8")


@pytest.mark.parametrize("fault", [
    {"drop": 1},
    {"returncode": 1},
    {"extra": {"type": "error", "message": "no"}},
])
def test_measure_fails_on_a_bad_serve_run(monkeypatch, tmp_path, fault):
    with pytest.raises(SystemExit):
        run_measure(monkeypatch, tmp_path, FakePangloss([], **fault))


@pytest.mark.parametrize("name, keep", [(None, True), ("capped", False), ("timedOut", False)])
def test_only_a_fully_decided_result_is_cacheable(name, keep):
    row = {"capped": 0, "timedOut": 0, "skipped": 3}
    if name:
        row[name] = 1
    assert Q.cacheable({"sources": [row]}) is keep


def test_a_source_with_another_checksum_is_refused(tmp_path):
    url = "https://example.org/text"
    (tmp_path / hashlib.sha256(url.encode()).hexdigest()[:16]).write_bytes(b"words")
    assert W.fetch(url, tmp_path, hashlib.sha256(b"words").hexdigest()) == b"words"
    with pytest.raises(SystemExit):
        W.fetch(url, tmp_path, hashlib.sha256(b"other").hexdigest())
