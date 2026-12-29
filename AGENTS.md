# AGENTS.md — `pangloss-public-grammars`

Read [GLOSSARY.md](GLOSSARY.md) and [docs/adr/](docs/adr/) before changing code or documentation.

## Responsibility Rule ("Dumb Website")

`pangloss-public-grammars` is a thin static presenter and public licence catalogue (see [ADR 0007](docs/adr/0007-the-site-reads-grammars-through-pangloss.md) and [ADR 0009](docs/adr/0009-responsibility-breakdown.md)). Before adding code to `site/` or `tools/`, run the ownership test:

1. **Data from `.fwdata`, parsing, phonology, spelling, suggestions, lexicon search, word-state quality counts, or `.fwdata` → `.fw.md` export** → file an issue in `sillsdev/PanGloss`. Never parse `.fwdata` XML in JS or Python, never mirror PanGloss rules, and never scrape PanGloss `README.md` or JSON pretty-print indentation.
2. **FWMD parsing, writing-system attributes (spans or links), `{.gloss}` interlinear rendering, link/ID hooks, safe HTML output, or rich-editor input/caret/selection behavior** → file an issue in `johnml1135/Fieldworks-Markdown`. Never regex-post-process rendered FWMD HTML or add Markdown-fence workarounds for missing editor interfaces.
3. **Cleaning private names, notes, or Draft text from published `.fwdata`, tagging provenance, or changing grammar content** → file an issue in `sillsdev/motif` (ADR 0003). Never hand-edit `.fwdata`.
4. **What belongs here:** `SOURCES.yaml` + computed `LICENSE` checks (ADR 0004), public-only gating (ADR 0002, ADR 0005), static page templates, CSS/accessibility/responsive layout, browser tab/drawer/hash routing, fetch-error states, and thin wiring to PanGloss and `fw.md` packages.

**No "for now" copies:** When a lower layer lacks an interface or has a bug, open or update an issue in that repo stating our consumer needs and what site code it lets us delete, let that repo's lead design the final interface, and wait (or omit the feature) instead of adding a local shim.

## Working in this repo

- Site text is plain English for linguists; use the domain terms in [GLOSSARY.md](GLOSSARY.md).
- Tests must not hard-code grammar counts or leak local paths, private repo names, or held-out failing words (counts only).
- Verification: `python tools/check.py`, `uv run -q --no-project --with-requirements requirements.txt python -m pytest -q tests`, `npm test` in `site/`, and headless walkthroughs in `site/walkthroughs/`.
