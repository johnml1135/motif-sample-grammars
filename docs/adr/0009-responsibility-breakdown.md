# Responsibility breakdown across PanGloss, fw.md, Motif, Vern and this site

This repository (`pangloss-public-grammars`) is a dumb static presenter and public licence catalogue. Linguistic computation, project reading, document rendering, and grammar authoring belong in lower-level tools, not in `site/` or `tools/`.

## Breakdown

| Layer / Repo | Owns (single source of truth) | Does not own |
|---|---|---|
| **PanGloss** (`sillsdev/PanGloss`) | All deployable linguistic and runtime engine technology: parsing, generation, morphology and phonology models, spelling/checking/suggestions (with projected readings), lexicon lookup/search, templates, LDML/case policy, `.pgpack` format and memory bounds, one-way `.fwdata` → `.fw.md` + link-graph + project-metadata export (`PanGloss#1877`), word-state coverage counting (`PanGloss#1851`), and the generated wire contract + transport-neutral client over `serve` and `pg-wasm`. | Editing `.fwdata`, Proposals/Drafts/Trials, Markdown syntax or rich-text editing, website layout/hosting, or licence policy. |
| **FieldWorks Markdown** (`johnml1135/Fieldworks-Markdown`) | The FWMD specification, published conformance fixtures, `markdown-it-fwmd` parser/renderer/checker (including writing-system resolution, `{.gloss}` 15-row interlinear rendering, marked-link language attributes, safe HTML output, and static-host link/ID hooks), `@fwmd/editor`, and the VS Code FWMD extension API. | Reading `.fwdata`, PanGloss parsing/spelling/lexicon logic, or Motif proposal state. |
| **Motif** (`sillsdev/motif`) | Grammar building and `.fwdata` writes via LibLCM, Proposals/Drafts/Trials, `.fw.md` → Proposal import aligned to `fw.md` fixtures, `project publish` scrubbing and publish reports, and versioned `.fwdata` record conventions agreed with PanGloss. | Re-implementing PanGloss runtime tech (casing, tokenising, coverage), maintaining a forked FWMD dialect, or hosting the public site. |
| **Vern** (`johnml1135/vern`) | VS Code writer/linguist UI and editor plumbing over PanGloss and `fw.md`, workspace additions for Motif to promote, and host-agnostic linguistic UI models (`packages/ui`). | Parsing `.fwdata`/`.fwbackup`, mirrored PanGloss rules, owning `.fw.md` editing, or a second `.pgpack` web demo. |
| **This site** (`pangloss-public-grammars`) | `SOURCES.yaml` provenance and computed `LICENSE` checks (ADR 0004), public-only gating (ADR 0002, ADR 0005), static page templates, CSS/accessibility/responsive layout, browser tab/drawer/hash routing, fetch-error states, and thin glue to PanGloss and `fw.md`. | `.fwdata` XML parsing (in `site/` or `tools/`), phonology/morphology rule derivation, FWMD record splitting or HTML regex sanitizing, word-state coverage counting, custom tokenisers, spell-check batching/deduping, or README scraping. |

## Considered Options

- **Keep adding "for now" workarounds in `site/` and `tools/` when PanGloss or `fw.md` lacks a feature.** Rejected: this already grew `site/` and `tools/` past 10,000 lines with four `.fwdata` XML readers, three internal interlinear renderers, four word tokenisers, and drifting clitic/slot/gloss rules across tabs.

## Consequences

- When a lower layer lacks an interface or has a bug, we open or update an issue there (stating our consumer needs and what site code it lets us delete) and let that repo's lead design the final interface, rather than adding a local shim.
- Existing temporary code in `site/` and `tools/` (XML readers, FWMD regex post-processors, `morph-index.json`, `snapshot.mjs`, duplicated phonology/quality logic) is slated for deletion as PanGloss and `fw.md` ship their replacements.
- Each lead owns their own repository's final API surface; this repository evaluates whether the proposed surface meets its needs.
