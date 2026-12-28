# The licence is computed from the copied sources

Each grammar lists every source, its licence, and whether anything was copied from it. The grammar's own licence is computed from the copied sources alone, and the check fails when the declared licence differs. Sources whose terms forbid commercial use or changes are refused, and so is any licence the check does not recognise. We build only grammars that can be published.

## Considered Options

- **One licence for the whole repository.** Rejected: a grammar built on GPL or CC BY-SA material cannot be offered on looser terms, and the strictest licence would burden every other grammar.
- **Choosing each licence by hand.** Rejected: mistakes would be found only after publication.

## Consequences

- Good sources with restrictive terms are left out, even for private use in building a grammar.
- The check trusts the source list. It cannot tell that an entry has no recorded source, so such entries are counted and stated openly in the grammar's README.
