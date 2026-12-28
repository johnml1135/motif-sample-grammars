// Phonology as PanGloss reads it, from a `pangloss import` snapshot. Nothing here opens a FieldWorks file.
import fs from 'node:fs';
import readline from 'node:readline';

const SCHEMA = 'pangloss.snapshot';
const SCHEMA_VERSION = 4;
const WANTED = ['schema', 'schemaVersion', 'project', 'featureSystems', 'phonology', 'morphology'];
const GREEK = 'αβγδεζηθικλμνξοπρστυφχψω';
// Names that Motif gives to classes it makes for rule outputs; the features say more than the name.
const GENERATED_NAME = /^change-[0-9a-f]{16,}$/i;

/**
 * Read only the parts of a snapshot the site uses. A snapshot is pretty-printed with two-space
 * indent, so each top-level property starts a line, and reading stops before the large lexicon.
 */
export async function readSnapshot(file) {
  if (!fs.existsSync(file)) throw new Error(`PanGloss snapshot not found: ${file}`);
  const input = fs.createReadStream(file, { encoding: 'utf8' });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const snapshot = {};
  let key = null;
  let buffer = [];
  const flush = () => {
    if (key && WANTED.includes(key)) snapshot[key] = JSON.parse(buffer.join('\n').replace(/,\s*$/, ''));
    key = null;
    buffer = [];
  };
  try {
    for await (const line of lines) {
      const start = /^ {2}"(\w+)": (.*)$/.exec(line);
      if (start || line === '}') {
        flush();
        if (line === '}' || WANTED.every((k) => k in snapshot)) break;
        key = start[1];
        buffer = [start[2]];
      } else if (key && WANTED.includes(key)) {
        buffer.push(line);
      }
    }
  } finally {
    lines.close();
    input.destroy();
  }
  if (snapshot.schema !== SCHEMA || snapshot.schemaVersion !== SCHEMA_VERSION || !snapshot.phonology) {
    throw new Error(`${file} is not a ${SCHEMA} version ${SCHEMA_VERSION} snapshot with phonology`);
  }
  return snapshot;
}

const signOf = (v) => {
  for (const s of [v.abbreviation, v.name]) {
    if (s === '+' || /^plus$/i.test(s || '')) return '+';
    if (s === '-' || s === '\u2212' || /^minus$/i.test(s || '')) return '\u2212';
  }
  return null;
};

// A combining mark written on its own needs a carrier, as FieldWorks gives it.
const displayForm = (form) => (/^\p{M}/u.test(form) ? `\u25CC${form}` : form);

const specOf = (structure) =>
  (structure?.values || [])
    .filter((v) => v.value?.kind === 'closed')
    .map((v) => ({ f: v.feature, v: v.value.value }));

function buildFeatures(snapshot, phonemes) {
  const features = (snapshot.featureSystems?.phonological?.closedFeatures || []).map((f) => {
    const values = f.values.map((v) => ({
      id: v.guid,
      sign: signOf(v),
      label: signOf(v) || v.name || v.abbreviation,
      name: v.name || v.abbreviation,
    }));
    const set = phonemes.map((p) => p.values.get(f.guid)).filter(Boolean);
    const distinct = new Set(set).size;
    // Set on nothing, or a different value on nearly every sound: it records something other than a shared property.
    const aside = !set.length ? 'unused' : set.length >= 10 && distinct > set.length / 2 ? 'identity' : null;
    const binary = values.some((v) => v.sign === '+') && values.some((v) => v.sign === '\u2212');
    return { id: f.guid, label: f.name || f.abbreviation, abbr: f.abbreviation || f.name, values, setCount: set.length, binary, aside };
  });
  const rank = (f) => (f.aside ? 2 : f.binary ? 0 : 1);
  return features.sort((a, b) => rank(a) - rank(b));
}

/**
 * Members of a class. A feature class follows PanGloss: a phoneme with features belongs when every
 * required value is either the one it has or one it leaves unset; a phoneme without features does not.
 */
export function classMembers(spec, phonemes) {
  if (!spec.length) return phonemes.map((p) => ({ ph: p.id, unset: false }));
  return phonemes
    .filter((p) => p.values.size && spec.every(({ f, v }) => !p.values.has(f) || p.values.get(f) === v))
    .map((p) => ({ ph: p.id, unset: spec.some(({ f }) => !p.values.has(f)) }));
}

function buildClasses(snapshot, phonemes, features) {
  const featureById = new Map(features.map((f) => [f.id, f]));
  let generatedCount = 0;
  return snapshot.phonology.naturalClasses.map((nc) => {
    const spec = specOf(nc.features).filter(
      ({ f, v }) => featureById.get(f)?.values.some((value) => value.id === v),
    );
    const members =
      nc.kind === 'features'
        ? classMembers(spec, phonemes)
        : (nc.phonemes || []).filter((id) => phonemes.some((p) => p.id === id)).map((ph) => ({ ph, unset: false }));
    const generated = GENERATED_NAME.test(nc.name);
    let label = nc.name || nc.display_name || 'unnamed class';
    if (generated) {
      generatedCount++;
      label = spec.length && spec.length <= 3 ? matrix(spec, featureById) : `generated ${generatedCount}`;
    }
    const fullName = !generated && nc.display_name && nc.display_name !== label ? nc.display_name : '';
    return { id: nc.guid, label, fullName, kind: nc.kind, spec, members, generated };
  });
}

/** `voice +, place lab` for a list of required values. */
export function matrix(spec, featureById) {
  return spec
    .map(({ f, v }) => {
      const feature = featureById.get(f);
      const value = feature.values.find((x) => x.id === v);
      return value.sign ? `${value.sign}${feature.label}` : `${feature.label}: ${value.label}`;
    })
    .join(', ');
}

function flattenTree(nodes, childKeys, out) {
  for (const node of nodes || []) {
    out.set(node.guid, node.name || node.abbreviation);
    for (const key of childKeys) flattenTree(node[key], childKeys, out);
  }
  return out;
}

function ruleNames(snapshot) {
  const morphology = snapshot.morphology || {};
  const pos = flattenTree(morphology.partsOfSpeech, ['children'], new Map());
  const conditions = flattenTree(morphology.exceptionFeatures, ['children'], new Map());
  const walk = (nodes) => {
    for (const node of nodes || []) {
      flattenTree(node.inflectionClasses, ['children'], conditions);
      walk(node.children);
    }
  };
  walk(morphology.partsOfSpeech);
  return { pos, conditions };
}

function buildRules(snapshot, features) {
  const phonology = snapshot.phonology;
  const featureById = new Map(features.map((f) => [f.id, f]));
  const constraints = new Map((phonology.featureConstraints || []).map((c) => [c.guid, c.feature]));
  const boundaries = new Map(
    (phonology.boundaryMarkers || []).map((b) => [b.guid, b.representations?.[0]?.form || b.name]),
  );
  const { pos, conditions } = ruleNames(snapshot);

  return phonology.rules.map((rule, index) => {
    const phonemes = new Set();
    const classes = new Set();
    const variables = rule.featureConstraintVariables || [];
    const variable = (id, sign) => {
      const letter = GREEK[variables.indexOf(id)] || '?';
      return `${sign}${letter}${featureById.get(constraints.get(id))?.label || ''}`;
    };
    // A context becomes a flat list of tokens: text, or a reference to a phoneme or class.
    const tokens = (context) => {
      if (!context) return [];
      switch (context.kind) {
        case 'sequence':
          return (context.members || []).flatMap(tokens);
        case 'segment':
          phonemes.add(context.phoneme);
          return [{ ph: context.phoneme }];
        case 'naturalClass': {
          classes.add(context.natural_class);
          const vars = [
            ...(context.plus_variables || []).map((id) => variable(id, '')),
            ...(context.minus_variables || []).map((id) => variable(id, '\u2212')),
          ];
          return [{ cls: context.natural_class, vars: vars.join(' ') }];
        }
        case 'boundary':
          return [{ text: boundaries.get(context.marker) || '+' }];
        case 'wordBoundary':
          return [{ text: '#' }];
        case 'iteration': {
          const inner = tokens(context.member);
          const { min, max } = context;
          if (min === 0 && max === 1) return [{ text: '(' }, ...inner, { text: ')' }];
          const mark = max < 0 ? (min === 0 ? '*' : min === 1 ? '+' : `{${min},}`) : `{${min},${max}}`;
          const group = inner.length > 1 ? [{ text: '(' }, ...inner, { text: ')' }] : inner;
          return [...group, { text: mark, tight: true }];
        }
        case 'variable':
          return [{ text: 'X' }];
        default:
          return [{ text: '?' }];
      }
    };

    const base = {
      id: rule.guid,
      order: index + 1,
      name: rule.name || `Rule ${index + 1}`,
      kind: rule.kind,
      direction: { leftToRight: 'left to right', rightToLeft: 'right to left', simultaneous: 'all at once' }[rule.direction] || rule.direction,
      phonemes,
      classes,
    };
    const input = rule.structuralDescription || [];
    if (rule.kind === 'metathesis') {
      const order = input.map((_, i) => i);
      const { leftSwitchIndex: a, rightSwitchIndex: b } = rule;
      [order[a], order[b]] = [order[b], order[a]];
      const parts = input.map(tokens);
      return { ...base, lines: [{ input: parts.flat(), output: order.flatMap((i) => parts[i] || []), left: [], right: [], only: [] }] };
    }
    const from = input.flatMap(tokens);
    const lines = (rule.rightHandSides || []).map((rhs) => {
      const names = (ids, map) => (ids || []).map((id) => map.get(id) || 'an unnamed item').join(', ');
      const only = [];
      if (rhs.requiredPartsOfSpeech?.length) only.push(`only for ${names(rhs.requiredPartsOfSpeech, pos)}`);
      if (rhs.requiredRuleFeatures?.length) only.push(`only with ${names(rhs.requiredRuleFeatures, conditions)}`);
      if (rhs.excludedRuleFeatures?.length) only.push(`not with ${names(rhs.excludedRuleFeatures, conditions)}`);
      return {
        input: from,
        output: (rhs.structuralChange || []).flatMap(tokens),
        left: tokens(rhs.leftContext),
        right: tokens(rhs.rightContext),
        only,
      };
    });
    return { ...base, lines: lines.length ? lines : [{ input: from, output: [], left: [], right: [], only: [] }] };
  });
}

/** `A → B / C _ D`, with `spell` turning a phoneme or class token into text or markup. */
export function notation(line, spell, escapeText = (s) => s) {
  const side = (list) => {
    let out = '';
    for (const token of list) {
      const piece = token.text === undefined ? spell(token) : escapeText(token.text);
      const glue = !out || token.tight || out.endsWith('(') || token.text === ')' ? '' : ' ';
      out += glue + piece;
    }
    return out;
  };
  const env = line.left.length || line.right.length ? ` / ${[side(line.left), '_', side(line.right)].filter(Boolean).join(' ')}` : '';
  return `${side(line.input) || '\u2205'} \u2192 ${side(line.output) || '\u2205'}${env}`;
}

/** Listed classes that share no member and together cover the most phonemes, to group the rows. */
function groupingClasses(classes, phonemeCount, rules) {
  const used = (c) => rules.filter((r) => r.classes.has(c.id)).length;
  const candidates = classes.filter(
    (c) => c.kind === 'segments' && c.members.length >= 3 && c.members.length <= phonemeCount * 0.75,
  );
  let best = { chosen: [], covered: 0, used: 0 };
  const search = (chosen, seen, from) => {
    const weight = chosen.reduce((sum, c) => sum + used(c), 0);
    const better =
      seen.size > best.covered ||
      (seen.size === best.covered && (chosen.length < best.chosen.length || (chosen.length === best.chosen.length && weight > best.used)));
    if (better) best = { chosen, covered: seen.size, used: weight };
    if (chosen.length === 3) return;
    for (let i = from; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.members.some((m) => seen.has(m.ph))) continue;
      search([...chosen, c], new Set([...seen, ...c.members.map((m) => m.ph)]), i + 1);
    }
  };
  search([], new Set(), 0);
  return best.covered * 2 >= phonemeCount ? best.chosen : [];
}

function groupPhonemes(phonemes, classes, rules, locale) {
  let collator;
  try {
    collator = new Intl.Collator(locale || 'und');
  } catch {
    collator = new Intl.Collator('und');
  }
  const sorted = [...phonemes].sort((a, b) => collator.compare(a.forms[0] || a.name, b.forms[0] || b.name));
  const named = new Set([
    ...classes.filter((c) => c.kind === 'segments').flatMap((c) => c.members.map((m) => m.ph)),
    ...rules.flatMap((r) => [...r.phonemes]),
  ]);
  const chosen = groupingClasses(classes, phonemes.length, rules);
  const groups = [];
  const placed = new Set();
  for (const c of chosen) {
    const ids = new Set(c.members.map((m) => m.ph));
    const rows = sorted.filter((p) => ids.has(p.id));
    rows.forEach((p) => placed.add(p.id));
    groups.push({ title: c.fullName ? `${c.label}: ${c.fullName}` : c.label, rows });
  }
  const rest = sorted.filter((p) => !placed.has(p.id));
  const last = rest.filter((p) => !named.has(p.id));
  const other = rest.filter((p) => named.has(p.id));
  if (other.length) groups.push({ title: chosen.length ? 'Other phonemes' : '', rows: other });
  if (last.length) groups.push({ title: 'In no listed class and named by no rule', rows: last });
  return groups;
}

export function buildPhonology(snapshot) {
  const phonemes = snapshot.phonology.phonemes.map((p) => ({
    id: p.guid,
    name: p.name || '',
    forms: [...new Set((p.representations || []).map((r) => displayForm(r.form)))],
    values: new Map(specOf(p.features).map(({ f, v }) => [f, v])),
  }));
  const features = buildFeatures(snapshot, phonemes);
  const classes = buildClasses(snapshot, phonemes, features);
  // Named lists first, then feature classes, then generated ones, then those with no member.
  const rank = (c) => (!c.members.length ? 3 : c.generated ? 2 : c.kind === 'features' ? 1 : 0);
  classes.sort((a, b) => rank(a) - rank(b));
  const rules = buildRules(snapshot, features);
  const locale = snapshot.project?.vernacularWritingSystems?.[0];
  return {
    features,
    phonemes,
    classes,
    rules,
    groups: groupPhonemes(phonemes, classes, rules, locale),
    counts: { phonemes: phonemes.length, naturalClasses: classes.length, rules: rules.length, features: features.length },
  };
}

export async function loadPhonology(snapshotFile) {
  return buildPhonology(await readSnapshot(snapshotFile));
}
