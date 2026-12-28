# Quality figures

The site shows, for each grammar, how many words of some published texts the grammar can analyse,
and how many made-up non-words it accepts. It is **coverage, not accuracy**: a word counts when
the grammar gives it at least one analysis, which may be wrong.

- `corpora.json`: every text, its pin, sha256, licence, attribution, and whether it counts as
  New Testament (`nt`) or other text (`other`).
- `wordlists/`: each text's words and their counts. No running text is stored.
- `../tools/wordlists.py`: made the lists. Run it only when a source or its pin changes.
- `../tools/quality.py`: measures one grammar. The Pages workflow runs it and keeps the result
  until the grammar, the PanGloss version, the word lists, the added stems, the judgements or the
  scripts change.

The grade is based on running words (`GRADE_BASIS` in `../site/lib/quality.mjs`); the site shows
distinct words too. `notes` in `corpora.json` holds known limits of one language's figures.

How a text stands to a grammar (built from it, consulted, held out, or not listed) is read from
the grammar's `SOURCES.yaml`. Text the grammar was built from gets no grade.

## Measuring texts and added stems

The layout of these files is provisional. Only `../tools/measuring.py` knows it (and the list of
files that `../site/lib/quality.mjs` hashes). The files hold judgements only; every figure is
computed. The complete example at the end of this section can be copied.

A measuring text is a text set apart for one pair of figures, **parses / parses with added
stems**: the share of words the grammar parses as it is, then with a list of stems missing from its
dictionary loaded. Each text has a domain and is shown by itself; figures are never pooled or averaged. The stems are chosen after seeing the text's unparsed words, so the pair is a
measure during development, not a final test, and it is coverage, not accuracy. The site states
that the text was not used to build the grammar: registering it here says so, and the check fails if
the grammar's `SOURCES.yaml` also lists it (by `sourceMatch`) as `copied` or `consulted`. A grammar
with no measuring text shows neither figure.

Each measuring text has:

1. An entry in `corpora.json` with `"group": "heldout"` and a `"domain"` (any name until the
   allowed list is chosen; then `DOMAINS` in `tools/measuring.py`). It is left out of every other figure.
2. `wordlists/<id>.tsv.gz`, made with `python tools/wordlists.py --cache DIR <id>`.
3. `added-stems/<id>.roots.json`: the stems, as a PanGloss LexiconDocument (`schemaVersion` 2,
   the file `pangloss batch --lexicon` loads; see
   [PanGloss's format](https://github.com/sillsdev/PanGloss/blob/v0.56.0/docs/formats/serve-protocol.md#op-lexicon-replace-the-sessions-added-stems)).
4. `added-stems/<id>.judged.json`, optional: our judgements.

These files are public. The measurement never prints a word of the text, and the site shows only
counts, but anyone can read the committed files.

### Words of a measuring text

The text is split at white space, en and em dashes, ellipses (`…` or two or more dots) and a
slash between words. Punctuation, symbols and invisible marks at the outer edges are removed, and
zero-width spaces, soft hyphens and direction marks anywhere. An apostrophe straight after the last
letter stays with the word (`paris’`), unless the line has an open single quote, which it then
closes. A hyphen, apostrophe or digit never splits: `1990'larda` and `sosyo-ekonomik` are one word each. A token with no letter (`1990`,
`12:30`, `50%`) is set aside as a numeral or symbol and counted. Other word lists are made by the
rule under "Words" below.

**Every word is in the total of both figures unless `judged.json` lists it as not valid, with a
reason.** A word the engine skips or ignores is valid and not parsed unless a spelling fix applies.

### Spelling fixes

In both figures of the pair, and nowhere else, a word that does not parse as it stands is put to
PanGloss's `suggest` with no edits. It counts as parsed when the answer is finished and holds
exactly one fix, and that fix is

- of capital letters or look-alike letters (`case`, `script`), or
- of accents (`diacritic`) **and** listed in `rightFixes`, because a reader confirmed it.

Several fixes, or an unfinished answer, do not count. The page shows how many words have an accent
fix nobody has confirmed. Each pass, with and without the stems, is judged by itself. The grade
follows the first figure, fixes included.

To read the fixes, on your own machine:

```sh
python tools/quality.py fixes <lang> --pangloss <binary>
```

It writes `quality/local/<id>.unread-fixes.tsv` (word, fix, kind, count) and
`quality/local/<id>.dropped-stems.tsv` (entry id, stem, reason). Git ignores the folder. The
command refuses to run when `CI` is set or git would not ignore the files, and it prints only counts.
A fix you reject stays unlisted, so it stays unread.

### Judgements

`judged.json` holds `judgedBy` (`"AI"` or a named person; required) and any of:

- `notValid`: words that leave both totals, each `{"word", "reason"}`.
- `rightFixes`: accent fixes that are right, each `{"word", "fix"}`. The page counts those that no
  longer match anything.
- `sameWord`: lists of entry ids that are forms of one word. Every other entry counts as one word
  in "stems added".

A word is written exactly as in the word list. Without the file, no accent fix counts.

### Stems

- A stem is a real stem, never a whole inflected form. The grammar's rules must do the rest.
- A compound or derived word whose parts are all in the grammar does not go in the list. It stays
  a failure, because the rules should have built it.
- Write a stem as the grammar spells it, without the affixes the rules add. PanGloss refuses a
  capital letter unless the grammar has it, so write names in lowercase.
- An added stem has one form. An irregular word can need two or three entries; join them in
  `sameWord`.
- A name is a stem whose class has the grammar's part of speech for proper nouns, if it has one.
- A stem the grammar already has is not counted as added: one that parses as written, in lower case
  or capitalised, or that has a root entry of that form in any class. The site says how many there were.
- A class id changes only when the class itself changes. A stem whose class the grammar no longer
  has is left out, both figures stay, and the site says how many there were.

A list PanGloss refuses, a bad judgement or a measurement longer than ten minutes costs only the pair:
the page says why, with counts and codes and no words. `python -m pytest tests` checks the form of
the committed files, without measuring.

### Complete example

`corpora.json` entry:

```json
{"id": "sample-xx", "lang": "xx", "group": "heldout", "domain": "news", "title": "Sample news", "format": "lines",
 "url": "https://example.org/news.txt", "pin": "what fixes the version", "sha256": "<of the file>",
 "licence": "CC-BY-SA-4.0", "licenceUrl": "https://example.org/licence",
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
{"judgedBy": "AI",
 "notValid": [{"word": "mtooto", "reason": "typing error for mtoto"}],
 "rightFixes": [{"word": "guzel", "fix": "güzel"}],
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

Each list is derived from one text and is shared under that text's licence, **CC BY-SA 4.0**
(<https://creativecommons.org/licenses/by-sa/4.0/>). The change made to each text is that it was
split into words and counted; verse and sentence order are gone. Attribution and the licence
notice of each text are in `corpora.json` (`attribution`, `licenceUrl`). The licensors do not
endorse this project.
