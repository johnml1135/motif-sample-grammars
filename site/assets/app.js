const root = document.getElementById('explorer-root');
if (!root) throw new Error('Missing #explorer-root');

const LANG = root.dataset.lang;
const HAS_PACK = root.dataset.hasPack === 'true';
const HAS_WASM = root.dataset.hasWasm === 'true';

const cache = {
  objects: null,
  rules: null,
  lexicon: null,
  lexByGuid: null,
  morphIndex: null,
};

let worker = null;
let workerReady = false;
let workerLoading = false;
let parseSeq = 0;
let currentTrace = null;
let lexState = { query: '', pos: '', page: 0, pageSize: 100 };

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
  return res.json();
}

async function ensureObjects() {
  if (!cache.objects) {
    cache.objects = await fetchJson('data/objects.json');
  }
  return cache.objects;
}

async function ensureRules() {
  if (!cache.rules) {
    cache.rules = await fetchJson('data/rules.json');
  }
  return cache.rules;
}

async function ensureLexicon() {
  if (!cache.lexicon) {
    const data = await fetchJson('data/lexicon.json');
    cache.lexicon = data;
    const byGuid = new Map();
    for (const row of data.rows) byGuid.set(row[0], row);
    cache.lexByGuid = byGuid;
  }
  return cache.lexicon;
}

async function ensureMorphIndex() {
  if (!cache.morphIndex) {
    cache.morphIndex = await fetchJson('data/morph-index.json');
  }
  return cache.morphIndex;
}

// ---- Tabs ----
const tabButtons = [...document.querySelectorAll('.tab-btn')];
const tabPanels = [...document.querySelectorAll('.tab-panel')];

function activateTab(tabId) {
  for (const btn of tabButtons) {
    const on = btn.dataset.tab === tabId;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  for (const panel of tabPanels) {
    panel.classList.toggle('active', panel.dataset.tabPanel === tabId);
  }
  if (tabId === 'rules') renderRulesTab();
  if (tabId === 'lexicon') renderLexiconTab();
  if (tabId === 'try' && HAS_PACK && HAS_WASM && !workerReady && !workerLoading) {
    initWorker();
  }
  try {
    history.replaceState(null, '', `#${tabId}`);
  } catch { /* ignore */ }
}

for (const btn of tabButtons) {
  btn.addEventListener('click', () => activateTab(btn.dataset.tab));
}

// ---- Object Inspector Drawer ----
const drawer = document.getElementById('obj-drawer');
const backdrop = document.getElementById('drawer-backdrop');
const drawerClose = document.getElementById('drawer-close');
const drawerKind = document.getElementById('drawer-kind');
const drawerTitle = document.getElementById('drawer-title');
const drawerSub = document.getElementById('drawer-subtitle');
const drawerBody = document.getElementById('drawer-body');

function closeDrawer() {
  drawer.classList.remove('open');
  backdrop.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
}

drawerClose?.addEventListener('click', closeDrawer);
backdrop?.addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer();
});

function showCard(card, fallbackGuid) {
  drawerKind.textContent = card.kind || 'Object';
  drawerTitle.textContent = card.name || fallbackGuid || 'Object';
  drawerSub.textContent = card.subtitle || '';
  const parts = [];
  if (card.notation) {
    parts.push(`<div class="rule-notation">${esc(card.notation)}</div>`);
  }
  if (card.description) {
    parts.push(`<p>${esc(card.description)}</p>`);
  }
  if (card.fields && card.fields.length) {
    parts.push('<dl class="drawer-dl">');
    for (const [k, v] of card.fields) {
      parts.push(`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`);
    }
    parts.push('</dl>');
  }
  if (card.tryWord) {
    parts.push(
      `<p style="margin-top:1rem;"><button type="button" class="btn btn-primary btn-sm" id="drawer-try-btn">Try "${esc(card.tryWord)}" in parser</button></p>`,
    );
  }
  parts.push(`<div class="drawer-guid">GUID: ${esc(card.guid || fallbackGuid || '')}</div>`);
  drawerBody.innerHTML = parts.join('');
  if (card.tryWord) {
    document.getElementById('drawer-try-btn')?.addEventListener('click', () => {
      closeDrawer();
      sendWordToTry(card.tryWord);
    });
  }
  drawer.classList.add('open');
  backdrop.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
}

async function openObject(guid) {
  if (!guid) return;
  const id = guid.toLowerCase();
  const objects = await ensureObjects();
  if (objects[id]) {
    showCard(objects[id], id);
    return;
  }
  // Fallback: look up stem in lexicon.json
  const lex = await ensureLexicon();
  const row = cache.lexByGuid?.get(id);
  if (row) {
    const [g, form, gloss, pos, morphType] = row;
    showCard(
      {
        guid: g,
        kind: morphType === 'stem' || morphType === 'root' ? 'Lexical Entry' : `Entry (${morphType})`,
        name: form,
        subtitle: [morphType, pos].filter(Boolean).join(' · '),
        description: gloss,
        fields: [
          ['Morph type', morphType || 'stem'],
          ...(pos ? [['Part of speech', pos]] : []),
          ...(gloss ? [['Gloss', gloss]] : []),
        ],
        tryWord: form && !form.startsWith('-') && !form.endsWith('-') ? form : '',
      },
      g,
    );
    return;
  }
  showCard(
    {
      guid: id,
      kind: 'Unresolved Object',
      name: id.slice(0, 8) + '…',
      subtitle: 'Not present in the current grammar snapshot',
      description: 'This GUID is referenced in the Guide prose but was not found in the current .fwdata export (for example, a retired or renamed object).',
      fields: [],
    },
    id,
  );
}

// Intercept clicks on any Guide /objects/<guid> link or slot badge
document.addEventListener('click', (e) => {
  const link = e.target.closest('.fw-obj-link[data-guid]');
  if (!link) return;
  e.preventDefault();
  openObject(link.dataset.guid);
});

// ---- Grammar Guide Search ----
const guideSearch = document.getElementById('guide-search');
if (guideSearch) {
  const sections = [...document.querySelectorAll('.guide-section')];
  const tocItems = [...document.querySelectorAll('.toc-item')];
  guideSearch.addEventListener('input', () => {
    const q = guideSearch.value.trim().toLowerCase();
    const visibleGuids = new Set();
    for (const sec of sections) {
      const match = !q || sec.dataset.search.includes(q);
      sec.classList.toggle('hidden', !match);
      if (match) visibleGuids.add(sec.id);
    }
    for (const item of tocItems) {
      const target = item.dataset.target;
      const anyChildVisible = [...item.querySelectorAll('.toc-item')].some((c) => visibleGuids.has(c.dataset.target));
      item.classList.toggle('hidden', q && !visibleGuids.has(target) && !anyChildVisible);
    }
  });
}

// ---- Try a Word (PanGloss WASM Worker) ----
const wordInput = document.getElementById('word-input');
const parseBtn = document.getElementById('parse-btn');
const traceToggle = document.getElementById('trace-toggle');
const engineStatus = document.getElementById('engine-status');
const parseOutput = document.getElementById('parse-output');

function setStatus(kind, message) {
  if (!engineStatus) return;
  engineStatus.className = `engine-status ${kind || ''}`;
  engineStatus.innerHTML = `<span class="status-dot"></span><span>${esc(message)}</span>`;
}

function initWorker() {
  if (worker || !HAS_PACK || !HAS_WASM) return;
  workerLoading = true;
  setStatus('', 'Initializing PanGloss WASM worker…');
  const workerUrl = new URL('../assets/pangloss-worker.js', location.href).href;
  const wasmUrl = new URL('../wasm/pg_wasm.js', location.href).href;
  const packUrl = new URL(`../packs/${LANG}.pgpack`, location.href).href;

  worker = new Worker(workerUrl, { type: 'module' });
  worker.addEventListener('message', async (ev) => {
    const msg = ev.data || {};
    if (msg.type === 'status') {
      setStatus('', msg.message);
    } else if (msg.type === 'ready') {
      workerLoading = false;
      workerReady = true;
      const sizeKb = msg.packBytes ? `${(msg.packBytes / (1024 * 1024)).toFixed(2)} MB` : '';
      const ver = msg.engineVersion ? `PanGloss ${msg.engineVersion}` : 'PanGloss';
      setStatus('ready', `Ready · ${ver}${sizeKb ? ` · pack ${sizeKb}` : ''}`);
      if (parseBtn) parseBtn.disabled = false;
      if (pendingWord) {
        const w = pendingWord;
        pendingWord = null;
        runParse(w);
      }
    } else if (msg.type === 'init-error') {
      workerLoading = false;
      workerReady = false;
      setStatus('error', `Could not load WASM engine: ${msg.error}`);
    } else if (msg.type === 'parse-result') {
      if (msg.reqId !== parseSeq) return;
      if (parseBtn) parseBtn.disabled = false;
      if (msg.error) {
        parseOutput.innerHTML = `<div class="notice">${esc(msg.error)}</div>`;
        return;
      }
      await renderParseResult(msg.word, msg.response, msg.trace, msg.elapsedMs);
    }
  });
  worker.addEventListener('error', (err) => {
    workerLoading = false;
    setStatus('error', `Worker error: ${err.message || 'failed to load worker'}`);
  });
  worker.postMessage({ type: 'init', wasmUrl, packUrl, lang: LANG });
}

let pendingWord = null;

function sendWordToTry(word) {
  activateTab('try');
  if (wordInput) wordInput.value = word;
  runParse(word);
}

function runParse(rawWord) {
  const word = String(rawWord ?? wordInput?.value ?? '').trim();
  if (!word) return;
  if (!HAS_PACK || !HAS_WASM) {
    parseOutput.innerHTML =
      `<div class="notice">Live WASM parsing requires <code>packs/${esc(LANG)}.pgpack</code> and <code>wasm/pg_wasm.js</code>. ` +
      `All static tabs (Grammar Guide, Rules &amp; Morphology, Lexicon, Sources) are active.</div>`;
    return;
  }
  if (!workerReady) {
    pendingWord = word;
    if (!workerLoading) initWorker();
    parseOutput.innerHTML = `<div class="parse-meta">Waiting for grammar pack to finish loading…</div>`;
    return;
  }
  const reqId = ++parseSeq;
  if (parseBtn) parseBtn.disabled = true;
  parseOutput.innerHTML = `<div class="parse-meta">Parsing <strong>${esc(word)}</strong>…</div>`;
  worker.postMessage({
    type: 'parse',
    reqId,
    word,
    traceDetails: Boolean(traceToggle?.checked),
  });
}

async function renderParseResult(word, res, trace, elapsedMs) {
  const [morphIndex] = await Promise.all([
    ensureMorphIndex().catch(() => ({ f: {}, m: {} })),
    ensureLexicon().catch(() => null),
  ]);
  const analyses = Array.isArray(res?.analyses) ? res.analyses : [];
  const unavailable = Array.isArray(res?.unavailable) ? res.unavailable : [];
  const status = res?.status || 'ok';
  const formTried = res?.form ? ` · matched ${res.form}` : '';
  const guessedBadge = res?.guessed ? `<span class="badge badge-warn">guessed root</span>` : '';
  const statusBadgeClass = status === 'ok' ? (analyses.length ? 'badge-ok' : 'badge-warn') : 'badge-danger';
  const statusLabel = status === 'ok' ? (analyses.length ? `${analyses.length} reading${analyses.length === 1 ? '' : 's'}` : 'no parse') : status;

  const parts = [];
  parts.push(`<div class="parse-meta">`);
  parts.push(`<span class="badge ${statusBadgeClass}">${esc(statusLabel)}</span>`);
  parts.push(guessedBadge);
  if (Number.isFinite(res?.workSteps)) parts.push(`<span>${res.workSteps.toLocaleString()} work steps</span>`);
  if (Number.isFinite(elapsedMs)) parts.push(`<span>${elapsedMs} ms</span>`);
  if (formTried) parts.push(`<span>${esc(formTried.slice(3))}</span>`);
  parts.push(`</div>`);

  if (status !== 'ok') {
    parts.push(`<div class="notice"><strong>INCOMPLETE — parsing did not finish (${esc(status)}).</strong> Any readings shown below were found before the limit was reached.</div>`);
  }

  if (analyses.length === 0 && unavailable.length === 0) {
    parts.push(`<p style="color:var(--text-muted)">No analyses found for <strong>${esc(word)}</strong> in this grammar.</p>`);
  }

  // Prefer trace.result.result.analyses when present for extra gloss/slot details
  const traceAnalyses = trace?.result?.result?.analyses || [];

  analyses.forEach((a, idx) => {
    const rich = traceAnalyses[idx]?.morphs || null;
    parts.push(`<div class="analysis-card">`);
    parts.push(`<div class="analysis-head">Analysis ${idx + 1}</div>`);
    parts.push(`<div class="morph-strip">`);

    (a.morphs || []).forEach((m, mi) => {
      const fRef = morphIndex.f?.[m.form] || null; // entryGuid OR [entryGuid, altForm]
      const fEntryGuid = Array.isArray(fRef) ? fRef[0] : fRef;
      const fAltForm = Array.isArray(fRef) ? fRef[1] : '';
      const lexRow = fEntryGuid ? cache.lexByGuid?.get(fEntryGuid) : null; // [guid, form, gloss, pos, morphType]
      const mInfo = morphIndex.m?.[m.msa] || null;  // [pos, slotName, msaKind]
      const rMorph = rich?.[mi] || null;

      const entryGuid = rMorph?.identity?.entryId || fEntryGuid || m.form || '';
      const text = rMorph?.form?.text || fAltForm || lexRow?.[1] || m.guessedString || (m.suppliedEntry ? m.suppliedEntry : (m.form || '?').slice(0, 8));
      const gloss = rMorph?.gloss?.text || lexRow?.[2] || '';
      const pos = rMorph?.msa?.category?.abbreviation || rMorph?.msa?.category?.name || mInfo?.[0] || lexRow?.[3] || '';
      const slotName = rMorph?.slot?.name || mInfo?.[1] || '';
      const msaKind = rMorph?.msa?.kind || mInfo?.[2] || '';
      const isAffix = msaKind === 'inflectional' || msaKind === 'derivational' || /prefix|suffix|infix|circumfix|clitic/i.test(lexRow?.[4] || '');

      parts.push(
        `<button type="button" class="morph-chip ${isAffix ? 'affix' : 'root'}" data-guid="${esc(entryGuid)}" title="${esc(gloss || text)}">` +
        `<span class="morph-form">${esc(text)}</span>` +
        `<span class="morph-gloss">${esc(gloss || (isAffix ? 'affix' : 'stem'))}</span>` +
        `<span class="morph-pos">${esc([pos, slotName].filter(Boolean).join(' · '))}</span>` +
        `</button>`,
      );
    });

    parts.push(`</div></div>`);
  });

  if (unavailable.length > 0) {
    parts.push(`<div class="notice"><strong>Unprojected readings (${unavailable.length}):</strong> ${esc(unavailable.join('; '))}</div>`);
  }

  if (trace && trace.result) {
    currentTrace = trace.result;
    const cat = trace.result.categories || {};
    const stepSummary = Object.entries(cat)
      .filter(([, v]) => v && typeof v.work_steps === 'number' && v.work_steps > 0)
      .sort((a, b) => b[1].work_steps - a[1].work_steps)
      .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.attempts ?? 0}</td><td>${v.outputs ?? 0}</td><td>${v.work_steps.toLocaleString()}</td></tr>`)
      .join('');
    parts.push(
      `<details class="trace-details" open>` +
      `<summary>Rule trace details (${(trace.result.search?.workSteps ?? 0).toLocaleString()} traced work steps)</summary>` +
      `<div class="trace-body">` +
      (stepSummary
        ? `<table class="data-table" style="margin:0.65rem 0"><thead><tr><th>Category</th><th>Attempts</th><th>Outputs</th><th>Work steps</th></tr></thead><tbody>${stepSummary}</tbody></table>`
        : '') +
      `<pre class="trace-json">${esc(JSON.stringify(trace.result.trace || trace.result, null, 2).slice(0, 60000))}</pre>` +
      `</div></details>`,
    );
  }

  parseOutput.innerHTML = parts.join('');
  for (const chip of parseOutput.querySelectorAll('.morph-chip[data-guid]')) {
    chip.addEventListener('click', () => openObject(chip.dataset.guid));
  }
}

parseBtn?.addEventListener('click', () => runParse(wordInput?.value));
wordInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runParse(wordInput.value);
  }
});
for (const chip of document.querySelectorAll('.example-chip')) {
  chip.addEventListener('click', () => sendWordToTry(chip.dataset.word));
}

// ---- Rules & Morphology Tab ----
let rulesRendered = false;
let activeRuleView = 'phonRules';

async function renderRulesTab() {
  const container = document.getElementById('rules-container');
  if (!container || rulesRendered) return;
  rulesRendered = true;
  container.innerHTML = `<p style="color:var(--text-muted)">Loading rules and morphology…</p>`;
  const rules = await ensureRules();

  const views = [
    ['phonRules', `Phonological rules (${rules.phonRules.length})`],
    ['templates', `Affix templates (${rules.templates.length})`],
    ['inflClasses', `Inflection classes (${rules.inflClasses.length})`],
    ['adHocRules', `Ad hoc prohibitions (${rules.adHocRules.length})`],
    ['naturalClasses', `Natural classes (${rules.naturalClasses.length})`],
    ['compounds', `Compounds (${rules.compounds.length})`],
    ['stemNames', `Stem names (${rules.stemNames.length})`],
  ];

  container.innerHTML =
    `<div class="subtabs">${views.map(([k, lbl]) => `<button type="button" class="subtab-btn${k === activeRuleView ? ' active' : ''}" data-view="${k}">${esc(lbl)}</button>`).join('')}</div>` +
    `<div class="filter-bar"><input type="search" id="rules-filter" class="filter-input" placeholder="Filter by name, notation, POS, or member…"></div>` +
    `<div id="rules-list"></div>`;

  const filterEl = document.getElementById('rules-filter');
  const draw = () => {
    const q = (filterEl?.value || '').trim().toLowerCase();
    const listEl = document.getElementById('rules-list');
    if (activeRuleView === 'phonRules') {
      const items = rules.phonRules.filter((r) => !q || `${r.name} ${r.notation} ${r.description}`.toLowerCase().includes(q));
      listEl.innerHTML = items.length
        ? items
            .map(
              (r) =>
                `<div class="rule-card">` +
                `<div class="rule-card-head">` +
                `<div><span class="rule-order">#${r.order}</span><a href="#obj-${esc(r.guid)}" class="fw-obj-link" data-guid="${esc(r.guid)}"><strong>${esc(r.name)}</strong></a></div>` +
                `<div><span class="badge">${esc(r.direction)}</span>${r.disabled ? ' <span class="badge badge-warn">disabled</span>' : ''}</div>` +
                `</div>` +
                `<div class="rule-notation">${esc(r.notation)}</div>` +
                (r.description ? `<p style="margin:0.4rem 0 0;font-size:0.86rem;color:var(--text-muted)">${esc(r.description)}</p>` : '') +
                `</div>`,
            )
            .join('')
        : '<p style="color:var(--text-muted)">No matching phonological rules.</p>';
    } else if (activeRuleView === 'templates') {
      const items = rules.templates.filter((t) => !q || `${t.name} ${t.pos} ${t.prefixSlots.map((s) => s.name).join(' ')} ${t.suffixSlots.map((s) => s.name).join(' ')}`.toLowerCase().includes(q));
      listEl.innerHTML = items.length
        ? items
            .map((t) => {
              const slotHtml = (s) =>
                `<button type="button" class="slot-box${s.optional ? ' optional' : ''} fw-obj-link" data-guid="${esc(s.guid)}">${esc(s.name)}${s.optional ? '?' : ''}</button>`;
              const pre = t.prefixSlots.map(slotHtml).join('<span class="slot-plus">+</span>');
              const suf = t.suffixSlots.map(slotHtml).join('<span class="slot-plus">+</span>');
              return (
                `<div class="rule-card">` +
                `<div class="rule-card-head">` +
                `<a href="#obj-${esc(t.guid)}" class="fw-obj-link" data-guid="${esc(t.guid)}"><strong>${esc(t.name)}</strong></a>` +
                `<div>${t.pos ? `<span class="badge">${esc(t.pos)}</span> ` : ''}${t.final ? '<span class="badge badge-ok">final</span>' : '<span class="badge">non-final</span>'}${t.disabled ? ' <span class="badge badge-warn">disabled</span>' : ''}</div>` +
                `</div>` +
                `<div class="slot-strip">${pre ? `${pre}<span class="slot-plus">+</span>` : ''}<span class="slot-box stem">STEM</span>${suf ? `<span class="slot-plus">+</span>${suf}` : ''}</div>` +
                `</div>`
              );
            })
            .join('')
        : '<p style="color:var(--text-muted)">No matching affix templates.</p>';
    } else if (activeRuleView === 'inflClasses') {
      const items = rules.inflClasses.filter((ic) => !q || `${ic.name} ${ic.abbreviation} ${ic.pos} ${ic.description}`.toLowerCase().includes(q));
      listEl.innerHTML = items.length
        ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Abbrev</th><th>POS</th><th>Description</th></tr></thead><tbody>` +
          items
            .map(
              (ic) =>
                `<tr class="clickable fw-obj-link" data-guid="${esc(ic.guid)}"><td><strong>${esc(ic.name)}</strong></td><td><code>${esc(ic.abbreviation)}</code></td><td>${esc(ic.pos)}</td><td>${esc(ic.description)}</td></tr>`,
            )
            .join('') +
          `</tbody></table></div>`
        : '<p style="color:var(--text-muted)">No matching inflection classes.</p>';
    } else if (activeRuleView === 'adHocRules') {
      const items = rules.adHocRules.filter((ah) => !q || `${ah.first.label} ${ah.first.gloss} ${ah.rest.map((r) => `${r.label} ${r.gloss}`).join(' ')} ${ah.adjacency}`.toLowerCase().includes(q));
      listEl.innerHTML = items.length
        ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>First morpheme</th><th>Blocked with</th><th>Adjacency</th><th>Status</th></tr></thead><tbody>` +
          items
            .map(
              (ah) =>
                `<tr class="clickable fw-obj-link" data-guid="${esc(ah.guid)}">` +
                `<td class="vern-cell">${esc(ah.first.label)}${ah.first.gloss ? `<br><span style="font-weight:400;font-size:0.8rem;color:var(--text-muted)">${esc(ah.first.gloss)}</span>` : ''}</td>` +
                `<td>${ah.rest.map((r) => `<span class="vern-cell">${esc(r.label)}</span>${r.gloss ? ` (${esc(r.gloss)})` : ''}`).join(', ')}</td>` +
                `<td>${esc(ah.adjacency)}</td>` +
                `<td>${ah.disabled ? '<span class="badge badge-warn">disabled</span>' : '<span class="badge badge-ok">active</span>'}</td>` +
                `</tr>`,
            )
            .join('') +
          `</tbody></table></div>`
        : '<p style="color:var(--text-muted)">No matching ad hoc prohibitions.</p>';
    } else if (activeRuleView === 'naturalClasses') {
      const items = rules.naturalClasses.filter((nc) => !q || `${nc.name} ${nc.abbreviation} ${(nc.segments || []).join(' ')} ${(nc.features || []).join(' ')}`.toLowerCase().includes(q));
      listEl.innerHTML = items.length
        ? items
            .map(
              (nc) =>
                `<div class="rule-card">` +
                `<div class="rule-card-head">` +
                `<a href="#obj-${esc(nc.guid)}" class="fw-obj-link" data-guid="${esc(nc.guid)}"><strong>${esc(nc.name)}</strong></a>` +
                `<span class="badge">${esc(nc.abbreviation || nc.kind)}</span>` +
                `</div>` +
                `<div class="rule-notation">${esc(nc.segments ? nc.segments.join(' ') : (nc.features || []).join('; '))}</div>` +
                `</div>`,
            )
            .join('')
        : '<p style="color:var(--text-muted)">No matching natural classes.</p>';
    } else if (activeRuleView === 'compounds') {
      const items = rules.compounds.filter((c) => !q || `${c.name} ${c.leftPos} ${c.rightPos} ${c.resultPos}`.toLowerCase().includes(q));
      listEl.innerHTML = items.length
        ? items
            .map(
              (c) =>
                `<div class="rule-card">` +
                `<div class="rule-card-head">` +
                `<a href="#obj-${esc(c.guid)}" class="fw-obj-link" data-guid="${esc(c.guid)}"><strong>${esc(c.name)}</strong></a>` +
                `<span class="badge">${esc(c.kind)} · ${c.headLast ? 'head-last' : 'head-first'}</span>` +
                `</div>` +
                `<div class="rule-notation">${esc(c.leftPos || 'any')} + ${esc(c.rightPos || 'any')} → ${esc(c.resultPos || 'inherited')}</div>` +
                `</div>`,
            )
            .join('')
        : '<p style="color:var(--text-muted)">No compound rules defined in this grammar.</p>';
    } else if (activeRuleView === 'stemNames') {
      const items = rules.stemNames.filter((sn) => !q || `${sn.name} ${sn.pos} ${sn.regions.join(' ')}`.toLowerCase().includes(q));
      listEl.innerHTML = items.length
        ? items
            .map(
              (sn) =>
                `<div class="rule-card">` +
                `<div class="rule-card-head">` +
                `<a href="#obj-${esc(sn.guid)}" class="fw-obj-link" data-guid="${esc(sn.guid)}"><strong>${esc(sn.name)}</strong></a>` +
                `<span class="badge">${esc(sn.pos || 'POS')}</span>` +
                `</div>` +
                (sn.regions.length ? `<div class="rule-notation">${esc(sn.regions.join('; '))}</div>` : '') +
                `</div>`,
            )
            .join('')
        : '<p style="color:var(--text-muted)">No stem names defined in this grammar.</p>';
    }
  };

  for (const btn of container.querySelectorAll('.subtab-btn')) {
    btn.addEventListener('click', () => {
      activeRuleView = btn.dataset.view;
      for (const b of container.querySelectorAll('.subtab-btn')) b.classList.toggle('active', b === btn);
      draw();
    });
  }
  filterEl?.addEventListener('input', draw);
  draw();
}

// ---- Lexicon Tab ----
let lexRendered = false;

async function renderLexiconTab() {
  const container = document.getElementById('lexicon-container');
  if (!container || lexRendered) return;
  lexRendered = true;
  container.innerHTML = `<p style="color:var(--text-muted)">Loading lexicon…</p>`;
  const lex = await ensureLexicon();
  const posValues = [...new Set(lex.rows.map((r) => r[3]).filter(Boolean))].sort();

  container.innerHTML =
    `<div class="filter-bar">` +
    `<input type="search" id="lex-search" class="filter-input" placeholder="Search vernacular form or English gloss…">` +
    `<select id="lex-pos" class="filter-select"><option value="">All parts of speech (${posValues.length})</option>${posValues.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select>` +
    `</div>` +
    `<div id="lex-summary" style="font-size:0.84rem;color:var(--text-muted);margin-bottom:0.55rem"></div>` +
    `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Form</th><th>Gloss</th><th>POS</th><th>Type</th></tr></thead><tbody id="lex-tbody"></tbody></table></div>` +
    `<div class="pagination"><span id="lex-page-info"></span><div style="display:flex;gap:0.45rem"><button type="button" class="btn btn-sm" id="lex-prev">Previous</button><button type="button" class="btn btn-sm" id="lex-next">Next</button></div></div>`;

  const searchEl = document.getElementById('lex-search');
  const posEl = document.getElementById('lex-pos');
  const tbody = document.getElementById('lex-tbody');
  const sumEl = document.getElementById('lex-summary');
  const infoEl = document.getElementById('lex-page-info');
  const prevBtn = document.getElementById('lex-prev');
  const nextBtn = document.getElementById('lex-next');

  const draw = () => {
    const q = lexState.query.trim().toLowerCase();
    const pos = lexState.pos;
    const filtered = lex.rows.filter((r) => {
      if (pos && r[3] !== pos) return false;
      if (!q) return true;
      return r[1].toLowerCase().includes(q) || r[2].toLowerCase().includes(q);
    });
    const totalPages = Math.max(1, Math.ceil(filtered.length / lexState.pageSize));
    if (lexState.page >= totalPages) lexState.page = totalPages - 1;
    const start = lexState.page * lexState.pageSize;
    const slice = filtered.slice(start, start + lexState.pageSize);

    sumEl.textContent = `${filtered.length.toLocaleString()} of ${lex.rows.length.toLocaleString()} entries`;
    infoEl.textContent = `Page ${lexState.page + 1} of ${totalPages}`;
    prevBtn.disabled = lexState.page === 0;
    nextBtn.disabled = lexState.page + 1 >= totalPages;

    tbody.innerHTML = slice
      .map(
        ([g, f, gl, p, t]) =>
          `<tr class="clickable" data-guid="${esc(g)}"><td class="vern-cell">${esc(f)}</td><td>${esc(gl)}</td><td><code>${esc(p)}</code></td><td>${esc(t)}</td></tr>`,
      )
      .join('');

    for (const tr of tbody.querySelectorAll('tr[data-guid]')) {
      tr.addEventListener('click', () => openObject(tr.dataset.guid));
    }
  };

  let timer = null;
  searchEl?.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      lexState.query = searchEl.value;
      lexState.page = 0;
      draw();
    }, 90);
  });
  posEl?.addEventListener('change', () => {
    lexState.pos = posEl.value;
    lexState.page = 0;
    draw();
  });
  prevBtn?.addEventListener('click', () => {
    if (lexState.page > 0) {
      lexState.page--;
      draw();
    }
  });
  nextBtn?.addEventListener('click', () => {
    lexState.page++;
    draw();
  });

  draw();
}

// ---- Boot ----
const initialHash = (location.hash || '').replace(/^#/, '');
const validTabs = new Set(tabButtons.map((b) => b.dataset.tab));
if (validTabs.has(initialHash)) {
  activateTab(initialHash);
} else if (HAS_PACK && HAS_WASM) {
  initWorker();
}
