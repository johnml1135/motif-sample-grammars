// A made-up grammar in the shape of a PanGloss snapshot.
import fs from 'node:fs';

const fr = (form) => [{ ws: 'fr', form }];
const allomorph = (guid, morphType, form, more = {}) => ({ guid, morphType, forms: form ? [{ ws: 'xx', form }] : [], ...more });
const entry = (guid, allomorphs, msa, gloss) => ({
  guid,
  lexemeMorphType: allomorphs.at(-1).morphType,
  allomorphs,
  msas: [msa],
  senses: [{ guid: `${guid}-sense`, gloss: [{ ws: 'de', form: 'anders' }, ...fr(gloss)] }],
});

export function madeUpSnapshot() {
  return {
    schema: 'pangloss.snapshot',
    schemaVersion: 4,
    project: { vernacularWritingSystems: ['xx'], analysisWritingSystems: ['fr'] },
    featureSystems: {
      morphosyntactic: { closedFeatures: [{ guid: 'f-num', name: 'number', abbreviation: 'num', values: [{ guid: 'v-pl', name: 'plural', abbreviation: 'pl' }] }] },
    },
    phonology: { phonemes: [], naturalClasses: [], rules: [], environments: [{ guid: 'env-1', name: '', representation: '/ _ #' }] },
    morphology: {
      partsOfSpeech: [
        {
          guid: 'p-noun',
          name: 'noun',
          abbreviation: 'n',
          affixSlots: [{ guid: 's-plural', name: 'Plural', optional: true }],
          affixTemplates: [{ guid: 't-noun', name: 'Noun', disabled: false, suffixSlots: ['s-plural'], isFinal: true }],
          inflectionClasses: [{ guid: 'c-strong', name: 'Strong', children: [{ guid: 'c-umlaut', name: 'Strong, umlaut' }] }],
          stemNames: [{ guid: 'n-plural', name: 'Plural stem', regions: [{ values: [{ feature: 'f-num', value: { kind: 'closed', value: 'v-pl' } }] }] }],
          children: [{ guid: 'p-proper', name: 'proper noun' }],
        },
      ],
      compoundRules: [{ kind: 'exocentric', guid: 'r-compound', name: '', disabled: false, left: { partOfSpeech: 'p-noun' }, right: {}, to: { partOfSpeech: 'p-noun' } }],
      adhocProhibitions: [{ kind: 'morpheme', guid: 'r-adhoc', disabled: false, primary: 'm-suffix', others: ['m-suffix'], adjacency: 'adjacentToLeft' }],
      exceptionFeatures: [{ guid: 'x-exception', name: 'no softening', abbreviation: '' }],
    },
    lexicon: {
      entries: [
        entry('e-stem', [allomorph('a-alt', 'stem', 'mot', { environments: ['env-1'] }), allomorph('a-stem', 'stem', 'mota')], { kind: 'stem', guid: 'm-stem', part_of_speech: 'p-noun' }, 'maison'),
        entry('e-suffix', [allomorph('a-suffix', 'suffix', 'ku')], { kind: 'inflectional', guid: 'm-suffix', part_of_speech: 'p-noun', slots: ['s-plural'] }, 'PL'),
        entry('e-phrase', [allomorph('a-phrase', 'phrase', 'mota mota')], { kind: 'stem', guid: 'm-phrase' }, 'maisons'),
        entry('e-process', [allomorph('a-process', 'stem', 'ra', { process: { input: [], output: [] } })], { kind: 'stem', guid: 'm-process' }, 'encore'),
      ],
    },
  };
}

/** Write it the way `pangloss import` does, pretty-printed with a two-space indent. */
export function writeSnapshot(file, snapshot) {
  fs.writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  return file;
}
