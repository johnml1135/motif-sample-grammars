// The Phonology tab as static HTML: plain tables and lists that assets/phonology.js then makes interactive.
import { esc } from './html.mjs';
import { matrix, notation, phonemeRoles } from './phonology.mjs';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const OUTPUT_ONLY = 'Used only as a rule\u2019s output: these are the values the rule sets, not a set of sounds.';

function index(model) {
  return {
    featureById: new Map(model.features.map((f) => [f.id, f])),
    phonemeById: new Map(model.phonemes.map((p) => [p.id, p])),
    classById: new Map(model.classes.map((c) => [c.id, c])),
  };
}

const formOf = (phoneme) => phoneme?.forms[0] || phoneme?.name || '?';

function spellHtml({ phonemeById, classById }) {
  return (token) => {
    if (token.ph) {
      const p = phonemeById.get(token.ph);
      return p ? `<a class="ph-seg" href="#ph-${esc(p.id)}">${esc(formOf(p))}</a>` : '?';
    }
    const c = classById.get(token.cls);
    if (!c) return '[?]';
    const vars = token.vars ? ` ${esc(token.vars)}` : '';
    return `<a class="ph-cls" href="#ph-${esc(c.id)}" title="${esc(c.fullName || c.label)}">[${esc(c.label)}${vars}]</a>`;
  };
}

function phonemeHead(p) {
  const [first, ...rest] = p.forms;
  return (
    `<th scope="row" class="ph-row-head"><button type="button" class="ph-pick" data-pick="${esc(p.id)}">` +
    `<span class="ph-form">${esc(first || '?')}</span>` +
    (rest.length ? `<span class="ph-alt">${esc(rest.join(' '))}</span>` : '') +
    (p.name && p.name !== first ? `<span class="ph-name">${esc(p.name)}</span>` : '') +
    `</button></th>`
  );
}

function rows(model, columns, cell, withIds) {
  return model.groups
    .map(
      (g) =>
        `<tbody>` +
        (g.title ? `<tr class="ph-group"><th scope="rowgroup" colspan="${columns.length + 1}"><span>${esc(g.title)} (${g.rows.length})</span></th></tr>` : '') +
        g.rows
          .map(
            (p) =>
              `<tr${withIds ? ` id="ph-${esc(p.id)}"` : ''} data-ph="${esc(p.id)}">` +
              phonemeHead(p) +
              columns.map((c) => cell(p, c)).join('') +
              `</tr>`,
          )
          .join('') +
        `</tbody>`,
    )
    .join('');
}

function table(label, headCells, body) {
  return (
    `<div class="ph-scroll" role="region" aria-label="${esc(label)}" tabindex="0"><table class="ph-table">` +
    `<thead><tr><th scope="col" class="ph-corner">Phoneme</th>${headCells}</tr></thead>${body}</table></div>`
  );
}

const columnHead = (id, label, cls) =>
  `<th scope="col" data-col="${esc(id)}"${cls ? ` class="${cls}"` : ''}><a class="ph-col" href="#ph-${esc(id)}">${esc(label)}</a></th>`;

function featureView(model) {
  const columns = model.features;
  const unused = columns.filter((f) => f.aside === 'unused').length;
  const identity = columns.filter((f) => f.aside === 'identity').length;
  const reasons = [
    unused ? `${unused} set on no phoneme` : '',
    identity ? `${identity} with a different value on nearly every phoneme that has it` : '',
  ].filter(Boolean);
  const toggle = reasons.length
    ? `<label class="ph-toggle js-only" hidden><input type="checkbox" data-show-aside> Show ${count(unused + identity, 'more feature')} (${esc(reasons.join(', '))})</label>`
    : '';
  const head = columns.map((f) => columnHead(f.id, f.label, f.aside ? 'ph-aside' : '')).join('');
  const body = rows(
    model,
    columns,
    (p, f) => {
      const value = f.values.find((v) => v.id === p.values.get(f.id));
      const aside = f.aside ? ' ph-aside' : '';
      if (!value) return `<td class="ph-unset${aside}" data-col="${esc(f.id)}" title="${esc(f.label)} not set"></td>`;
      const cls = `${value.sign ? 'ph-sign' : 'ph-val'}${aside}`;
      return `<td class="${cls}" data-col="${esc(f.id)}" data-value="${esc(value.id)}" title="${esc(`${f.label}: ${value.name}`)}">${esc(value.label)}</td>`;
    },
    true,
  );
  return (
    `<div class="ph-view" data-view="features"><h3>Phonemes and their features</h3>` +
    `<p class="muted">An empty cell means the grammar sets no value for that feature.</p>${toggle}` +
    table('Phonemes by feature', head, body) +
    `</div>`
  );
}

function classView(model, withIds) {
  const columns = model.classes.filter((c) => !c.outputOnly);
  const outputs = model.classes.length - columns.length;
  const outputNote = outputs
    ? ` ${count(outputs, 'class', 'classes')} used only as a rule's output ${outputs === 1 ? 'has' : 'have'} no column: see the list of classes.`
    : '';
  const empty = columns.filter((c) => !c.members.length).length;
  const toggle = empty
    ? `<label class="ph-toggle js-only" hidden><input type="checkbox" data-show-aside> Show ${count(empty, 'class', 'classes')} with no member</label>`
    : '';
  const members = new Map(columns.map((c) => [c.id, new Map(c.members.map((m) => [m.ph, m.unset]))]));
  const head = columns.map((c) => columnHead(c.id, c.label, c.members.length ? '' : 'ph-aside')).join('');
  const body = rows(
    model,
    columns,
    (p, c) => {
      const aside = c.members.length ? '' : ' ph-aside';
      const unset = members.get(c.id).get(p.id);
      if (unset === undefined) return `<td class="ph-no${aside}" data-col="${esc(c.id)}"></td>`;
      const text = unset ? 'member because a feature is unset' : 'member';
      return `<td class="ph-yes${aside}" data-col="${esc(c.id)}" title="${esc(`${formOf(p)}: ${text} of ${c.label}`)}"><span aria-hidden="true">${unset ? '\u25CB' : '\u25CF'}</span><span class="sr-only">${text}</span></td>`;
    },
    withIds,
  );
  const open = columns.some((c) => c.members.some((m) => m.unset));
  return (
    `<div class="ph-view" data-view="classes"><h3>Phonemes by natural class</h3>` +
    `<p class="muted">\u25CF marks a member.${open ? ' \u25CB marks a phoneme that belongs only because it leaves a required feature unset.' : ''}${esc(outputNote)}</p>${toggle}` +
    table('Phonemes by natural class', head, body) +
    `</div>`
  );
}

function classList(model, ix) {
  const spell = spellHtml(ix);
  const items = model.classes
    .map((c) => {
      const definition =
        c.kind === 'features'
          ? `<p class="ph-def">${c.spec.length ? `[${esc(matrix(c.spec, ix.featureById))}]` : 'no required value'}</p>`
          : '';
      const how = c.kind === 'features' ? 'Members, worked out from the features' : 'Listed members';
      const links = c.members.map((m) => `${spell({ ph: m.ph })}${m.unset ? '<span title="belongs because a feature is unset">\u25CB</span>' : ''}`).join(' ');
      const name = c.outputOnly
        ? `[${esc(c.label)}]`
        : `<button type="button" class="ph-pick" data-pick="${esc(c.id)}">[${esc(c.label)}]</button>`;
      const members = c.outputOnly
        ? `<p class="ph-members muted">${OUTPUT_ONLY}</p>`
        : `<p class="ph-members"><span class="muted">${how} (${c.members.length}):</span> ${links || 'none'}</p>`;
      return (
        `<li class="ph-card" id="ph-${esc(c.id)}" data-class="${esc(c.id)}">` +
        `<h4>${name}` +
        (c.fullName ? ` <span class="ph-full">${esc(c.fullName)}</span>` : '') +
        `</h4>${definition}${members}</li>`
      );
    })
    .join('');
  return `<section aria-labelledby="ph-classes-title"><h3 id="ph-classes-title">Natural classes (${model.classes.length})</h3><ul class="ph-cards">${items || '<li class="muted">This grammar lists no natural class.</li>'}</ul></section>`;
}

/** One sentence for each symbol the rules on this page really use. */
function legend(model) {
  const lines = model.rules.flatMap((r) => r.lines);
  const tokens = lines.flatMap((l) => [...l.input, ...l.output, ...l.left, ...l.right]);
  const has = (sym) => tokens.some((t) => t.sym === sym);
  const classTokens = tokens.filter((t) => t.cls);
  const labels = classTokens.map((t) => model.classes.find((c) => c.id === t.cls)?.label || '');
  const vars = classTokens.map((t) => t.vars).filter(Boolean);
  const boundaries = [...new Set(tokens.filter((t) => t.sym === 'boundary').map((t) => t.text))];
  return [
    classTokens.length && '[ ] is a natural class.',
    labels.some((l) => /(^|, )[+\u2212]/.test(l)) && '+ or \u2212 before a feature name is that value of the feature.',
    has('optional') && '( ) around something means it may be absent.',
    has('group') && '( ) before a count groups what is counted.',
    has('star') && '* means zero or more of what comes before.',
    has('atLeast') && '{n,} means n or more of what comes before.',
    has('range') && '{n,m} means from n to m of what comes before.',
    has('any') && 'X is any stretch of sounds.',
    vars.length && 'A Greek letter before a feature name stands for one value, the same wherever the letter repeats.',
    vars.some((v) => v.includes('\u2212')) && '\u2212\u03b1 is the opposite of the value of \u03b1.',
    has('edge') && '# is a word edge.',
    ...boundaries.map((b) => `${b} is ${b === '+' ? 'a morpheme boundary' : 'a boundary marker'}.`),
    lines.some((l) => !l.input.length || !l.output.length) && '\u2205 is nothing.',
    has('unknown') && '? is a part this page cannot show.',
  ].filter(Boolean);
}

function ruleList(model, ix) {
  const spell = spellHtml(ix);
  const items = model.rules
    .map((r) => {
      const lines = r.lines
        .map(
          (line) =>
            `<li><span class="ph-formula">${notation(line, spell, esc)}</span>` +
            (line.only.length ? ` <span class="ph-only">${esc(line.only.join('; '))}</span>` : '') +
            `</li>`,
        )
        .join('');
      return (
        `<li class="ph-card ph-rule" id="ph-${esc(r.id)}">` +
        `<h4><span class="rule-order">#${r.order}</span> ${esc(r.name)} <span class="badge">${esc(r.direction)}</span>` +
        (r.kind === 'metathesis' ? ' <span class="badge">metathesis</span>' : '') +
        `</h4><ul class="ph-lines">${lines}</ul></li>`
      );
    })
    .join('');
  return (
    `<section aria-labelledby="ph-rules-title"><h3 id="ph-rules-title">Phonological rules (${model.rules.length})</h3>` +
    (model.rules.length
      ? `<p class="muted ph-legend">${esc(['In the order they apply. Read A \u2192 B / C _ D as: A becomes B between C and D.', ...legend(model)].join(' '))}</p><ol class="ph-cards">${items}</ol>`
      : '<p class="muted">This grammar has no phonological rule.</p>') +
    `</section>`
  );
}

function featureList(model) {
  if (!model.features.length) return '';
  const items = model.features
    .map(
      (f) =>
        `<li id="ph-${esc(f.id)}"><strong>${esc(f.label)}</strong>${f.abbr !== f.label ? ` (${esc(f.abbr)})` : ''}: ` +
        f.values.map((v) => `<span id="ph-${esc(v.id)}">${esc(v.sign ? `${v.sign} (${v.name})` : v.name)}</span>`).join(', ') +
        `. <span class="muted">Set on ${count(f.setCount, 'phoneme')}.</span></li>`,
    )
    .join('');
  return `<details class="ph-features"><summary>Features and their values (${model.features.length})</summary><ul>${items}</ul></details>`;
}

function controls(model) {
  const aside = model.features.filter((f) => f.aside).length;
  const asideNote = aside
    ? `<p class="muted" data-aside-note>The list leaves out ${count(aside, 'more feature')} that the table hides too; tick \u201cShow ${count(aside, 'more feature')}\u201d under Features to list ${aside === 1 ? 'it' : 'them'}.</p>`
    : '';
  const featureOptions = model.features
    .map(
      (f) =>
        `<optgroup label="${esc(f.label)}"${f.aside ? ' data-aside' : ''}>` +
        f.values.map((v) => `<option value="${esc(`${f.id} ${v.id}`)}">${esc(f.label)}: ${esc(v.label)}</option>`).join('') +
        `</optgroup>`,
    )
    .join('');
  const classOptions = model.classes
    .filter((c) => !c.outputOnly)
    .map((c) => `<option value="${esc(c.id)}">${esc(c.label)}${c.fullName ? ` (${esc(c.fullName)})` : ''}</option>`)
    .join('');
  const views = model.features.length
    ? `<div class="ph-views" role="group" aria-label="Table columns"><button type="button" class="btn btn-sm" data-show-view="features" aria-pressed="true">Features</button><button type="button" class="btn btn-sm" data-show-view="classes" aria-pressed="false">Natural classes</button></div>`
    : '';
  return (
    `<div class="ph-tools js-only" hidden>${views}` +
    (featureOptions ? `<label>Highlight a feature value <select class="filter-select" data-highlight="value"><option value="">none</option>${featureOptions}</select></label>` : '') +
    (classOptions ? `<label>Highlight a class <select class="filter-select" data-highlight="class"><option value="">none</option>${classOptions}</select></label>` : '') +
    (featureOptions ? asideNote : '') +
    `<p class="ph-status" role="status">Choose a phoneme in the table to see what it has and which rules name it.</p>` +
    `<div class="ph-detail" hidden></div></div>`
  );
}

/** The data the script needs that is not already in the tables. */
function script(model, ix) {
  const data = {
    features: model.features.map((f) => ({ id: f.id, label: f.label, values: f.values.map((v) => ({ id: v.id, label: v.label })) })),
    phonemes: model.phonemes.map((p) => ({ id: p.id, form: formOf(p), name: p.name, values: [...p.values], roles: phonemeRoles(model, p.id) })),
    classes: model.classes.map((c) => ({
      id: c.id,
      label: c.label,
      outputOnly: c.outputOnly,
      members: c.members.map((m) => m.ph),
      unset: c.members.filter((m) => m.unset).map((m) => m.ph),
    })),
    rules: model.rules.map((r) => ({ id: r.id, order: r.order, name: r.name })),
  };
  return `<script type="application/json" id="phonology-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

export function renderPhonologyPanel(model) {
  const ix = index(model);
  const summary = [
    count(model.counts.phonemes, 'phoneme'),
    model.features.length ? count(model.counts.features, 'feature') : '',
    count(model.counts.naturalClasses, 'natural class', 'natural classes'),
    count(model.counts.rules, 'phonological rule'),
  ].filter(Boolean);
  const views = model.features.length
    ? featureView(model) + classView(model, false)
    : `<p class="ph-nofeatures">This grammar defines no phonological features; its natural classes are listed by member.</p>` + classView(model, true);
  return (
    `<noscript><style>.tab-panel[data-tab-panel="phonology"]{display:block}</style></noscript>` +
    `<div class="panel phonology"><h2>Phonology</h2>` +
    `<p class="muted">${esc(summary.join(' · '))}, as PanGloss reads the grammar.</p>` +
    (model.phonemes.length ? controls(model) + views : '<p>This grammar lists no phoneme.</p>') +
    featureList(model) +
    classList(model, ix) +
    ruleList(model, ix) +
    `</div>` +
    script(model, ix)
  );
}

/** Cards for the object drawer, so Guide links to phonology items open and lead to this tab. */
export function phonologyCards(model) {
  const ix = index(model);
  const spell = (token) => {
    if (token.ph) return formOf(ix.phonemeById.get(token.ph));
    const c = ix.classById.get(token.cls);
    return `[${c?.label || '?'}${token.vars ? ` ${token.vars}` : ''}]`;
  };
  const cards = {};
  const add = (id, card) => {
    cards[id] = { guid: id, anchor: `ph-${id}`, ...card };
  };
  for (const r of model.rules) {
    add(r.id, {
      kind: 'Phonological Rule',
      name: r.name,
      subtitle: `${r.direction} · #${r.order}`,
      notation: r.lines.map((line) => notation(line, spell)).join('\n'),
      fields: [['Order', String(r.order)]],
    });
  }
  for (const c of model.classes) {
    const open = c.members.some((m) => m.unset);
    const members = c.members.map((m) => `${formOf(ix.phonemeById.get(m.ph))}${m.unset ? '\u25CB' : ''}`).join(' ');
    const membersTitle = c.kind === 'features' ? `Members (worked out${open ? '; \u25CB leaves a required feature unset' : ''})` : 'Members';
    add(c.id, {
      kind: 'Natural Class',
      name: c.label,
      subtitle: c.fullName,
      fields: [
        ...(c.kind === 'features' ? [['Features', matrix(c.spec, ix.featureById)]] : []),
        c.outputOnly ? ['Use', OUTPUT_ONLY] : [membersTitle, members],
      ],
    });
  }
  for (const p of model.phonemes) {
    add(p.id, {
      kind: 'Phoneme',
      name: formOf(p),
      subtitle: p.name,
      fields: [
        ['Written', p.forms.join(' ')],
        ...model.features
          .filter((f) => p.values.has(f.id))
          .map((f) => [f.label, f.values.find((v) => v.id === p.values.get(f.id))?.label || '']),
      ],
    });
  }
  for (const f of model.features) {
    add(f.id, { kind: 'Phonological Feature', name: f.label, subtitle: f.abbr, fields: [['Values', f.values.map((v) => v.name).join(', ')]] });
  }
  return cards;
}
