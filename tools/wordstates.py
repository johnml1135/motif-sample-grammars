"""Group and count the words of one held-out set.

A plain function of data, so that one PanGloss call can replace it: the words with their counts,
what the engine said of each without and with the added stems, and the judgements go in; the
figures of the two passes and the counts of each state come out. It reads nothing and writes
nothing.

A parse result is `(outcome, fix)`. `outcome` is "accepted", "rejected", "capped", "timedOut" or
"skipped". `fix` is None, "ambiguous", "incomplete", "deadline", or the one spelling fix offered as
`(fixed word, kind)`. Words and judgements are compared in NFC.

A word that counts without added stems counts with them, so the second figure is always the words
that parse plus the words that need a stem. A word stopped by a limit is not judged, never a
grammar gap, and is also counted as limited.
"""
import unicodedata

STATES = ("parses", "needsStem", "grammarGap", "setAside", "notJudged")


def nfc(text):
    return unicodedata.normalize("NFC", text)


def tally(counts, outcomes):
    """The share of the words, different and running, that the grammar accepted."""
    hit = [w for w in counts if outcomes[w] == "accepted"]
    row = {
        "types": {"covered": len(hit), "total": len(counts)},
        "tokens": {"covered": sum(counts[w] for w in hit), "total": sum(counts.values())},
    }
    for name in ("capped", "timedOut", "skipped"):
        row[name] = sum(1 for w in counts if outcomes[w] == name)
    return row


def _share(counts, words):
    return {"types": len(words), "tokens": sum(counts[w] for w in words)}


def one_pass(counts, results, right_fixes):
    """A pass's figures, the words that parse, and the single fixes offered, by word.

    A word parses as written, or after its single fix of case or script, or after its single fix of
    accents if `right_fixes` confirms that one.
    """
    single = {w: (nfc(fix[0]), fix[1]) for w, (_, fix) in results.items() if isinstance(fix, tuple)}
    unread = {w for w, (fix, kind) in single.items() if kind == "diacritic" and (nfc(w), fix) not in right_fixes}
    fixed = set(single) - unread
    outcomes = {w: outcome for w, (outcome, _) in results.items()}
    row = tally(counts, outcomes)
    row["types"]["covered"] += len(fixed)
    row["tokens"]["covered"] += sum(counts[w] for w in fixed)
    row["skipped"] -= sum(1 for w in fixed if outcomes[w] == "skipped")
    row["fixed"] = _share(counts, fixed)
    row["unread"] = _share(counts, unread)
    said = [fix for _, fix in results.values()]
    row["ambiguous"] = said.count("ambiguous")
    row["incomplete"] = said.count("incomplete") + said.count("deadline")
    row["fixTimedOut"] = said.count("deadline")
    return row, fixed | {w for w, o in outcomes.items() if o == "accepted"}, single


def stopped(result):
    """Whether a limit ended the search for this word's parse or for its fix."""
    outcome, fix = result
    return outcome in ("capped", "timedOut") or (outcome != "accepted" and fix in ("incomplete", "deadline"))


def with_added(parses, without, with_stems):
    """A word's result in the figure with added stems.

    It keeps the result without them if it counted there, or if a limit leaves it unknown whether an
    added stem is what makes it parse: its `check` was stopped, or only its fix search was and it
    still does not parse as written.
    """
    if parses or without[0] in ("capped", "timedOut") or (stopped(without) and with_stems[0] != "accepted"):
        return without
    return with_stems


def count(counts, without, with_stems, set_aside, right_fixes, grammar_gaps):
    """Everything counted for one set.

    `counts` has every different word; `without` and `with_stems` have a parse result for every word
    not in `set_aside`. `right_fixes` holds `(word, fix)` pairs. Every different word ends in one of
    `STATES`. `words` (each word's state) and `unread` hold words; the rest is counts only.
    """
    valid = {w: n for w, n in counts.items() if nfc(w) not in set_aside}
    before, parses, first = one_pass(valid, {w: without[w] for w in valid}, right_fixes)
    merged = {w: with_added(w in parses, without[w], with_stems[w]) for w in valid}
    after, parses_with_stems, _ = one_pass(valid, merged, right_fixes)
    second = one_pass(valid, {w: with_stems[w] for w in valid}, right_fixes)[2]  # every fix offered
    limited = [w for w in valid if w not in parses_with_stems and (stopped(without[w]) or stopped(with_stems[w]))]

    def state(word):
        if word not in valid:
            return "setAside"
        if word in parses:
            return "parses"
        if word in parses_with_stems:
            return "needsStem"
        return "grammarGap" if nfc(word) in grammar_gaps and word not in limited else "notJudged"

    words = {w: state(w) for w in counts}
    offered = {(w, fix, kind) for single in (first, second) for w, (fix, kind) in single.items()}
    return {
        "before": before,
        "after": after,
        "states": {s: _share(counts, [w for w in counts if words[w] == s]) for s in STATES},
        "staleFixes": len(right_fixes - {(nfc(w), fix) for w, fix, _ in offered}),
        "staleGaps": len(grammar_gaps - {nfc(w) for w, s in words.items() if s == "grammarGap" or w in limited}),
        "limited": _share(counts, limited),
        "words": words,
        "unread": sorted((w, fix, kind, counts[w]) for w, fix, kind in offered
                         if kind == "diacritic" and (nfc(w), fix) not in right_fixes),
    }
