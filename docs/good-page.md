# What a good grammar page shows

The page is read by a linguist who is deciding whether to build such a grammar for their own language. It should show what a rule-based grammar gives, and say openly what is left to do.

Every criterion below is a fact about the grammar's own files and can be checked by a script. The site shows what the grammar says: a fault is fixed in the grammar, never hidden or patched on the page.

**Must** means: needed before we show the page with pride. **Better** means: the page is better with it. Where a figure is given, at least one of our grammars already needs it and at least one already meets it, unless the figure is zero faults.

## Try a word and Scratchpad

1. **Must.** Every example word and every clean sample sentence gets an analysis. A visitor tries these first, so one failure spoils the demo. Sentences with deliberate mistakes are left out.

## Quality

2. **Better.** At most 5% of the made-up non-words are accepted. A grammar that accepts too much cannot correct spelling. Three of our grammars are near 2% or lower. The share depends on how short a language's words are, so a made-up word can be a well-formed one: a high share is a reason to look for the causes, never to cut right words.
3. **Must.** Every text used for measuring is named in the source list, so the page can say whether the grammar was built from it. A held-out set is the exception: the grammar is never built from it, so the source list must not name it as copied or consulted.
4. **Better.** At least 80% of running words are analysed in text the grammar was not built from. Below 80% our page calls the result unusable. Coverage is not accuracy.

## Grammar Guide

5. **Must.** Every Guide link leads to something in the grammar, and every sound rule and affix template is linked from the Guide, so a reader can find why it is there.
6. **Must.** The Guide is written for an outside reader. It has no job numbers, batch codes, internal file names or words for our own working steps. A dated test result is welcome if it reads without them.

   **Better** now, and Must from each language's next release. The Guide explains the language and the grammar's choices. What a linguist needs stands in the section about that rule. Records of how a decision was made stand under one last top-level section, Decision records. Outdated records are retired. The script checks only that there is at most one top-level section of that title and that it is last (a section number before the title is fine); a person judges whether a text is a record, or outdated.
7. **Must.** The Guide does not say a person checked something that no person checked.
8. **Better.** The Guide's headings cover sounds and spelling, word classes and inflection, derivation, exceptions and sources. A language with little of one of these says so.
9. **Better.** Every section shows at least one example with its meaning. A list of bare forms tells a reader of another language little.
10. **Must.** Words, stems and affixes of the language in the Guide, and in issues, are marked with its writing system (`[word]{.v}`, or `[word](link){.v tool=lexiconEdit}` when it is also a link), because the page parses them and opens a card for each. The script counts the marked words and the sections that have none, and fails only a Guide that marks none at all: it cannot know every unmarked word.

## Rules and Phonology

11. **Must.** Every phonological feature describes a sound. A feature used only to keep track of segments or rule steps is not shown as linguistics. A script can recognise only some of these, so it prints the list of features each time and a person reads it.
12. **Better.** Phonemes have features, or the Guide says why the grammar lists its classes by their members instead. Both are sound ways to write a grammar.
13. **Better.** Rules, natural classes, templates and slots have names a person can read, such as "final devoicing", not a bare code.

## Lexicon

14. **Must.** Every gloss says something. No gloss is empty, only punctuation, a "no gloss" marker, or only a pointer such as "see X". A variant may rely on its main entry.
15. **Must.** Every affix has a gloss and a category. An inflectional affix has a slot. A derivational affix says what it applies to and what it makes. Only the affix types the language has are expected.
16. **Better.** Every entry has a part of speech.

## Open work

17. **Must.** The project records its open issues, in plain words. No grammar here is finished, and saying what is left is part of the demo. "Open questions" written in the Guide are a good start.

## The project as a download

18. **Must.** The project opens in FieldWorks with HermitCrab already chosen as its parser, and has its writing systems.
19. **Better.** The project holds at least one short text, so a linguist who opens it can see words in use.

## What a script cannot settle

A script cannot say whether a gloss is right, an analysis is right, or an explanation is clear. It does not open the project in FieldWorks. These need a reader, and until a speaker or linguist has checked a grammar, its page says so.

## Measuring

`tools/good_page.py` measures each grammar against the criteria above and prints a table. It only reports: CI does not run it on the grammars, which reach the standard over time.

```
python tools/good_page.py --pangloss path/to/pangloss                  # every grammar; imports the snapshots itself
python tools/good_page.py --snapshots site/snapshots ceb               # ready snapshots
python tools/good_page.py --check gloss ceb --snapshots site/snapshots # exit 0 met, 1 not met, 2 could not measure
```

`--quality DIR` adds the two Quality figures from the files `tools/quality.py` writes, and the example words are parsed only with `--pangloss`. A criterion that was not measured reads "n/m". `--json FILE` keeps the names of the checks and every count.

The exit code of `--check` is evidence only because it never reports "met" for something it did not read. It exits 2 and says why for an unknown language or no grammar at all, an input that is missing, a snapshot of another version or with a field absent or renamed, and a stale snapshot: one older than the `.fwdata`, or one that counts other objects. File time is the only test of an edit that adds and removes nothing, so import again after any change. A count of zero is met only when the project has none of the thing, and reads "none in this grammar".

The names taken by `--check` are `demo_words` (1), `nonwords` (2), `texts_related` (3), `coverage` (4), `guide_links_resolve` and `guide_links_rules` (5), `guide_plain` and `guide_decision_records` (6), `guide_review_claims` (7), `guide_topics` (8), `guide_examples` (9), `guide_words_marked` (10), `features_linguistic` (11), `features_or_reason` (12), `names` (13), `gloss` (14), `affix` (15), `pos` (16), `issues` (17), `opens` (18) and `texts` (19).

Several checks are pattern matches, so read their figures as estimates: working notes, glossed examples, readable names and bookkeeping features. For bookkeeping features only those with more than twelve values or with machine identifiers in their names are recognised, so `met` there means no more than that: read the printed list.
