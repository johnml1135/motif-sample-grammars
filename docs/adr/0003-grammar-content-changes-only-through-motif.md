# Grammar content changes only through Motif

At this time, a grammar's FieldWorks project is changed only by its owner working through Motif, which tests each change on a copy before it is applied. Anyone who finds a mistake reports it as a GitHub issue, with an example or a source that shows the difference. Pull requests are welcome for the site, the tools and the documentation.

## Considered Options

- **Accepting pull requests that edit project files.** Rejected for now: they skip those tests, one project file is about 100 MB, and a reviewer cannot see from the changed lines what happens to the words.

## Consequences

- Somebody must answer the reports, so each grammar names an owner.
- This should be looked at again when speakers or linguists want to maintain a grammar themselves.
- One exception, for now: word lists used only for measuring must not be in a published project (owner decision, 2026-12-18), and Motif cannot delete a text yet (sillsdev/motif#1904). Until it can, a script takes them out, and a comparison of every object shows that nothing else changed.
