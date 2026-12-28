# Quality figures

The site shows, for each grammar, how many words of some published texts the grammar can analyse,
and how many made-up non-words it accepts. It is **coverage, not accuracy**: a word counts when
the grammar gives it at least one analysis, which may be wrong.

- `corpora.json`: every text, its pin, sha256, licence, attribution, and whether it counts as
  New Testament (`nt`) or other text (`other`).
- `wordlists/`: each text's words and their counts. No running text is stored.
- `../tools/wordlists.py`: made the lists. Run it only when a source or its pin changes.
- `../tools/quality.py`: measures one grammar. The Pages workflow runs it and keeps the result
  until the grammar, the PanGloss version, the word lists or the script change.

The grade is based on running words (`GRADE_BASIS` in `../site/lib/quality.mjs`); the site shows
distinct words too. `notes` in `corpora.json` holds known limits of one language's figures.

How a text stands to a grammar (built from it, consulted, held out, or not listed) is read from
the grammar's `SOURCES.yaml`. Text the grammar was built from gets no grade.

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
