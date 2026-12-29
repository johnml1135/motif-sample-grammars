# PanGloss Public Grammars

Openly licensed grammars, and the website that shows what they contain and how they are made.

## Language

### Grammars

**Grammar**:
One language's FieldWorks project together with its **Guide**, its source list and its licence.
_Avoid_: sample grammar, lane, project (for the whole)

**Guide**:
The written explanation of a **Grammar**'s rules and decisions, kept inside its FieldWorks project.
_Avoid_: documentation, manual

**Entry**:
One item in a **Grammar**'s lexicon: a root, a stem, an affix or a listed form.
_Avoid_: word, record

**Issue**:
A piece of work still to be done on a **Grammar**, kept inside its FieldWorks project as part of the plan for its future.
_Avoid_: GitHub issue (say **Report**), ticket, backlog item

**Text**:
A piece of writing in a **Grammar**'s language, or a list of its words, kept in its FieldWorks project as a text. It is either to be read on the site or kept as evidence. The **Guide** and **Issues** are not Texts.
_Avoid_: document, sample

**Report**:
A mistake or question about a **Grammar** sent in from outside, with an example or source that shows the difference.
_Avoid_: Issue

### Sources

**Copied source**:
A source from which material was taken into a **Grammar**. It affects the grammar's licence.

**Consulted source**:
A source that was read or cited, with nothing taken from it. It never affects the licence.
_Avoid_: reference

### Publishing

**Release**:
A fixed, tagged copy of one **Grammar** that other programs can rely on.
_Avoid_: version (for whatever is on the site)

**Pack**:
A **Grammar** prepared for the PanGloss engine to load.
_Avoid_: grammar file, bundle

**Status**:
How far a **Grammar** has been checked by people: Demo, Reviewed or Maintained.

**Demo**:
The **Status** of a **Grammar** that is AI-generated and has had no native speaker review.

**Reviewed**:
The **Status** of a **Grammar** of which a named speaker or linguist has checked a stated part.

**Maintained**:
The **Status** of a **Grammar** whose **Owner** looks after it and answers **Reports**.

**Owner**:
The person or group responsible for a **Grammar**.
_Avoid_: author, lead

### Quality

**Coverage**:
The share of words in a stated text or word list for which a **Grammar** gives at least one analysis. It says nothing about whether the analysis is right.
_Avoid_: accuracy, score

**Accuracy**:
The share of analyses, in a stated sample, that a person or a trusted reference judges right.
_Avoid_: coverage

**Not recognised**:
Said of a word for which a **Grammar** gives no analysis. The word may still be correct.
_Avoid_: misspelled, wrong

**Held-out set**:
A text of one domain that was not used to build a **Grammar** and that whoever builds it does not read. It is measured as the grammar is and again with **Added stems**.
_Avoid_: test set, measuring text, blind text

**Added stem**:
A dictionary stem that a **Grammar** lacks, listed for one **Held-out set** and loaded only to measure it a second time. It shows how much of the gap is missing dictionary entries. It is not part of the grammar.
_Avoid_: guessed root, new entry

**Spelling fix**:
The one change of capital letters, look-alike letters or accents that turns a word into one a **Grammar** parses; a change of accents is one only once a judge confirms it. It counts only in the figures of a **Held-out set**.
_Avoid_: correction, suggestion

**Grammar gap**:
A word of a **Held-out set** that a judge says fails because of the **Grammar**'s rules, not for want of a stem.
_Avoid_: bug, miss

**Non-word**:
A string made for testing by altering a real word, and not found in our word lists. A few may still be real words that nobody has checked. The share of non-words a **Grammar** accepts is reported beside its **Coverage**, because accepting everything would also give high coverage.
_Avoid_: garbage, typo

**Grade**:
A letter for a measured share: A from 99%, B from 95%, C from 90%, D from 80%, and Unusable below that. It is always shown with the figure it stands for.
_Avoid_: score, rating
