# pangloss-public-grammars

Open public grammars for PanGloss, built with Motif from openly licensed sources. Each grammar has its own data licence, provenance and release. vern pins a release by tag and checks its sha256.

## Documentation

**The documentation is at <https://johnml1135.github.io/pangloss-public-grammars/>.** It explains how the grammars work and how to build one for your language, and lets you try each grammar in your browser. It is a tech demo and changes rapidly.

| Grammar | Grammar Guide | How well it does | Sources and licence |
| --- | --- | --- | --- |
| [Cebuano](https://johnml1135.github.io/pangloss-public-grammars/ceb/) | [Guide](https://johnml1135.github.io/pangloss-public-grammars/ceb/#guide) | [Quality](https://johnml1135.github.io/pangloss-public-grammars/ceb/#quality) | [README](grammars/ceb/README.md) |
| [Icelandic](https://johnml1135.github.io/pangloss-public-grammars/isl/) | [Guide](https://johnml1135.github.io/pangloss-public-grammars/isl/#guide) | [Quality](https://johnml1135.github.io/pangloss-public-grammars/isl/#quality) | [README](grammars/isl/README.md) |
| [Swahili](https://johnml1135.github.io/pangloss-public-grammars/swh/) | [Guide](https://johnml1135.github.io/pangloss-public-grammars/swh/#guide) | [Quality](https://johnml1135.github.io/pangloss-public-grammars/swh/#quality) | [README](grammars/swh/README.md) |
| [Tamil](https://johnml1135.github.io/pangloss-public-grammars/tam/) | [Guide](https://johnml1135.github.io/pangloss-public-grammars/tam/#guide) | [Quality](https://johnml1135.github.io/pangloss-public-grammars/tam/#quality) | [README](grammars/tam/README.md) |
| [Turkish](https://johnml1135.github.io/pangloss-public-grammars/tur/) | [Guide](https://johnml1135.github.io/pangloss-public-grammars/tur/#guide) | [Quality](https://johnml1135.github.io/pangloss-public-grammars/tur/#quality) | [README](grammars/tur/README.md) |

In this repository: [what a good grammar page shows](docs/good-page.md), [how quality is measured](quality/README.md), [decisions](docs/adr/) and [terms](GLOSSARY.md).

## Layout

```
grammars/<lang>/
  project/       the FieldWorks project
  guide/         the Grammar Guide export
  SOURCES.yaml   every source: name, URL, SPDX licence, use (copied|consulted), what was copied; status and owner
  README.md      generated from SOURCES.yaml; never edited by hand
  LICENSE        full text of the outgoing licence
```

SOURCES.yaml states the grammar's `status` (Demo, Reviewed or Maintained; see `GLOSSARY.md`) and its `owner`, a GitHub name that the site shows as Maintainer. CI requires both.

SOURCES.yaml also lists every Text in the project under `texts`. CI fails on a Text that is not listed.

```yaml
texts:
  - guid: 00000000-0000-0000-0000-000000000000   # guid of the Text
    title: A short story                          # its name in the project
    purpose: read                                 # read: to be shown on the site; evidence: never shown
    source: Example wiki                          # a source with use: copied; required for read
```

A `read` text must not be one of the held-out sets in [quality/corpora.json](quality/corpora.json).

`<lang>` equals `language.code` in SOURCES.yaml. `project/` and `guide/` must be non-empty and LICENSE must be the full licence text. `grammars/_example/` is a placeholder (marked by a `.example` file, which skips those content checks) that CI exercises; it holds no real grammar and release refuses it.

## Licence rule

Only sources with `use: copied` count. Consulted sources are cited and never affect the outgoing licence.

| Copied sources | Outgoing licence |
| --- | --- |
| only permissive (CC0, CC BY, MIT, Apache-2.0, public domain, ...) | CC BY 4.0 |
| any CC BY-SA | CC BY-SA 4.0 |
| any GPL | GPL-3.0 |
| any NC, restricted, unknown or unrecognised licence | CI fails |

`outgoing_licence` in SOURCES.yaml must equal the computed value. The lists are in `tools/licence.py`; SPDX ids match exactly, and an unlisted id counts as restricted until added there. Fail closed (no one-way path): AGPL, GPL-2.0-only, LGPL, GFDL, and CC-BY-SA-3.0 together with any GPL source. CC-BY-SA-3.0 alone gives CC BY-SA 4.0; GPL-2.0-or-later gives GPL-3.0. NLOD-2.0 counts as permissive, pending owner confirmation.

## Tools

```
pip install -r requirements.txt
python tools/check.py            # schema, licence rule, README up to date, LICENSE names the licence
python tools/check.py --write    # regenerate READMEs
python -m pytest -q
python tools/release.py <tag> dist   # build the release assets locally
```

To build the site locally (`node build.mjs` in `site/`), first run `pangloss import grammars/<lang>/project/<lang>.fwdata --out site/snapshots/<lang>.json` for each grammar. Add `--pangloss <program>` (with the packs) and the Guide and issues show what PanGloss reads for each word marked as the language; without it the words are plain.

The site's coverage figures come from `tools/quality.py` and the word lists in [quality/](quality/README.md).

Schema: `schema/sources.schema.json`.

## Releases

Push a tag `<lang>-v<semver>` (for example `swh-v0.1.0`). The release workflow runs the checks, then publishes `<tag>.zip` (the contents of `grammars/<lang>/` under `<lang>/`, with fixed timestamps so the zip is usually reproducible) and `<tag>.zip.sha256` (sha256sum format) as release assets. A tag releases only if its commit is on main. vern pins the published `.sha256`, never a rebuilt zip (zip bytes can depend on the zlib build). The workflow can also be run by hand (`workflow_dispatch`) with a tag name for a dry run that uploads the assets as a workflow artifact and creates no release.

## Adding a grammar

Copy `grammars/_example/`, fill in SOURCES.yaml, run `python tools/check.py --write`, put the full licence text in LICENSE, open a PR.

## Decisions and terms

Why things are done this way: [`docs/adr/`](docs/adr/). What the terms mean: [`GLOSSARY.md`](GLOSSARY.md).
