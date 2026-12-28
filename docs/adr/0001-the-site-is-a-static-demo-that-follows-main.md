# The site is a static demo that follows main

The website shows how the whole system works and what each grammar contains, so that linguists can judge whether to build a grammar for their own language. It is a set of static pages with no server or accounts: the parser runs on the visitor's device, and nothing they type is uploaded or saved. It shows each grammar as it stands on main, because a demo of fast-moving work should show the current work.

## Considered Options

- **A hosted service with saved documents.** Rejected: it would have to be run, paid for and secured, and people who need a daily tool have other programs built on the same engine.
- **Showing only tagged releases.** Rejected: most grammars change weekly and have no release yet. A tagged release remains the fixed copy that other programs pin.

## Consequences

- Every merge to main changes the public site, so each page states the date and commit it was built from.
- Some work is bounded by a visitor's browser: a grammar too large for the browser build has no live parser until the engine can load it.
