# Walkthroughs

Headless browser tests of the built site, as a visitor uses it: page, worker, WASM engine, packs
and data files together. They do not test PanGloss's linguistics or the FWMD renderer. `npm test`
does not run them.

## Run them

Build the site first. In `site/`, with a PanGloss release's `pangloss` program in `../.bin/` and its
`web/pg_wasm.js` and `web/pg_wasm_bg.wasm` in `wasm/` (`.github/workflows/pages.yml` names the release):

```sh
export PANGLOSS_VERSION=v0.56.1   # as pages.yml has it
mkdir -p packs snapshots
for g in ceb isl swh tam tur; do
  ../.bin/pangloss import ../grammars/$g/project/*.fwdata --out snapshots/$g.json
  ../.bin/pangloss pack ../grammars/$g/project/*.fwdata --out packs/$g.pgpack --compress
done
npm ci
node build.mjs --out ../_site --packs packs --wasm wasm --snapshots snapshots --pangloss ../.bin/pangloss
```

Then:

```sh
npx playwright install chromium firefox webkit   # once
npm run walkthroughs                              # all, one worker
npm run walkthroughs -- --project=chromium        # one browser
npm run walkthroughs -- 4-scratchpad              # one file
npm run walkthroughs -- -g "phone screen"         # by name
```

`SITE_TEST_DIR` names a built site other than `../_site`. A failure leaves a screenshot and a trace
in `walkthroughs/results/`; open the trace with `npx playwright show-trace <trace.zip>`. In CI that
folder is the run's artifact `walkthrough-results-<part>`.

## What each one covers

| File | Story |
|---|---|
| `1-links` | From the home page to a grammar and to PanGloss; no dead link or missing anchor anywhere. External links are listed in the report, not fetched. |
| `2-tabs-and-deep-links` | Every tab of every grammar; shared addresses; back and forward. |
| `3-try-a-word` | A known word, an impossible one, a morpheme's drawer, the rule trace. |
| `4-scratchpad` | Marked words, suggestions, replacing, cards by mouse, keyboard and touch, Interlinear, samples, Clear. |
| `5-large-grammar` | A grammar over the size limit asks first, loads, and keeps the keyboard where it was. |
| `6-guide-lexicon-phonology` | Guide links, lexicon search, Phonology, Quality, licence and README. |
| `10-guide-words` | A marked word in the Guide opens its card by mouse, touch and keyboard; the card's entry link and the way back; a link to another section and Back. No grammar has a closed section yet, so that is left to `npm test`. |
| `7-when-things-fail` | Missing pack, engine or data file, and a pack the engine refuses. |
| `8-keyboard-and-accessibility` | The keyboard alone, and axe on every tab. |
| `9-every-control` | Every control at four screen sizes (`support/viewports.mjs`): visible, on screen, on top, named; a click does something. No sideways scroll. |

Chromium runs everything; Firefox and WebKit run files 3, 4, 5 and 10.

`9-every-control` finds controls itself, so a new button needs no entry anywhere. It checks every
control on every tab of every grammar, and on the smallest grammar clicks the first, middle and last
of each repeated kind, tab by tab, and in the drawer, cards, suggestions, Interlinear and phoneme
details. Its exceptions are short commented lists in `support/controls.mjs`.

On the Guide and Issues it also checks that the contents list does not lie over the text, and, where
the list folds, checks it unfolded.

A known fault is marked `test.fail` with its reason; remove the mark when the test reports that it
passed unexpectedly.

## Add one

- Import `test` and `expect` from `./support/walk.mjs`. Any console error, page error or failed
  request then fails the test. If you break something on purpose, say what follows with
  `trouble.expect(/pattern/)`.
- Take words, glosses and counts from the built data (`support/site.mjs`). Grammars change weekly.
- Wait for a condition, never for a time.
- Anything that depends on how the Scratchpad shows its text goes in `pages/scratchpad.mjs`.

## In CI

`pages.yml` builds the site and `walkthroughs.yml` runs them on it in parallel parts; only a site
that passes is published. `site.yml` does the same on pull requests, without publishing. The parts
are listed in `parts.mjs` (run one with `node walkthroughs/parts.mjs phone-clicks`): the stories,
each screen size's controls and its clicks, and Firefox with WebKit. All run on every pull request,
since side by side the other browsers add no time. The build job fails if a walkthrough is in no
part, or in two.
A test is retried once; one that needed it is named in the run summary.

A pull request has no measured quality results, so `site.yml` builds with invented ones
(`support/invent-quality.mjs`); the publishing build never takes them. To publish while the
walkthroughs are wrong or cannot pass, start `pages.yml` by hand with
`publish_without_walkthroughs` ticked and a `reason`.
