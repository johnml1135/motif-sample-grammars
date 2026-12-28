import gzip
import json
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
