# Grammar content changes only through Motif

At this time, a grammar's FieldWorks project is changed only by its owner working through Motif, which tests each change on a copy before it is applied. Anyone who finds a mistake reports it as a GitHub issue, with an example or a source that shows the difference. Pull requests are welcome for the site, the tools and the documentation.

## Considered Options

- **Accepting pull requests that edit project files.** Rejected for now: they skip those tests, one project file is about 100 MB, and a reviewer cannot see from the changed lines what happens to the words.

## Consequences

- Somebody must answer the reports, so each grammar names an owner.
- This should be looked at again when speakers or linguists want to maintain a grammar themselves.
- Word lists used only for measuring must not be in a published project (owner decision, 2026-12-18). Motif supports removing texts (`texts/text/delete`, `sillsdev/motif#2653`), so published projects should be cleaned through Motif rather than hand-edited.
