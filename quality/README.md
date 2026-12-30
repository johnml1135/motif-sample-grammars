# Quality figures

The site shows, for each grammar, how many words of some published texts the grammar can analyse,
and how many made-up non-words it accepts. It is **coverage, not accuracy**: a word counts when
the grammar gives it at least one analysis, which may be wrong.

- `corpora.json`: every text, its pin, sha256, licence, attribution, and whether it counts as
  New Testament (`nt`) or other text (`other`).
- `wordlists/`: each text's words and their counts. They hold no running text.
- `texts/`: running text, only for a text that has no other fixed address. Today that is the
  Northern Sámi Wikipedia sample; its `.NOTICE.md` gives its licence (CC BY-SA 4.0) and articles.
  The grammar’s word list was built from that Wikipedia, so the sample shows coverage of known
  text, not of new text.
- `../tools/wordlists.py`: made the lists. Run it only when a source or its pin changes.
- `../tools/quality.py`: measures one grammar. The Pages workflow runs it and keeps the result
  until the grammar, the PanGloss version, the word lists, the added stems, the judgements or the
  scripts change.

The grade is based on running words (`GRADE_BASIS` in `../site/lib/quality.mjs`); the site shows
distinct words too. `notes` in `corpora.json` holds known limits of one language's figures.

How a text stands to a grammar (built from it, consulted, or not listed) is read from the grammar's
`SOURCES.yaml`; that a text is held out comes from its registration in `corpora.json`. Text the
grammar was built from gets no grade.

## Held-out sets and added stems

**Whoever builds the grammar does not read these files** (the word list of a held-out set, its
added stems and its judgements), and **the judge is not that lane**. The files are public in this
repository; this rule is what keeps a set held out.

Only `../tools/heldout.py` knows the layout of these files (and the list of files that
`../site/lib/quality.mjs` hashes). They hold judgements only; every figure, and every word's state,
is computed on every run.

A held-out set is a text of one domain that was not used to build the grammar. Its figures are
**parses / parses with added stems**: the share of words the grammar parses as it is, then with its
added stems loaded, by running words and by different words. **They show only that a word parses,
not that the reading is right.** The added stems are chosen after seeing the set's unparsed words,
so the second figure estimates what the rules could reach with a fuller dictionary. Each set is
shown by itself; figures are never averaged or summed over domains. A grammar with no held-out set
shows none of this. Running words lead; different words are shown beside them. The grouping and
counting of a set's words is `../tools/wordstates.py`.

Registering a set says it was not used to build the grammar. The check fails if the grammar's
`SOURCES.yaml` also lists the text (by `sourceMatch`) as `copied` or `consulted`.

### Files of a set

1. An entry in `corpora.json` with `"group": "heldout"` and one `"domain"` of `Scripture`, `news`,
   `encyclopedia`, `conversation`, `fiction`, `official`. It is left out of every other figure.
2. `wordlists/<id>.tsv.gz`, made with `python tools/wordlists.py --cache DIR <id>`.
3. `added-stems/<id>.roots.json`: the added stems, as a PanGloss LexiconDocument (`schemaVersion` 2,
   the file `pangloss batch --lexicon` loads; see
   [PanGloss's format](https://github.com/sillsdev/PanGloss/blob/v0.58.0/docs/formats/serve-protocol.md#op-lexicon-replace-the-sessions-added-stems)).
4. `added-stems/<id>.judged.json`: the judgements.

A set made of several texts lists each one in its `corpora.json` entry as `texts`, so the page can
credit them one by one: `{"title", "author", "publisher", "url", "licence", "licenceUrl"}` each.
`attribution` then only says what was done to them. If a second judge checked a sample of the
judgements, `crossCheck` records it: `{"by": "agent" or a person's name, "sample": words checked,
"agreed": how many, "blind": whether the checker did not see the first answers, "corrected": words
changed afterwards, "listsRead": ["added stems", ...]}`. The page says only what this holds. `url` is the
address of the source, and `sha256` pins the assembled text whether or not it is published there.

### The state of each word

Every different word of a set is in exactly one state:

| State | How it is known |
|---|---|
| parses (of which some only after a spelling fix) | computed: the grammar as it is |
| needs a stem | computed: it parses only with the added stems |
| grammar gap | it fails with the added stems, and `grammarGaps` lists it |
| set aside | `setAside` lists it, with a reason; it is not a valid word and is in neither figure |
| not judged yet | it fails with the added stems and nothing is stored; it counts as a failure |

Names and loanwords are valid words. A word the engine skips or ignores is valid and fails unless a
spelling fix applies. A word stopped by a limit is not judged, never a grammar gap, whatever
`grammarGaps` says, and the page counts such words.

### Judgements

`judged.json` holds these lists. **Every item has `judgedBy`**: `"agent"`, or a person's name. The
page says which kind of judge was used, with counts.

- `setAside`: `{"word", "reason", "judgedBy"}`.
- `addedStems`: `{"id", "judgedBy"}`, one for every entry of the list of added stems.
- `rightFixes`: an accent fix that is right, `{"word", "fix", "judgedBy"}`.
- `grammarGaps`: a word that fails because of the grammar's rules, `{"word", "judgedBy"}`.

It may also hold `sameWord`, lists of entry ids that are forms of one word; every other entry counts
as one added stem. A word is written exactly as in the word list. A confirmed fix or a grammar gap
that no longer matches is counted on the page.

To read what needs judging, on your own machine:

```sh
python tools/quality.py to-judge <lang> --pangloss <binary>
```

It writes to `quality/local/`, which git ignores: `<id>.unread-fixes.tsv` (word, fix, kind,
count), `<id>.not-judged.tsv` (word, count) and `<id>.dropped-stems.tsv` (entry id, stem, reason).
It refuses to run when `CI` is set or git would not ignore the files, and it prints only counts.
No failing word reaches a log, a result, a cache or a page. A fix you reject stays unlisted, so it
stays unread.

### Words of a held-out set

The text is split at white space, en and em dashes, ellipses (`…` or two or more dots) and a
slash between words. Punctuation, symbols and invisible marks at the outer edges are removed, and
zero-width spaces, soft hyphens and direction marks anywhere. An apostrophe straight after the last
letter stays with the word (`paris’`), unless the line has an open single quote, which it then
closes. A hyphen, apostrophe or digit never splits: `1990'larda` and `sosyo-ekonomik` are one word
each. A token with no letter (`1990`, `12:30`, `50%`) is set aside by rule as a numeral or symbol
and counted. Other word lists are made by the rule under "Words" below.

### Spelling fixes

In the figures of a held-out set, and nowhere else, a word that does not parse as it stands is put
to PanGloss's `suggest` with no edits. It counts as parsed when the answer is finished and holds
exactly one fix, and that fix is

- of capital letters or look-alike letters (`case`, `script`), or
- of accents (`diacritic`) **and** listed in `rightFixes`.

Several fixes, or an unfinished answer, do not count. Each pass, with and without the added stems,
is judged by itself. The grade follows the first figure, fixes included.

### Added stems

- A stem is a real stem, never a whole inflected form. The grammar's rules must do the rest.
- A compound or derived word whose parts are all in the grammar does not go in the list. It stays
  a failure, because the rules should have built it.
- A known stem plus a productive ending that the grammar lacks is a grammar gap, not an added stem.
- A Turkish word with a Cyrillic look-alike letter stays not judged until
  [sillsdev/PanGloss#1850](https://github.com/sillsdev/PanGloss/issues/1850) is fixed.
- Write a stem as the grammar spells it, without the affixes the rules add. PanGloss refuses a
  capital letter unless the grammar has it, so write names in lowercase.
- An added stem has one form. An irregular word can need two or three entries; join them in
  `sameWord`.
- A name is a stem whose class has the grammar's part of speech for proper nouns, if it has one.
- A stem the grammar already has is not counted: one that parses as written, in lower case or
  capitalised, or that has a root entry of that form in any class. The page says how many.
- A class id changes only when the class itself changes. A stem whose class the grammar no longer
  has is left out, both figures stay, and the page says how many.

A list PanGloss refuses, a bad judgement or a measurement that takes too long costs only that set's
figures: the page says why, with counts and codes and no words.

`python -m pytest tests` checks the form of the committed files, without measuring.

### Registering a set, and what happens after a merge

1. Add the `corpora.json` entry and the three files listed under "Files of a set".
2. Run `python tools/check.py` and `python -m pytest tests`, then merge to `main`.
3. Two workflows start. `pages.yml` deploys the site at once; the set reads "being measured".
   `held-out.yml` measures it, in a job per grammar with 60 minutes, and no later push cancels it.
4. When it has a new result it keeps it in the Actions cache and starts `pages.yml` once, which
   shows the figures.

`held-out.yml` runs on every push to `main` and does nothing for a grammar without a set, or with a
result already kept for the same inputs (grammar, PanGloss version, word lists, stems, judgements,
scripts). A set that does not fit the time, or that fails in the engine twice, reads "not measured"
with the reason, and that too is kept. To try again, run "Measure held-out sets" by hand with
`measure_again` ticked: its result is kept only if every set was measured, and then it is the one
shown; otherwise the run fails and the earlier result stays. A run that dies as a whole keeps
nothing, so the set stays "being measured" until the next push or a run by hand.

The Actions cache is not permanent: GitHub drops an entry not read for 7 days, drops the oldest
when the repository's caches are full, and shows a branch only its own entries and `main`'s (so
both workflows measure and read on `main` only). After a drop the next deploy says "being
measured" without waiting, and the next push, or a run by hand, measures again. Of pushes that
arrive while a measurement runs, only the last is queued.

### Complete example

`corpora.json` entry:

```json
{"id": "sample-xx", "lang": "xx", "group": "heldout", "domain": "news", "title": "Sample news",
 "format": "lines", "url": "https://example.org/news.txt", "pin": "what fixes the version",
 "sha256": "<of the file>", "licence": "CC-BY-SA-4.0", "licenceUrl": "https://example.org/licence",
 "attribution": "Who wrote it.", "sourceMatch": ["example.org/news"]}
```

`added-stems/sample-xx.roots.json`:

```json
{
 "schemaVersion": 2,
 "grammarName": "<grammarName from inventory>",
 "sourceGrammarFingerprint": "",
 "glossLanguage": "en",
 "signatures": [<rows of stemClasses, each without "info" and "properNoun">],
 "entries": [
  {"id": "pgl_BwcHBwcHBwcHBwcHBwcHBw", "stem": "pani", "gloss": "water",
   "signatures": ["<id of one of those rows>"],
   "dateCreated": "2026-12-28 09:00:00.000", "dateModified": "2026-12-28 09:00:00.000",
   "authority": "supplied", "state": "active"}
 ]
}
```

`added-stems/sample-xx.judged.json`:

```json
{"setAside": [{"word": "mtooto", "reason": "typing error for mtoto", "judgedBy": "agent"}],
 "addedStems": [{"id": "pgl_BwcHBwcHBwcHBwcHBwcHBw", "judgedBy": "agent"}],
 "rightFixes": [{"word": "guzel", "fix": "güzel", "judgedBy": "Ann Example"}],
 "grammarGaps": [{"word": "walipikiana", "judgedBy": "agent"}],
 "sameWord": []}
```

To get `grammarName` and the classes a stem can be stored in, ask PanGloss:

```sh
echo '{"id":"1","op":"inventory"}' | pangloss serve --project grammars/<lang>/project/<lang>.fwdata
```

Each row of `stemClasses` in the answer is one part of speech with its inflection class and
features; `info.name` and `info.sampleRoots` say which is which. Copy a row once, however many
entries use it. A new entry id:

```sh
python3 -c 'import base64,os; print("pgl_" + base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))'
```

`sourceGrammarFingerprint` may be any string: PanGloss checks each entry against the grammar as it
is now.

## Words

Text is put in NFC and split into runs of letters and marks; an apostrophe or hyphen stays inside a
word when a letter follows it. The case of the source is kept, and each word is asked as written,
then in lower case, as on the site.

## Non-words

1,000 strings per language, made with a fixed seed by one edit (delete, insert, replace or swap
of a letter with its marks) to a listed word. None occurs in any of that language's lists, in any
case. Because they are made by changing real words, some are real or well-formed words that nobody
has checked, so the share accepted is an upper limit on wrong acceptances, not an error rate.

## Licences of the word lists

Each list is shared under **CC BY-SA 4.0** (<https://creativecommons.org/licenses/by-sa/4.0/>),
the licence of its text or texts; a text in a set's `texts` list that is in the public domain says so
there. The change made to each text is that it was
split into words and counted; verse and sentence order are gone. Attribution and the licence
notice of each text are in `corpora.json` (`attribution`, `licenceUrl`). The licensors do not
endorse this project.
