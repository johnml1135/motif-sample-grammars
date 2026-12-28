# The site shows only what is already public

The site is built from files in this repository and from PanGloss's public releases, and from nothing else. The grammars are developed in private folders that also hold test samples, working notes and texts we may not share. A build that cannot read those folders cannot leak them. What new kinds of content are made from is committed here first, where it can be reviewed: quality figures, for example, are computed during publishing from word lists kept in this repository, and computed again only when the grammar, the engine, the word lists or the method has changed.

Sample text in a grammar's language is loaded by the visitor's browser, on request, from an open source that permits it, and is credited there. We do not host it.

## Considered Options

- **Building from the private working folders and filtering.** Rejected: one missed filter publishes private material, and a filter that names a private project reveals it.
- **Copying sample texts into this repository.** Rejected for now: it adds licence duties and stale copies.

## Consequences

- A source website can change, disappear or refuse browser requests, and then its sample text is unavailable.
- When a visitor asks for a sample text, their browser contacts that other website, and the page says so.
