# Quality figures

The site shows, for each grammar, how many words of some published texts the grammar can analyse,
and how many made-up non-words it accepts. It is **coverage, not accuracy**: a word counts when
the grammar gives it at least one analysis, which may be wrong.

- `corpora.json`: every text, its pin, sha256, licence, attribution, and whether it counts as
  New Testament (`nt`) or other text (`other`).
- `wordlists/`: each text's words and their counts. No running text is stored.
- `../tools/wordlists.py`: made the lists. Run it only when a source or its pin changes.
- `../tools/quality.py`: measures one grammar. The Pages workflow runs it and keeps the result
  until the grammar, the PanGloss version, the word lists, the added stems and judged words, or the
  script change.

The grade is based on running words (`GRADE_BASIS` in `../site/lib/quality.mjs`); the site shows
distinct words too. `notes` in `corpora.json` holds known limits of one language's figures.

How a text stands to a grammar (built from it, consulted, held out, or not listed) is read from
the grammar's `SOURCES.yaml`. Text the grammar was built from gets no grade.

## Held-out texts and added stems

A held-out text is one that the people building the grammar have not read. For it the site shows a
pair, **parses / parses with added stems**: the share of words the grammar parses as it is, then
with a list of stems missing from its dictionary loaded. The first figure is graded; the second
shows how well the rules work when the dictionary is not the limit. A grammar with no held-out
text shows neither.

The people building a grammar may not read its held-out text or its list. If they do, the text is
no longer held out. Failing words are never printed or published, only counted.

The word list is used as it is, not cleaned, so it holds words with hyphens and foreign letters.
**Every word is in the total of both figures unless `<id>.judged.json` lists it as not valid, with a
reason.** A word the engine skips or ignores (letters the grammar cannot spell, a wrong or another
script) is valid and not parsed. The result counts these words as `skipped`; no word is dropped.

Each held-out text has:

1. An entry in `corpora.json` with `"group": "heldout"` and its word list in `wordlists/`, made
   like any other. It is left out of every other figure.
2. `added-stems/<id>.roots.json`: the stems, as a PanGloss LexiconDocument (`schemaVersion` 2,
   the file `pangloss batch --lexicon` loads). See
   [PanGloss's format](https://github.com/sillsdev/PanGloss/blob/v0.56.0/docs/formats/serve-protocol.md#op-lexicon-replace-the-sessions-added-stems).
3. `added-stems/<id>.judged.json`, only if some words are judged not valid: who judged (`"AI"` or
   a named person) and, for each word, why. These words leave the denominator of both figures.

```json
{"judgedBy": "AI", "notValid": [{"word": "mtooto", "reason": "typing error for mtoto"}]}
```

### What goes in the list

- A stem is a real stem, never a whole inflected form. The grammar's rules must do the rest.
- A compound or derived word whose parts are all in the grammar does not go in the list. It stays
  a failure, because the rules should have built it.
- Write a stem as the grammar spells it, without the affixes the rules add. PanGloss refuses a
  capital letter unless the grammar has it, so write names in lowercase: words are tried as
  written and then in lowercase.
- An added stem has one form. An irregular word can need two or three entries.
- A name is a stem whose class has the grammar's part of speech for proper nouns, if it has one.

### Writing the list

```json
{
 "schemaVersion": 2,
 "grammarName": "<grammarName from inventory>",
 "sourceGrammarFingerprint": "",
 "glossLanguage": "en",
 "signatures": [<rows of stemClasses, without "info" and "properNoun">],
 "entries": [
  {"id": "pgl_BwcHBwcHBwcHBwcHBwcHBw", "stem": "pani", "gloss": "water",
   "signatures": ["<id of the row in signatures>"],
   "dateCreated": "2026-12-28 09:00:00.000", "dateModified": "2026-12-28 09:00:00.000",
   "authority": "supplied", "state": "active"}
 ]
}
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
is now. A class id stays while the grammar keeps that part of speech, class and features.
Measuring fails, and names the entries, when PanGloss cannot use one (a letter the grammar lacks,
a class it no longer has) or when a row's part of speech differs from the grammar's.

**Stems added counts words, not entries.** Entries with the same gloss and part of speech are the
forms of one word, so give every form of a word the same gloss, and give different words different
glosses ("bank (river)", "bank (money)"). An entry with an empty gloss counts alone. The format
has no field for the list's author.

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
