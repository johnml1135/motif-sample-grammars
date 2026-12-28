import random
import sys
from pathlib import Path

import pytest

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


def test_a_word_that_counts_without_stems_counts_with_them():
    # "gunesler" has one fix until the added stem "gunes" makes a second one possible.
    counts = {"gunesler": 4}
    without = {"gunesler": ("rejected", ("g\u00fcne\u015fler", "diacritic"))}
    with_stems = {"gunesler": ("rejected", "ambiguous")}
    result = G.count(counts, without, with_stems, set(), {("gunesler", "g\u00fcne\u015fler")}, set())
    assert result["words"] == {"gunesler": "parses"}
    assert result["before"]["types"]["covered"] == result["after"]["types"]["covered"] == 1
    assert result["after"]["tokens"]["covered"] == 4 and result["after"]["fixed"]["tokens"] == 4


def one(without, with_stems, gaps=("w",)):
    return G.count({"w": 2}, {"w": without}, {"w": with_stems}, set(), set(), set(gaps))


@pytest.mark.parametrize("limit", [("capped", None), ("timedOut", None), ("rejected", "deadline"),
                                   ("rejected", "incomplete")])
@pytest.mark.parametrize("which", ["without", "with"])
def test_a_word_stopped_by_a_limit_is_not_judged_and_never_a_gap(limit, which):
    result = one(limit, NO) if which == "without" else one(NO, limit)
    assert result["words"] == {"w": "notJudged"}
    assert result["limited"] == {"types": 1, "tokens": 2}
    assert result["staleGaps"] == 0


@pytest.mark.parametrize("first, second, state", [
    (("capped", None), ("accepted", None), "notJudged"),
    (("timedOut", None), ("rejected", ("W", "case")), "notJudged"),
    (("rejected", "deadline"), ("rejected", ("W", "case")), "notJudged"),
    (("rejected", "incomplete"), ("accepted", None), "needsStem"),  # it did not parse as written without them
])
def test_a_limit_without_stems_never_makes_a_word_need_a_stem_by_itself(first, second, state):
    result = one(first, second, gaps=())
    assert result["words"] == {"w": state}
    assert result["after"]["types"]["covered"] == (state == "needsStem")
    assert result["limited"]["types"] == (state == "notJudged")


def test_over_random_inputs_the_states_add_up_and_the_figures_agree():
    fixes = [None, "ambiguous", "incomplete", "deadline", ("x", "case"), ("y", "diacritic")]
    outcomes = ["accepted", "rejected", "capped", "timedOut", "skipped"]
    chance = random.Random(1)
    for _ in range(2000):
        words = [f"w{n}" for n in range(chance.randint(1, 6))]
        counts = {w: chance.randint(1, 9) for w in words}
        results = [{w: (o := chance.choice(outcomes), None if o == "accepted" else chance.choice(fixes))
                    for w in words} for _ in range(2)]
        some = [{w for w in words if chance.random() < 0.3} for _ in range(3)]
        result = G.count(counts, *results, some[0], {(w, "y") for w in some[1]}, some[2])
        states, before, after = result["states"], result["before"], result["after"]
        assert sum(s["types"] for s in states.values()) == len(words)
        assert sum(s["tokens"] for s in states.values()) == sum(counts.values())
        for basis in ("types", "tokens"):
            assert before[basis]["covered"] == states["parses"][basis]
            assert after[basis]["covered"] == states["parses"][basis] + states["needsStem"][basis]
            assert after[basis]["covered"] >= before[basis]["covered"]


def test_the_worked_example_of_pangloss_1851():
    counts = {"evler": 5, "Ankara'da": 3, "the": 2, "2019'da": 1, "qwx": 1}
    without = {"evler": ("accepted", None), "Ankara'da": NO, "2019'da": NO, "qwx": NO}
    with_stems = {**without, "Ankara'da": ("accepted", None)}
    result = G.count(counts, without, with_stems, {"the"}, set(), {"2019'da"})
    assert shares(result) == {"parses": (1, 5), "needsStem": (1, 3), "grammarGap": (1, 1), "notJudged": (1, 1),
                              "setAside": (1, 2)}
    assert [result[p]["types"] for p in ("before", "after")] == [{"covered": 1, "total": 4}, {"covered": 2, "total": 4}]
    assert [result[p]["tokens"] for p in ("before", "after")] == [{"covered": 5, "total": 10}, {"covered": 8, "total": 10}]
