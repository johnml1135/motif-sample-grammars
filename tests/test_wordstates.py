import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import wordstates as G  # noqa: E402

COUNTS = {"ok": 5, "stem": 4, "gap": 3, "open": 2, "aside": 7, "case": 1, "accent": 6}
NO = ("rejected", None)
WITHOUT = {"ok": ("accepted", None), "stem": NO, "gap": NO, "open": ("skipped", None),
           "case": ("rejected", ("Case", "case")), "accent": ("rejected", ("acc\u00e9nt", "diacritic"))}
WITH = {**WITHOUT, "stem": ("accepted", None)}


def count(without=WITHOUT, with_stems=WITH, set_aside=("aside",), fixes=(), gaps=("gap",)):
    return G.count(COUNTS, without, with_stems, set(set_aside), set(fixes), set(gaps))


def shares(result):
    return {state: (n["types"], n["tokens"]) for state, n in result["states"].items()}


def test_every_word_is_in_one_state_and_the_states_add_up():
    result = count()
    assert shares(result) == {"parses": (2, 6), "needsStem": (1, 4), "grammarGap": (1, 3), "setAside": (1, 7),
                              "notJudged": (2, 8)}
    assert sum(n for n, _ in shares(result).values()) == len(COUNTS)
    assert sum(n for _, n in shares(result).values()) == sum(COUNTS.values())
    assert result["before"]["tokens"] == {"covered": 6, "total": 21}
    assert result["after"]["tokens"] == {"covered": 10, "total": 21}
    assert result["before"]["fixed"] == {"types": 1, "tokens": 1}


def test_an_accent_fix_counts_only_when_confirmed():
    assert count()["unread"] == [("accent", "acc\u00e9nt", "diacritic", 6)]
    confirmed = count(fixes=[("accent", "acc\u00e9nt")])
    assert confirmed["words"]["accent"] == "parses"
    assert (confirmed["unread"], confirmed["staleFixes"]) == ([], 0)


def test_judgements_that_match_nothing_are_counted():
    result = count(fixes=[("ok", "x")], gaps=("gap", "ok", "stem", "absent"))
    assert (result["staleFixes"], result["staleGaps"]) == (1, 3)


def test_ambiguous_and_unfinished_answers_fix_nothing():
    said = {**WITHOUT, "gap": ("rejected", "ambiguous"), "open": ("rejected", "deadline")}
    row = count(without=said)["before"]
    assert (row["ambiguous"], row["incomplete"], row["fixTimedOut"]) == (1, 1, 1)
    assert row["types"]["covered"] == 2


def test_words_are_compared_in_nfc():
    decomposed = {**WITHOUT, "accent": ("rejected", ("acce\u0301nt", "diacritic"))}
    result = count(without=decomposed, fixes=[("accent", "acc\u00e9nt")])
    assert result["words"]["accent"] == "parses"
