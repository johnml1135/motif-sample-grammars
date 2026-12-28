// What the Rules, Lexicon and object drawer show, taken from PanGloss's reading of the grammar.
// Nothing here opens a FieldWorks file.

// The snapshot's morph types, by the names FieldWorks gives them.
const MORPH_TYPES = {
  stem: 'stem',
  boundStem: 'bound stem',
  root: 'root',
  boundRoot: 'bound root',
  prefix: 'prefix',
  suffix: 'suffix',
  infix: 'infix',
  circumfix: 'circumfix',
  proclitic: 'proclitic',
  enclitic: 'enclitic',
  clitic: 'clitic',
  particle: 'particle',
  phrase: 'phrase',
  discontigPhrase: 'discontiguous phrase',
  prefixingInterfix: 'prefixing interfix',
  infixingInterfix: 'infixing interfix',
  suffixingInterfix: 'suffixing interfix',
  simulfix: 'simulfix',
  suprafix: 'suprafix',
};

const AFFIX_MORPH_TYPES = new Set([
  'prefix',
  'suffix',
  'infix',
  'circumfix',
  'simulfix',
  'suprafix',
  'prefixing interfix',
  'suffixing interfix',
  'infixing interfix',
]);

// These are not affixes, but each still gets its own detail card.
const OTHER_CARD_MORPH_TYPES = new Set([
  'proclitic',
  'enclitic',
  'bound stem',
  'bound root',
  'discontiguous phrase',
  'phrase',
]);

export const isAffixType = (morphType) => AFFIX_MORPH_TYPES.has(morphType);
export const hasOwnCard = (morphType) => isAffixType(morphType) || OTHER_CARD_MORPH_TYPES.has(morphType);

const ADJACENCY_LABELS = {
  anywhere: 'anywhere',
  somewhereToLeft: 'somewhere to left',
  somewhereToRight: 'somewhere to right',
  adjacentToLeft: 'adjacent to left',
  adjacentToRight: 'adjacent to right',
};

const MSA_KINDS = { stem: 'stem', inflectional: 'inflaff', derivational: 'derivaff', unclassified: 'unclassifiedaff' };

const pick = (forms, preferred) => {
  for (const ws of preferred) {
    const hit = forms?.find((f) => f.ws === ws && f.form);
    if (hit) return hit.form.trim();
  }
  return forms?.find((f) => f.form)?.form.trim() ?? '';
};

const byPosThenName = (a, b) => a.pos.localeCompare(b.pos) || a.name.localeCompare(b.name);

// Shown as the headword when PanGloss read no lexeme form, so that no alternate passes for it.
const NO_LEXEME_FORM = '(no lexeme form)';

/**
 * A process affix in words: what it matches and what it makes of it, as in "X → X-X". Sounds in
 * [ ] are a natural class and X is any stretch of sounds; two or more stretches are numbered.
 */
function describeProcess({ input = [], output = [] }, { classes, phonemes }) {
  const variables = input.filter((part) => part.kind === 'variable');
  const label = (part) => {
    if (part?.kind === 'naturalClass') return `[${classes.get(part.natural_class) || '?'}]`;
    if (part?.kind === 'segment') return phonemes.get(part.phoneme) || '?';
    if (part?.kind !== 'variable') return '?';
    return variables.length > 1 ? `X${variables.indexOf(part) + 1}` : 'X';
  };
  const made = output.map((o) => {
    if (o.kind === 'insertSegments') return o.text;
    return o.kind === 'copyFromInput' ? label(input[o.part - 1]) : '?';
  });
  return `${input.map(label).join('') || '∅'} → ${made.join('') || '∅'}`;
}

/** Keep of one entry only what the site shows. */
function slimEntry(raw, vernWs, analWs, sounds) {
  const allomorphs = (raw.allomorphs || []).map((a) => ({
    guid: a.guid,
    form: pick(a.forms, vernWs),
    morphType: MORPH_TYPES[a.morphType] || a.morphType || 'stem',
    process: a.process ? describeProcess(a.process, sounds) : '',
    environments: a.environments || [],
  }));
  return {
    guid: raw.guid,
    allomorphs,
    msas: (raw.msas || []).map((m) => ({ guid: m.guid, kind: m.kind, pos: m.part_of_speech || '', slots: m.slots || [] })),
    senses: (raw.senses || []).map((s) => s.guid),
    variantOf: (raw.entryRefs || []).filter((r) => r.kind === 'variant').flatMap((r) => r.component_lexemes || []),
    // Subsenses are listed among the senses and often repeat a gloss: each is shown once.
    glosses: [...new Set((raw.senses || []).map((s) => pick(s.gloss, analWs)).filter(Boolean))],
  };
}

/** Every part of speech with the things it owns, and every inflection class with its owner. */
function flattenPartsOfSpeech(roots) {
  const all = [];
  const classes = [];
  const walkClasses = (nodes, pos) => {
    for (const c of nodes || []) {
      classes.push({ ...c, posGuid: pos });
      walkClasses(c.children, pos);
    }
  };
  const walk = (nodes) => {
    for (const p of nodes || []) {
      all.push(p);
      walkClasses(p.inflectionClasses, p.guid);
      walk(p.children);
    }
  };
  walk(roots);
  return { all, classes };
}

/**
 * The site's data for one grammar. `snapshot` holds the parts before the lexicon (snapshot.mjs),
 * `rawEntries` yields its lexicon entries, and `referencedGuids` are the objects the Guide and the
 * open issues link to, which get a card even when nothing else would give them one. Phonological
 * cards come from phonology-html.mjs. `lexicon` is the object readEntries fills.
 */
export async function buildGrammar(snapshot, rawEntries, referencedGuids = [], lexicon = {}) {
  const referenced = new Set(referencedGuids);
  const vernWs = snapshot.project?.vernacularWritingSystems || [];
  const analWs = snapshot.project?.analysisWritingSystems || [];
  const preferAnal = [...analWs, 'en'];
  const morphology = snapshot.morphology || {};
  const descriptions = morphology.descriptions || {};

  const sounds = {
    classes: new Map((snapshot.phonology?.naturalClasses || []).map((c) => [c.guid, c.name || c.display_name])),
    phonemes: new Map((snapshot.phonology?.phonemes || []).map((p) => [p.guid, pick(p.representations, vernWs) || p.name])),
  };
  const entries = new Map();
  const senseOwners = new Map();
  const allomorphs = new Map();
  const msas = new Map();
  for await (const raw of rawEntries) {
    const e = slimEntry(raw, vernWs, preferAnal, sounds);
    entries.set(e.guid, e);
    for (const sense of e.senses) senseOwners.set(sense, e.guid);
    for (const a of e.allomorphs) allomorphs.set(a.guid, { ...a, entry: e.guid });
    for (const m of e.msas) msas.set(m.guid, { ...m, entry: e.guid });
  }

  const { all: parts, classes } = flattenPartsOfSpeech(morphology.partsOfSpeech);
  const posById = new Map(parts.map((p) => [p.guid, p]));
  const posLabel = (guid) => posById.get(guid)?.name || posById.get(guid)?.abbreviation || '';
  const posAbbr = (guid) => posById.get(guid)?.abbreviation || posById.get(guid)?.name || '';

  const slots = new Map(parts.flatMap((p) => p.affixSlots || []).map((s) => [s.guid, s]));
  const slotName = (guid) => slots.get(guid)?.name || '';
  const environments = new Map((snapshot.phonology?.environments || []).map((e) => [e.guid, e]));
  const envPatterns = (ids) => ids.map((id) => environments.get(id)?.representation).filter(Boolean).join(', ');

  const features = snapshot.featureSystems?.morphosyntactic?.closedFeatures || [];
  const featureById = new Map(features.map((f) => [f.guid, f]));
  const valueById = new Map(features.flatMap((f) => f.values || []).map((v) => [v.guid, v]));
  const shortName = (o) => o?.abbreviation || o?.name || '';
  const featureText = (structure) =>
    (structure?.values || [])
      .filter((v) => v.value?.kind === 'closed')
      .map((v) => {
        const feature = shortName(featureById.get(v.feature));
        const value = shortName(valueById.get(v.value.value));
        return feature && value ? `${feature}=${value}` : value;
      })
      .filter(Boolean)
      .join(', ');

  // PanGloss lists the alternate forms first and the lexeme form, when it read one, last.
  const noLexemeForm = (e) => Boolean(lexicon.missingLexemeForms?.has(e.guid));
  const alternatesOf = (e) => (noLexemeForm(e) ? e.allomorphs : e.allomorphs.slice(0, -1));

  const formOf = (e) => {
    if (noLexemeForm(e)) return NO_LEXEME_FORM;
    const lexeme = e.allomorphs.at(-1);
    if (lexeme?.form) return lexeme.form;
    return lexeme?.process ? `process: ${lexeme.process}` : '(unnamed)';
  };
  // The entries a variant with no gloss of its own stands for; a component may be a sense.
  const mainEntries = (e) =>
    e.glosses.length
      ? []
      : [...new Set(e.variantOf.map((id) => (entries.has(id) ? id : senseOwners.get(id))).filter(Boolean))].map(
          (id) => entries.get(id),
        );

  const summarize = (e) => {
    const posIds = [...new Set(e.msas.map((m) => m.pos).filter(Boolean))];
    // Without a lexeme form this is an alternate's type, which is also what PanGloss takes.
    const morphType = e.allomorphs.at(-1)?.morphType || 'stem';
    const mains = mainEntries(e);
    return {
      form: formOf(e),
      // A variant with a sense of its own shows that sense's gloss, empty as it may be.
      gloss: e.glosses[0] || (!e.senses.length && mains.length ? `variant of ${mains.map(formOf).join(', ')}` : ''),
      mains,
      allGlosses: e.glosses,
      pos: posIds.map(posLabel).filter(Boolean).join(', '),
      posAbbr: posIds.map(posAbbr).filter(Boolean).join(', '),
      morphType,
      isAffix: isAffixType(morphType),
      ownCard: hasOwnCard(morphType),
    };
  };
  const summaryOf = (entryGuid) => (entries.has(entryGuid) ? summarize(entries.get(entryGuid)) : null);

  const templates = parts
    .flatMap((p) =>
      (p.affixTemplates || []).map((t) => {
        const resolve = (ids) =>
          (ids || [])
            .filter((id) => slots.has(id))
            .map((id) => ({ guid: id, name: slotName(id) || 'slot', optional: Boolean(slots.get(id).optional) }));
        return {
          guid: t.guid,
          name: t.name || 'Template',
          description: '',
          pos: posLabel(p.guid),
          posGuid: p.guid,
          final: Boolean(t.isFinal),
          disabled: Boolean(t.disabled),
          prefixSlots: resolve(t.prefixSlots),
          suffixSlots: resolve(t.suffixSlots),
        };
      }),
    )
    .sort(byPosThenName);

  const inflClasses = classes
    .map((c) => ({
      guid: c.guid,
      name: c.name || c.abbreviation || 'Class',
      abbreviation: c.abbreviation || '',
      description: descriptions[c.guid] || '',
      pos: posLabel(c.posGuid),
      posGuid: c.posGuid,
    }))
    .sort(byPosThenName);

  const member = (guid) => {
    const msa = msas.get(guid);
    const allomorph = allomorphs.get(guid);
    const owner = summaryOf(msa?.entry ?? allomorph?.entry);
    if (msa) return { guid: msa.entry, label: owner.form, gloss: owner.gloss, kind: 'msa' };
    if (allomorph) return { guid, label: allomorph.form || owner.form, gloss: owner.gloss, kind: 'allomorph' };
    return { guid, label: String(guid).slice(0, 8), gloss: '', kind: 'ref' };
  };
  const adHocRules = (morphology.adhocProhibitions || []).map((r) => ({
    guid: r.guid,
    kind: r.kind,
    adjacency: ADJACENCY_LABELS[r.adjacency] || r.adjacency,
    disabled: Boolean(r.disabled),
    first: member(r.primary),
    rest: (r.others || []).map(member),
  }));

  const stemNames = parts
    .flatMap((p) =>
      (p.stemNames || []).map((s) => ({
        guid: s.guid,
        name: s.name || 'Stem name',
        pos: posLabel(p.guid),
        regions: (s.regions || []).map(featureText).filter(Boolean),
      })),
    )
    .sort(byPosThenName);

  const compounds = (morphology.compoundRules || []).map((c) => {
    const exocentric = c.kind === 'exocentric';
    const left = posLabel(c.left?.partOfSpeech);
    const right = posLabel(c.right?.partOfSpeech);
    return {
      guid: c.guid,
      kind: c.kind,
      name: c.name || `${left || '?'} + ${right || '?'}`,
      description: '',
      headLast: Boolean(c.head_last),
      disabled: Boolean(c.disabled),
      leftPos: left,
      rightPos: right,
      resultPos: posLabel((exocentric ? c.to : c.overriding)?.partOfSpeech),
    };
  });

  const partsOfSpeech = parts
    .map((p) => ({
      guid: p.guid,
      name: p.name || p.abbreviation || 'POS',
      abbreviation: p.abbreviation || '',
      templateCount: p.affixTemplates?.length || 0,
      inflClassCount: p.inflectionClasses?.length || 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // lexicon.json, and morph-index.json which turns the engine's form and MSA guids into entries.
  const rows = [];
  const morphForms = {};
  const morphMsas = {};
  let affixCount = 0;
  for (const e of entries.values()) {
    const sum = summarize(e);
    if (sum.isAffix) affixCount++;
    rows.push([e.guid, sum.form, sum.gloss, sum.posAbbr || sum.pos, sum.morphType]);
    for (const a of e.allomorphs) morphForms[a.guid] = a.form && a.form !== sum.form ? [e.guid, a.form] : e.guid;
    for (const m of e.msas) {
      morphMsas[m.guid] = [posAbbr(m.pos), m.slots.length ? slotName(m.slots[0]) : '', MSA_KINDS[m.kind] || m.kind];
    }
  }
  rows.sort((a, b) => a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]) || a[0].localeCompare(b[0]));

  // objects.json: every grammar object, every affix, clitic, bound stem and phrase, and what is linked to.
  const objects = {};
  const add = (guid, kind, name, subtitle, fields, extra = {}) => {
    objects[guid] = { guid, kind, name, subtitle, description: '', ...extra, fields };
  };

  const posLinks = (guid) => (posById.has(guid) ? { links: [['About the part of speech', [[posLabel(guid), guid]]]] } : {});

  for (const t of templates) {
    const slotText = (list) => list.map((s) => `${s.name}${s.optional ? '?' : ''}`).join(' + ') || 'none';
    add(t.guid, 'Affix Template', t.name, [t.pos, t.final ? 'final' : 'non-final', t.disabled ? 'disabled' : ''].filter(Boolean).join(' · '), [
      ...(t.pos ? [['Part of speech', t.pos]] : []),
      ['Prefix slots', slotText(t.prefixSlots)],
      ['Suffix slots', slotText(t.suffixSlots)],
    ], posLinks(t.posGuid));
  }
  const slotAffixes = new Map();
  for (const e of entries.values()) {
    const slotted = new Set(e.msas.flatMap((m) => m.slots));
    for (const id of slotted) {
      if (!slotAffixes.has(id)) slotAffixes.set(id, []);
      const sum = summarize(e);
      slotAffixes.get(id).push([sum.gloss ? `${sum.form} (${sum.gloss})` : sum.form, e.guid]);
    }
  }
  for (const s of slots.values()) {
    const affixes = (slotAffixes.get(s.guid) || []).sort((a, b) => a[0].localeCompare(b[0]));
    add(s.guid, 'Affix Slot', s.name || 'Slot', s.optional ? 'optional' : 'obligatory', [
      ['Optional', s.optional ? 'Yes' : 'No'],
      ['Affixes', String(affixes.length)],
    ], affixes.length ? { links: [['Affixes in this slot', affixes]] } : {});
  }
  for (const c of inflClasses) {
    add(c.guid, 'Inflection Class', c.name, [c.abbreviation, c.pos].filter(Boolean).join(' · '), [
      ...(c.pos ? [['Part of speech', c.pos]] : []),
      ...(c.abbreviation ? [['Abbreviation', c.abbreviation]] : []),
    ], posLinks(c.posGuid));
  }
  for (const p of parts) {
    add(p.guid, 'Part of Speech', p.name || 'POS', p.abbreviation || '', [
      ['Templates', String(p.affixTemplates?.length || 0)],
      ['Inflection classes', String(p.inflectionClasses?.length || 0)],
      ['Stem names', String(p.stemNames?.length || 0)],
    ]);
  }
  for (const s of stemNames) {
    add(s.guid, 'Stem Name', s.name, s.pos, [
      ...(s.pos ? [['Part of speech', s.pos]] : []),
      ...(s.regions.length ? [['Regions', s.regions.join('; ')]] : []),
    ]);
  }
  for (const r of adHocRules) {
    add(r.guid, 'Ad Hoc Prohibition', `${r.first.label} ↛ ${r.rest.map((x) => x.label).join(', ')}`, `${r.kind} · ${r.adjacency}${r.disabled ? ' · disabled' : ''}`, [
      ['First', `${r.first.label}${r.first.gloss ? ` — ${r.first.gloss}` : ''}`],
      ['Blocked with', r.rest.map((x) => `${x.label}${x.gloss ? ` (${x.gloss})` : ''}`).join(', ')],
      ['Adjacency', r.adjacency],
    ]);
  }
  for (const c of compounds) {
    add(c.guid, 'Compound Rule', c.name, `${c.kind} · ${c.headLast ? 'head-last' : 'head-first'}`, [
      ['Left POS', c.leftPos || 'any'],
      ['Right POS', c.rightPos || 'any'],
      ['Result POS', c.resultPos || 'inherited'],
    ]);
  }
  for (const env of environments.values()) {
    const pattern = env.representation || '';
    add(env.guid, 'Environment', env.name || pattern || 'Environment', pattern, pattern ? [['Pattern', pattern]] : [], { notation: pattern });
  }
  for (const f of features) {
    const values = (f.values || []).map(shortName).filter(Boolean);
    add(f.guid, 'Feature', f.name || f.abbreviation || 'Feature', f.abbreviation || '', values.length ? [['Values', values.join(', ')]] : []);
  }

  for (const e of entries.values()) {
    const sum = summarize(e);
    if (!sum.ownCard && !referenced.has(e.guid) && !noLexemeForm(e) && !sum.mains.length) continue;
    const processes = [...new Set(e.allomorphs.map((a) => a.process).filter(Boolean))];
    const alternates = alternatesOf(e)
      .map((a) => {
        const env = envPatterns(a.environments);
        return `${a.form}${env ? ` (${env})` : ''}`;
      })
      .filter(Boolean);
    const slotNames = [...new Set(e.msas.flatMap((m) => m.slots).map(slotName).filter(Boolean))];
    add(
      e.guid,
      sum.isAffix ? 'Affix Entry' : 'Lexical Entry',
      sum.form,
      [sum.morphType, sum.pos].filter(Boolean).join(' · '),
      [
        ...(noLexemeForm(e) ? [['Lexeme form', 'PanGloss read none; the allomorphs are alternate forms']] : []),
        ['Morph type', sum.morphType],
        ...(sum.pos ? [['Part of speech', sum.pos]] : []),
        ...(sum.allGlosses.length ? [['Gloss', sum.allGlosses.join('; ')]] : []),
        ...(alternates.length ? [['Allomorphs', alternates.join(', ')]] : []),
        ...(slotNames.length ? [['Slots', slotNames.join(', ')]] : []),
      ],
      {
        description: sum.allGlosses.join('; '),
        // One line for each of the entry's processes.
        ...(processes.length ? { notation: processes.join('\n') } : {}),
        ...(sum.mains.length
          ? {
              links: [['Variant of', sum.mains.map((m) => [formOf(m), m.guid])]],
              ...(sum.isAffix || sum.form.startsWith('(') ? {} : { tryWord: sum.form }),
            }
          : {}),
      },
    );
  }

  const listed = new Map(
    [...(morphology.exceptionFeatures || []), ...(morphology.lexEntryInflTypes || [])].map((x) => [x.guid, x]),
  );
  for (const guid of referenced) {
    if (objects[guid]) continue;
    const a = allomorphs.get(guid);
    if (a) {
      const owner = summaryOf(a.entry);
      const env = envPatterns(a.environments);
      add(
        guid,
        a.process ? 'Affix Process' : 'Allomorph',
        a.form || owner.form,
        [a.morphType, owner.gloss].filter(Boolean).join(' · '),
        [
          ['Entry', owner.form],
          ...(owner.pos ? [['Part of speech', owner.pos]] : []),
          ...(env ? [['Environments', env]] : []),
        ],
        { description: owner.allGlosses.join('; ') },
      );
    } else if (listed.has(guid)) {
      const x = listed.get(guid);
      add(guid, 'Reference / Feature', x.name || x.abbreviation || guid.slice(0, 8), x.abbreviation || '', []);
    }
  }

  // The grammar's own descriptions, of whatever it describes.
  for (const card of Object.values(objects)) card.description ||= descriptions[card.guid] || '';

  return {
    summary: {
      vernacularWs: vernWs,
      analysisWs: analWs,
      entries: entries.size,
      stems: entries.size - affixCount,
      affixes: affixCount,
      templates: templates.length,
      inflClasses: inflClasses.length,
      adHocRules: adHocRules.length,
      stemNames: stemNames.length,
      compounds: compounds.length,
      partsOfSpeech: partsOfSpeech.length,
    },
    rules: { templates, inflClasses, adHocRules, stemNames, compounds, partsOfSpeech },
    lexicon: { cols: ['g', 'f', 'gl', 'p', 't'], rows },
    morphIndex: { f: morphForms, m: morphMsas },
    objects,
  };
}
