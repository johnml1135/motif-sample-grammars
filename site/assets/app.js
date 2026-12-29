import { createGuideWords } from './guide-words.js';
import { sizeToConfirm } from './pack-size.js';
import { replaceWord, suggestionsToAppend } from './suggest-core.js';
import { createWordCards } from './word-cards.js';
import { shiftWords, wordIndexAt } from './scratch-text.js';

const root = document.getElementById('explorer-root');
if (!root) throw new Error('Missing #explorer-root');

const LANG = root.dataset.lang;
const HAS_PACK = root.dataset.hasPack === 'true';
const HAS_WASM = root.dataset.hasWasm === 'true';
const SUGGESTION_LIMIT = 8;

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
let packSizeToConfirm = sizeToConfirm(Number(root.dataset.packBytes)); // '' once agreed, or when small
let engineError = '';
let engineNotice = ''; // shown in place of parser output once the engine has failed
let parseSeq = 0;
let currentTrace = null;
let lexState = { query: '', pos: '', page: 0, pageSize: 100 };

// Scratchpad state
let spSeq = 0;
let spSuggSeq = 0; // bumping it drops every suggestion answer still on its way
let spSugg = null; // the search behind the open popover
let spBatchSeq = 0;
let spDebounce = null;
let spMode = 'spell'; // 'spell' | 'interlinear'
let spIlDisplay = 'both'; // 'glosses' | 'morphemes' | 'both'
let spWords = [];
let spResults = [];
let spSentText = ''; // the text of the check in flight
let spCheckedText = ''; // the text spWords and spResults describe
let spSelectedIdx = -1; // selected word occurrence index
let spPendingRun = false;
const spParseCache = new Map(); // unique word -> parse response
const spReadingChoice = new Map(); // word occurrence index -> reading index

// Pre-WASM fallback normalization until canonical live search moves to PanGloss.
function foldSearch(s, locale = 'en') {
  return String(s ?? '').normalize('NFC').toLocaleLowerCase(locale || undefined);
}

// Guide and Rules mix English metadata with vernacular terms, so match either locale fold.
function matchesMixedSearch(haystack, rawQuery) {
  if (!rawQuery) return true;
  const h = String(haystack ?? '');
  if (foldSearch(h, 'en').includes(foldSearch(rawQuery, 'en'))) return true;
  if (LANG && LANG !== 'en') return foldSearch(h, LANG).includes(foldSearch(rawQuery, LANG));
  return false;
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const wordCards = createWordCards({
  post: (message) => worker?.postMessage(message),
  esc,
  // The ids among `ids` that the object drawer can show.
  async linkable(ids) {
    const [objects] = await Promise.all([ensureObjects().catch(() => ({})), ensureLexicon().catch(() => null)]);
    return new Set(ids.filter((id) => objects[id.toLowerCase()] || cache.lexByGuid?.has(id.toLowerCase())));
  },
});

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

const guideWords = createGuideWords({ tryWord: (word) => sendWordToTry(word) });
// The keyboard's way into a row that opens on click; the click reaches the row.
const rowButton = (html) => `<button type="button" class="row-open">${html}</button>`;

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
  guideWords.close();
  if (tabId === 'rules') renderRulesTab();
  if (tabId === 'lexicon') renderLexiconTab();
  if (tabId === 'guide' || tabId === 'issues') guideWords.load();
  if ((tabId === 'try' || tabId === 'scratchpad') && HAS_PACK && HAS_WASM && !workerReady && !workerLoading) {
    initWorker();
  }
  if (tabId === 'scratchpad') {
    loadEditor();
    scheduleScratchpadRun(true);
  }
  try {
    history.replaceState(history.state, '', `#${tabId}`);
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

// What had the keyboard when the drawer opened, to give it back on closing.
let drawerOpener = null;
// On a phone the drawer covers the page, and the phone's Back should close it. A close watcher does
// that without touching the history, so addresses and Back elsewhere are as they were.
let drawerBack = null;
const drawerOnPhone = () => Boolean(window.matchMedia?.('(max-width: 600px)').matches);
// From this width the drawer stands beside the page (layout.css); below it, it covers the page.
const drawerDocked = () => Boolean(window.matchMedia?.('(min-width: 1600px)').matches);
const drawerChanged = () => document.dispatchEvent?.(new CustomEvent('drawer-change'));

function closeDrawer({ returnFocus = true } = {}) {
  if (!drawer.classList.contains('open') && !drawerOpener) return;
  // Someone who has moved on to the page beside the drawer keeps their place.
  const held = drawer.contains?.(document.activeElement) || document.activeElement === document.body;
  drawerBack?.destroy();
  drawerBack = null;
  drawer.classList.remove('open');
  backdrop.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  if (returnFocus && held && drawerOpener?.isConnected) drawerOpener.focus({ preventScroll: true });
  drawerOpener = null;
  drawerChanged();
}

// A drawer that covers the page keeps the keyboard inside it.
drawer?.addEventListener?.('keydown', (e) => {
  if (e.key !== 'Tab' || drawerDocked()) return;
  const stops = [...drawer.querySelectorAll('a[href], button:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')].filter(
    (el) => el.checkVisibility?.() ?? true,
  );
  const [from, to] = e.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]];
  if (document.activeElement !== from) return;
  e.preventDefault();
  to.focus();
});

drawerClose?.addEventListener('click', closeDrawer);
backdrop?.addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer();
});

function openDrawer() {
  const alreadyOpen = drawer.classList.contains('open');
  if (!alreadyOpen && !drawer.contains(document.activeElement)) drawerOpener = document.activeElement;
  drawer.classList.add('open');
  backdrop.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  if (!drawerBack && window.CloseWatcher && drawerOnPhone()) {
    drawerBack = new window.CloseWatcher();
    drawerBack.onclose = () => closeDrawer();
  }
  if (!drawer.contains?.(document.activeElement)) drawerClose?.focus?.({ preventScroll: true });
  drawerChanged();
}

function showDrawerError(id, message) {
  drawerKind.textContent = 'Error';
  drawerTitle.textContent = 'Could not load details';
  drawerSub.textContent = '';
  drawerBody.innerHTML =
    `<p class="notice">${esc(message)}</p>` +
    `<p><button type="button" class="btn btn-sm" id="drawer-retry-btn">Try again</button></p>` +
    `<div class="drawer-guid">GUID: ${esc(id)}</div>`;
  document.getElementById('drawer-retry-btn')?.addEventListener('click', () => openObject(id));
  openDrawer();
}

function showCard(card, fallbackGuid) {
  drawerKind.textContent = card.kind || 'Object';
  drawerTitle.textContent = card.name || fallbackGuid || 'Object';
  drawerSub.textContent = card.subtitle || '';
  const parts = [];
  if (card.anchor && document.getElementById(card.anchor)) {
    parts.push(`<p><a class="btn btn-sm drawer-goto" href="#${esc(card.anchor)}">Show in the Phonology tab</a></p>`);
  }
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
  for (const [label, links] of card.links || []) {
    const items = links.map(
      ([text, id]) => `<li><a href="#obj-${esc(id)}" class="fw-obj-link" data-guid="${esc(id)}">${esc(text)}</a></li>`,
    );
    parts.push(`<div class="card-links"><h4>${esc(label)}</h4><ul>${items.join('')}</ul></div>`);
  }
  if (card.tryWord) {
    parts.push(
      `<p style="margin-top:1rem;"><button type="button" class="btn btn-primary btn-sm" id="drawer-try-btn">Try "${esc(card.tryWord)}" in parser</button></p>`,
    );
  }
  if (!parts.length) parts.push('<p>The project file has no more details.</p>');
  parts.push(`<div class="drawer-guid">GUID: ${esc(card.guid || fallbackGuid || '')}</div>`);
  drawerBody.innerHTML = parts.join('');
  drawerBody.querySelector('.drawer-goto')?.addEventListener('click', (e) => {
    e.preventDefault();
    const target = document.getElementById(card.anchor);
    if (target?.classList?.contains('guide-section')) return goToSection(target, e.currentTarget);
    closeDrawer({ returnFocus: false });
    showSection(card.anchor);
    focusHeading(document.getElementById(card.anchor));
  });
  if (card.tryWord) {
    document.getElementById('drawer-try-btn')?.addEventListener('click', () => {
      closeDrawer({ returnFocus: false });
      sendWordToTry(card.tryWord);
      wordInput?.focus?.();
    });
  }
  openDrawer();
}

let openObjectSeq = 0;

async function openObject(guid) {
  if (!guid) return;
  const seq = ++openObjectSeq;
  const id = guid.toLowerCase();
  const from = document.activeElement;
  if (from && !drawer.contains?.(from)) drawerOpener = from;
  let objects;
  try {
    objects = await ensureObjects();
  } catch {
    if (seq !== openObjectSeq) return;
    showDrawerError(id, 'Object details could not be loaded. Check your connection and try again.');
    return;
  }
  if (seq !== openObjectSeq) return;
  if (objects[id]) {
    showCard(objects[id], id);
    return;
  }
  // Fallback: look up stem in lexicon.json
  try {
    await ensureLexicon();
  } catch {
    if (seq !== openObjectSeq) return;
    showDrawerError(id, 'Lexicon details could not be loaded. Check your connection and try again.');
    return;
  }
  if (seq !== openObjectSeq) return;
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
      description: 'This GUID is referenced in the Guide prose but was not found in this grammar (for example, a retired or renamed object).',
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
  const id = link.dataset.guid.toLowerCase();
  const section = document.querySelector(`.guide-section[data-record="${id}"]`) || document.getElementById(`issue-${id}`);
  if (section?.classList?.contains('guide-section')) goToSection(section, link);
  else openObject(id);
});

// ---- Following a link to a section of this page, and Back from it ----
const leftFrom = []; // the links followed, by the number kept in the history entry

function focusHeading(section) {
  const heading = section?.querySelector('h2, h3');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

function goToSection(section, link) {
  const from = drawer.contains(link) ? drawerOpener : link;
  closeDrawer({ returnFocus: false });
  const tab = tabButtons.find((b) => b.classList.contains('active'))?.dataset.tab;
  history.replaceState({ at: { tab, y: window.scrollY, from: leftFrom.push(from) - 1 } }, '');
  history.pushState(null, '', `#${section.id}`);
  showSection(section.id);
  focusHeading(section);
}

window.addEventListener('popstate', (e) => {
  const at = e.state?.at;
  if (!at) return;
  closeDrawer({ returnFocus: false });
  const url = location.href;
  activateTab(at.tab);
  history.replaceState(history.state, '', url); // showing the tab does not rename the entry
  // The link may stand in a part that has been closed since.
  for (const place of [leftFrom[at.from], document.getElementById(location.hash.slice(1))]) {
    const group = place?.closest('details');
    if (group) group.open = true;
  }
  window.scrollTo(0, at.y);
  leftFrom[at.from]?.focus?.({ preventScroll: true });
});

// ---- Section search (Grammar Guide and Issues) ----
for (const layout of document.querySelectorAll('.guide-layout')) {
  const search = layout.querySelector('.guide-search');
  const sections = [...layout.querySelectorAll('.guide-section')];
  const tocItems = [...layout.querySelectorAll('.toc-item')];
  search?.addEventListener('input', () => {
    const q = search.value.trim();
    const visible = new Set();
    for (const sec of sections) {
      const match = matchesMixedSearch(sec.dataset.search, q);
      sec.classList.toggle('hidden', !match);
      if (match) visible.add(sec.id);
    }
    for (const item of tocItems) {
      const anyChildVisible = [...item.querySelectorAll('.toc-item')].some((c) => visible.has(c.dataset.target));
      item.classList.toggle('hidden', Boolean(q) && !visible.has(item.dataset.target) && !anyChildVisible);
    }
    // Matches must not stay folded away in the closed group.
    if (q) for (const group of layout.querySelectorAll('details:not(.guide-records, .toc-records)')) group.open = true;
    // The decision records open only for a match of their own.
    for (const group of layout.querySelectorAll('.guide-records, .toc-records')) {
      const match = group.classList.contains('guide-records')
        ? group.querySelector('.guide-section:not(.hidden)')
        : !group.closest('.toc-item').classList.contains('hidden');
      group.classList.toggle('hidden', !match);
      if (q && match) group.open = true;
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

// Shown instead of loading, until the visitor agrees to a large download.
function askBeforeLoading() {
  const message = `The live parser for this grammar is not loaded yet (${packSizeToConfirm}).`;
  setStatus('', message);
  updateSpEngineStatus('', message);
  const notice =
    `<div class="notice"><p>This is a large grammar. Its live parser is a ${packSizeToConfirm} download and needs several hundred megabytes of memory, ` +
    `so it may not run on a phone. The other tabs work without it.</p>` +
    `<button type="button" class="btn btn-primary" data-load-engine>Load the parser (${packSizeToConfirm})</button></div>`;
  for (const place of [parseOutput, spStatusBar]) {
    if (!place) continue;
    place.innerHTML = notice;
    place.querySelector('[data-load-engine]').addEventListener('click', () => {
      const waiting = 'Loading the parser. This can take a while…';
      packSizeToConfirm = '';
      if (parseOutput) parseOutput.innerHTML = `<div class="parse-meta">${waiting}</div>`;
      if (spStatusBar) spStatusBar.textContent = waiting;
      updateSpEngineStatus('', waiting);
      initWorker();
      // The button is gone; keep the keyboard where the visitor was working.
      if (place === parseOutput) wordInput?.focus({ preventScroll: true });
      else focusScratchText();
    });
  }
}

function initWorker() {
  if (worker || !HAS_PACK || !HAS_WASM) return;
  if (packSizeToConfirm) {
    askBeforeLoading();
    return;
  }
  workerLoading = true;
  setStatus('', 'Initializing PanGloss WASM worker…');
  const workerUrl = new URL('../assets/pangloss-worker.js', location.href).href;
  const wasmUrl = new URL('../wasm/pg_wasm.js', location.href).href;
  const packUrl = new URL(`../packs/${LANG}.pgpack`, location.href).href;

  worker = new Worker(workerUrl, { type: 'module' });
  worker.addEventListener('message', async (ev) => {
    const msg = ev.data || {};
    if (wordCards.handleMessage(msg)) return;
    if (msg.type === 'status') {
      setStatus('', msg.message);
    } else if (msg.type === 'ready') {
      workerLoading = false;
      workerReady = true;
      const sizeKb = msg.packBytes ? `${(msg.packBytes / (1024 * 1024)).toFixed(2)} MB` : '';
      const ver = msg.engineVersion ? `PanGloss ${msg.engineVersion}` : 'PanGloss';
      setStatus('ready', `Ready · ${ver}${sizeKb ? ` · pack ${sizeKb}` : ''}`);
      if (parseBtn) parseBtn.disabled = false;
      updateSpEngineStatus('ready', `Ready · ${ver}${sizeKb ? ` · pack ${sizeKb}` : ''}`);
      if (pendingWord) {
        const w = pendingWord;
        pendingWord = null;
        runParse(w);
      } else if (parseOutput?.querySelector('.parse-meta')) {
        parseOutput.innerHTML = '';
      }
      if (spPendingRun) {
        spPendingRun = false;
        runScratchpad();
      }
    } else if (msg.type === 'init-error') {
      workerLoading = false;
      workerReady = false;
      if (msg.engineRejected) showGrammarRejected(msg.error);
      else showEngineError(`Could not load WASM engine: ${msg.error}`);
    } else if (msg.type === 'parse-result') {
      if (msg.reqId !== parseSeq) return;
      if (parseBtn) parseBtn.disabled = false;
      if (msg.error) {
        parseOutput.innerHTML = `<div class="notice">${esc(msg.error)}</div>`;
        return;
      }
      await renderParseResult(msg.word, msg.response, msg.trace, msg.elapsedMs);
    } else if (msg.type === 'scratchpad-check-result') {
      if (msg.reqId !== spSeq) return;
      await handleScratchpadCheckResult(msg);
    } else if (msg.type === 'suggest-result') {
      if (msg.reqId !== spSuggSeq) return;
      handleSuggestResult(msg);
    } else if (msg.type === 'parse-batch-result') {
      if (msg.reqId !== spBatchSeq) return;
      await handleScratchpadBatchResult(msg);
    }
  });
  worker.addEventListener('error', (err) => {
    workerLoading = false;
    showEngineError(`Worker error: ${err.message || 'failed to load worker'}`);
  });
  worker.postMessage({ type: 'init', wasmUrl, packUrl, lang: LANG });
}

let pendingWord = null;

// The engine does not retry, so nothing may be left saying it is still loading.
function showEngineError(message, notice = '') {
  engineError = message;
  engineNotice = notice;
  closeSuggestPopover();
  pendingWord = null;
  spPendingRun = false;
  setStatus('error', message);
  updateSpEngineStatus('error', message);
  if (parseOutput) parseOutput.innerHTML = engineNotice;
  if (spStatusBar) {
    if (engineNotice) spStatusBar.innerHTML = engineNotice;
    else spStatusBar.textContent = 'Live checking is not available for this grammar. The other tabs still work.';
  }
}

function showGrammarRejected(raw) {
  showEngineError(
    'The live parser does not work for this grammar yet.',
    `<div class="notice"><p>The live parser does not work for this grammar yet. The other tabs still work.</p>` +
      `<details><summary>Error from the engine</summary><pre class="trace-json">${esc(raw)}</pre></details></div>`,
  );
}

function sendWordToTry(word) {
  activateTab('try');
  if (wordInput) wordInput.value = word;
  runParse(word);
}

function runParse(rawWord) {
  const word = String(rawWord ?? wordInput?.value ?? '').trim();
  if (!word) return;
  if (engineError) {
    parseOutput.innerHTML = engineNotice || `<div class="notice">The live parser is not available for this grammar. The other tabs still work.</div>`;
    return;
  }
  if (!HAS_PACK || !HAS_WASM) {
    parseOutput.innerHTML =
      `<div class="notice">Live WASM parsing requires <code>packs/${esc(LANG)}.pgpack</code> and <code>wasm/pg_wasm.js</code>. ` +
      `All static tabs (Grammar Guide, Rules &amp; Morphology, Lexicon, Sources) are active.</div>`;
    return;
  }
  if (!workerReady) {
    pendingWord = word;
    if (!workerLoading) initWorker();
    if (packSizeToConfirm) return;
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

function resolveMorphInfo(m, morphIndex, richMorph = null) {
  const fRef = morphIndex.f?.[m.form] || null; // entryGuid OR [entryGuid, altForm]
  const fEntryGuid = Array.isArray(fRef) ? fRef[0] : fRef;
  const fAltForm = Array.isArray(fRef) ? fRef[1] : '';
  const lexRow = fEntryGuid ? cache.lexByGuid?.get(fEntryGuid) : null; // [guid, form, gloss, pos, morphType]
  const mInfo = morphIndex.m?.[m.msa] || null; // [pos, slotName, msaKind]

  const entryGuid = richMorph?.identity?.entryId || fEntryGuid || m.form || '';
  const text =
    richMorph?.form?.text ||
    fAltForm ||
    lexRow?.[1] ||
    m.guessedString ||
    (m.suppliedEntry ? m.suppliedEntry : (m.form || '?').slice(0, 8));
  const gloss = richMorph?.gloss?.text || lexRow?.[2] || '';
  const pos =
    richMorph?.msa?.category?.abbreviation ||
    richMorph?.msa?.category?.name ||
    mInfo?.[0] ||
    lexRow?.[3] ||
    '';
  const slotName = richMorph?.slot?.name || mInfo?.[1] || '';
  const msaKind = richMorph?.msa?.kind || mInfo?.[2] || '';
  const isAffix =
    msaKind === 'inflectional' ||
    msaKind === 'derivational' ||
    /prefix|suffix|infix|circumfix|clitic/i.test(lexRow?.[4] || '');
  return {
    entryGuid,
    text,
    gloss,
    pos,
    slotName,
    isAffix,
    guessed: Boolean(m.guessedString),
  };
}

export function shortenGloss(g) {
  if (!g) return '';
  const s = String(g).trim();
  // "variant of X" names words of the language, which a cut would turn into other words.
  if (s.startsWith('variant of ')) return `var. of ${s.slice('variant of '.length)}`;
  const first = s.split(/[;,]/)[0].trim();
  return first.length > 18 ? first.slice(0, 17) + '…' : first;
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
      const info = resolveMorphInfo(m, morphIndex, rich?.[mi] || null);
      parts.push(
        `<button type="button" class="morph-chip ${info.isAffix ? 'affix' : 'root'}" data-guid="${esc(info.entryGuid)}" title="${esc(info.gloss || info.text)}">` +
        `<span class="morph-form">${esc(info.text)}</span>` +
        `<span class="morph-gloss">${esc(info.gloss || (info.isAffix ? 'affix' : 'stem'))}</span>` +
        `<span class="morph-pos">${esc([info.pos, info.slotName].filter(Boolean).join(' · '))}</span>` +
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
let activeRuleView = 'templates';

async function renderRulesTab() {
  const container = document.getElementById('rules-container');
  if (!container || rulesRendered) return;
  rulesRendered = true;
  container.innerHTML = `<p style="color:var(--text-muted)">Loading rules and morphology…</p>`;
  let rules;
  try {
    rules = await ensureRules();
  } catch {
    rulesRendered = false;
    container.innerHTML = `<p class="notice">The rules and morphology could not be loaded. Open the tab again to retry.</p>`;
    return;
  }

  const views = [
    ['templates', `Affix templates (${rules.templates.length})`],
    ['inflClasses', `Inflection classes (${rules.inflClasses.length})`],
    ['adHocRules', `Ad hoc prohibitions (${rules.adHocRules.length})`],
    ['compounds', `Compounds (${rules.compounds.length})`],
    ['stemNames', `Stem names (${rules.stemNames.length})`],
  ];

  container.innerHTML =
    `<p class="muted">Phonemes, natural classes and phonological rules are in the <a href="#phonology">Phonology</a> tab.</p>` +
    `<div class="subtabs">${views.map(([k, lbl]) => `<button type="button" class="subtab-btn${k === activeRuleView ? ' active' : ''}" data-view="${k}">${esc(lbl)}</button>`).join('')}</div>` +
    `<div class="filter-bar"><input type="search" id="rules-filter" class="filter-input" spellcheck="false" autocomplete="off" placeholder="Filter by name, notation, POS, or member…"></div>` +
    `<div id="rules-list"></div>`;

  const filterEl = document.getElementById('rules-filter');
  const draw = () => {
    const q = (filterEl?.value || '').trim();
    const listEl = document.getElementById('rules-list');
    if (activeRuleView === 'templates') {
      const items = rules.templates.filter((t) => matchesMixedSearch(`${t.name} ${t.pos} ${t.prefixSlots.map((s) => s.name).join(' ')} ${t.suffixSlots.map((s) => s.name).join(' ')}`, q));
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
      const items = rules.inflClasses.filter((ic) => matchesMixedSearch(`${ic.name} ${ic.abbreviation} ${ic.pos} ${ic.description}`, q));
      // No column that is empty for every class.
      const described = rules.inflClasses.some((ic) => ic.description);
      listEl.innerHTML = items.length
        ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Abbrev</th><th>POS</th>${described ? '<th>Description</th>' : ''}</tr></thead><tbody>` +
          items
            .map(
              (ic) =>
                `<tr class="clickable fw-obj-link" data-guid="${esc(ic.guid)}"><td>${rowButton(`<strong>${esc(ic.name)}</strong>`)}</td><td><code>${esc(ic.abbreviation)}</code></td><td>${esc(ic.pos)}</td>${described ? `<td>${esc(ic.description)}</td>` : ''}</tr>`,
            )
            .join('') +
          `</tbody></table></div>`
        : '<p style="color:var(--text-muted)">No matching inflection classes.</p>';
    } else if (activeRuleView === 'adHocRules') {
      const items = rules.adHocRules.filter((ah) => matchesMixedSearch(`${ah.first.label} ${ah.first.gloss} ${ah.rest.map((r) => `${r.label} ${r.gloss}`).join(' ')} ${ah.adjacency}`, q));
      listEl.innerHTML = items.length
        ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>First morpheme</th><th>Blocked with</th><th>Adjacency</th><th>Status</th></tr></thead><tbody>` +
          items
            .map(
              (ah) =>
                `<tr class="clickable fw-obj-link" data-guid="${esc(ah.guid)}">` +
                `<td class="vern-cell">${rowButton(esc(ah.first.label))}${ah.first.gloss ? `<br><span style="font-weight:400;font-size:0.8rem;color:var(--text-muted)">${esc(ah.first.gloss)}</span>` : ''}</td>` +
                `<td>${ah.rest.map((r) => `<span class="vern-cell">${esc(r.label)}</span>${r.gloss ? ` (${esc(r.gloss)})` : ''}`).join(', ')}</td>` +
                `<td>${esc(ah.adjacency)}</td>` +
                `<td>${ah.disabled ? '<span class="badge badge-warn">disabled</span>' : '<span class="badge badge-ok">active</span>'}</td>` +
                `</tr>`,
            )
            .join('') +
          `</tbody></table></div>`
        : '<p style="color:var(--text-muted)">No matching ad hoc prohibitions.</p>';
    } else if (activeRuleView === 'compounds') {
      const items = rules.compounds.filter((c) => matchesMixedSearch(`${c.name} ${c.leftPos} ${c.rightPos} ${c.resultPos}`, q));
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
      const items = rules.stemNames.filter((sn) => matchesMixedSearch(`${sn.name} ${sn.pos} ${sn.regions.join(' ')}`, q));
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
  let lex;
  try {
    lex = await ensureLexicon();
  } catch {
    lexRendered = false;
    container.innerHTML = `<p class="notice">The lexicon could not be loaded. Open the tab again to retry.</p>`;
    return;
  }
  const posValues = [...new Set(lex.rows.map((r) => r[3]).filter(Boolean))].sort();

  container.innerHTML =
    `<div class="filter-bar">` +
    `<input type="search" id="lex-search" class="filter-input" spellcheck="false" autocomplete="off" placeholder="Search vernacular form or English gloss…">` +
    `<select id="lex-pos" class="filter-select" aria-label="Part of speech"><option value="">All parts of speech (${posValues.length})</option>${posValues.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select>` +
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
    const rawQ = lexState.query.trim();
    const qVern = foldSearch(rawQ, LANG);
    const qGloss = foldSearch(rawQ, 'en');
    const pos = lexState.pos;
    const filtered = lex.rows.filter((r) => {
      if (pos && r[3] !== pos) return false;
      if (!rawQ) return true;
      return foldSearch(r[1], LANG).includes(qVern) || foldSearch(r[2], 'en').includes(qGloss);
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
          `<tr class="clickable" data-guid="${esc(g)}"><td class="vern-cell">${rowButton(esc(f) || '(no form)')}</td><td>${esc(gl)}</td><td><code>${esc(p)}</code></td><td>${esc(t)}</td></tr>`,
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

// ---- Scratchpad (Spell Check + Vern-style Interlinear / Analysis View) ----
const spTextarea = document.getElementById('sp-textarea');
const spEngineStatus = document.getElementById('sp-engine-status');
const spStatusBar = document.getElementById('sp-statusbar');
const spAnnounce = document.getElementById('sp-announce');
const spSpellView = document.getElementById('sp-spell-view');
const spPreview = document.getElementById('sp-preview');
const spPopover = document.getElementById('sp-popover');
const spIlView = document.getElementById('sp-interlinear-view');
const spIlSurface = document.getElementById('sp-il-surface');
const spIlPanel = document.getElementById('sp-il-panel');
const spEditorBox = document.getElementById('sp-editor');
const spCardHost = document.getElementById('sp-card-host');
const spNextBtn = document.getElementById('sp-next-btn');
const spUndoBtn = document.getElementById('sp-undo-btn');

let spEditor = null; // the rich text editor, once loaded; the plain text box stands in until then
let spEditorLoading = null;
let spByTouch = false;
let spComposing = false; // an input method is composing in the plain text box
let spAnnounceTimer = null;
let spUndo = null; // { before, after } of the last replacement

const getScratchText = () => (spEditor ? spEditor.getText() : spTextarea?.value ?? '');

function setScratchText(text) {
  if (spEditor) spEditor.setText(text);
  else if (spTextarea) {
    spTextarea.value = text;
    scratchTextChanged(text);
  }
}

function focusScratchText() {
  if (spEditor) spEditor.focus();
  else spTextarea?.focus({ preventScroll: true });
}

function loadStyle(href) {
  return new Promise((resolve, reject) => {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href, onload: resolve, onerror: reject });
    // Before the site's sheet, whose rules then win.
    const own = document.querySelector('link[rel="stylesheet"]');
    if (own) own.before(link);
    else document.head.append(link);
  });
}

// The editor is fetched only once someone opens the Scratchpad.
function loadEditor() {
  if (!spEditorBox || !spTextarea) return null;
  spEditorLoading ||= Promise.all([import('./editor.js'), loadStyle(new URL('./editor.css', import.meta.url).href)])
    .then(async ([{ createTextEditor }]) => {
      // Taking the text box away in the middle of a composition would lose what is being composed.
      while (spComposing) {
        await new Promise((resolve) => spTextarea.addEventListener('compositionend', () => setTimeout(resolve), { once: true }));
      }
      replaceTextBox(createTextEditor);
    })
    .catch((error) => {
      spEditorBox.hidden = true;
      console.warn('The text editor did not load; the plain text box stays.', error);
    });
  return spEditorLoading;
}

// Scrolls `element` to a share of its height, once it is tall enough to scroll: the editor draws its text later.
function scrollWhenDrawn(element, share) {
  const observer = new ResizeObserver(() => {
    if (element.scrollHeight <= element.clientHeight) return;
    element.scrollTop = share * element.scrollHeight;
    observer.disconnect();
  });
  observer.observe(element);
}

// The visitor may be typing: the text, caret, selection, scroll and focus all move to the editor.
function replaceTextBox(createTextEditor) {
  const hadFocus = document.activeElement === spTextarea;
  const { selectionStart, selectionEnd } = spTextarea;
  // The editor's lines are not the box's height, so the scroll is carried as a share of the text.
  const scrolled = spTextarea.scrollTop / (spTextarea.scrollHeight || 1);
  spEditorBox.hidden = false;
  spEditor = createTextEditor(spEditorBox, spTextarea.value, {
    label: 'Scratchpad text',
    placeholder: spTextarea.placeholder,
    onChange: scratchTextChanged,
    onLookup: lookUpAtCaret,
  });
  spTextarea.hidden = true;
  document.querySelector('label[for="sp-textarea"]')?.setAttribute('hidden', '');
  if (spPreview) spPreview.hidden = true;
  if (spNextBtn) spNextBtn.hidden = false;
  wireEditor();
  // Someone typing is taken to the caret; someone reading stays at the same place in the text.
  if (hadFocus) spEditor.select(selectionStart, selectionEnd);
  else if (scrolled) scrollWhenDrawn(spEditor.element, scrolled);
  // A card opened from the preview has lost its word. Suggestions already offered keep their glosses.
  wordCards.close();
  paintSpelling();
}

// Results are read out once, after the visitor pauses; underlines say nothing to a screen reader.
function announce(message) {
  clearTimeout(spAnnounceTimer);
  if (!spAnnounce) return;
  if (!message) spAnnounce.textContent = '';
  else if (message !== spAnnounce.textContent) {
    spAnnounceTimer = setTimeout(() => { spAnnounce.textContent = message; }, 1000);
  }
}

function scratchTextChanged(text) {
  clearTimeout(spAnnounceTimer);
  if (spUndoBtn && spUndo?.after !== text) spUndoBtn.hidden = true;
  const selected = spSelectedIdx >= 0;
  closeSuggestPopover();
  if (spIlPanel) spIlPanel.style.display = 'none';
  spSelectedIdx = -1;
  if (spMode === 'spell' && workerReady) {
    // Marks away from the edit stay; those the edit reached wait for their new check.
    const flagged = spResults.filter((r) => isFlaggedSpellStatus(r?.status)).length;
    const kept = shiftWords(spWords, spResults, spCheckedText, text);
    spWords = kept.words;
    spResults = kept.results;
    spCheckedText = text;
    // No underlined word was reached: the editor has already moved the marks.
    if (spEditor && !selected && kept.results.filter((r) => isFlaggedSpellStatus(r?.status)).length === flagged) {
      spEditor.marksMoved(spellMarks());
    } else {
      paintSpelling();
    }
  }
  scheduleScratchpadRun(false);
}

/** Show the check on the text itself, or in the preview while there is no editor. */
function paintSpelling() {
  if (!spEditor) {
    if (spMode === 'spell') renderSpellCheckPreview(spCheckedText);
    return;
  }
  if (spMode !== 'spell' || spEditor.getText() !== spCheckedText) {
    spEditor.setMarks([]);
    return;
  }
  spEditor.setMarks(spellMarks(), spWords[spSelectedIdx] || null);
}

function spellMarks() {
  return spWords.flatMap((w, i) => {
    const status = spResults[i]?.status;
    if (!isFlaggedSpellStatus(status)) return [];
    return [{ start: w.start, end: w.end, color: status === 'misspelled' ? '#d9453b' : '#c07a10' }];
  });
}

/** The editor word under a screen point: its index, or -1. */
function editorWordAt(x, y) {
  if (spMode !== 'spell' || spEditor.getText() !== spCheckedText) return -1;
  const idx = wordIndexAt(spWords, spEditor.offsetAtPoint(x, y));
  if (idx < 0 || !spResults[idx]) return -1;
  // A point beyond the end of a line still has a nearest letter.
  const rects = [...(spEditor.rangeOf(spWords[idx].start, spWords[idx].end)?.getClientRects() || [])];
  return rects.some((r) => x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 3 && y <= r.bottom + 3) ? idx : -1;
}

function cardTarget(idx) {
  const { start, end, text } = spWords[idx];
  // Found again on each call: the editor redraws its text nodes.
  const anchor = {
    getClientRects: () => {
      const rects = [...(spEditor.rangeOf(start, end)?.getClientRects() || [])];
      const box = spEditor.element.getBoundingClientRect();
      return rects.filter((r) => r.bottom > box.top && r.top < box.bottom);
    },
    getBoundingClientRect: () => new DOMRect(),
  };
  return { key: start, word: text, anchor, host: spCardHost, returnFocus: () => spByTouch || focusScratchText() };
}

/** Suggestions for a word not recognised, the card for an accepted one. */
function lookUpWord(idx, { keyboard = false } = {}) {
  const status = spResults[idx]?.status;
  if (isFlaggedSpellStatus(status)) {
    openSuggestPopover(idx);
    if (keyboard) spPopover?.focus({ preventScroll: true });
    showPopover();
  } else if (status === 'accepted') {
    wordCards.openWord({ ...cardTarget(idx), focus: keyboard });
  }
}

// A popover taller than the screen is shown from its top, under the word it is about.
function showPopover() {
  if (!spPopover) return;
  const tall = spPopover.getBoundingClientRect().height > window.innerHeight * 0.65;
  spPopover.scrollIntoView({ block: tall ? 'start' : 'nearest' });
}

function lookUpAtCaret() {
  if (spMode !== 'spell' || spEditor.getText() !== spCheckedText) return;
  const idx = wordIndexAt(spWords, spEditor.caretOffset());
  if (idx >= 0) lookUpWord(idx, { keyboard: true });
}

function lookUpNextUnknown() {
  if (!spEditor || spEditor.getText() !== spCheckedText) return;
  const flagged = spWords.map((w, i) => i).filter((i) => isFlaggedSpellStatus(spResults[i]?.status));
  if (!flagged.length) {
    if (spStatusBar) spStatusBar.textContent = 'Every checked word is recognised.';
    announce('All words recognised.');
    return;
  }
  const from = spSelectedIdx >= 0 ? spSelectedIdx : -1;
  const caret = spEditor.caretOffset() ?? 0;
  const idx = flagged.find((i) => (from >= 0 ? i > from : spWords[i].end >= caret)) ?? flagged[0];
  spEditor.setCaret(spWords[idx].start);
  lookUpWord(idx, { keyboard: true });
}

function wireEditor() {
  const el = spEditor.element;
  el.addEventListener('pointerdown', (e) => {
    spByTouch = e.pointerType === 'touch';
    const idx = spByTouch ? editorWordAt(e.clientX, e.clientY) : -1;
    // A first tap on an underlined word shows its suggestions without the keyboard; a second tap types.
    const quiet = idx >= 0 && idx !== spSelectedIdx && isFlaggedSpellStatus(spResults[idx].status);
    if (quiet) el.setAttribute('inputmode', 'none');
    else el.removeAttribute('inputmode');
  });
  el.addEventListener('click', (e) => {
    if (!window.getSelection().isCollapsed) return;
    const idx = editorWordAt(e.clientX, e.clientY);
    if (idx < 0) return;
    const quiet = el.getAttribute('inputmode') === 'none';
    lookUpWord(idx);
    if (quiet) setTimeout(() => el.blur(), 0);
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const idx = e.buttons ? -1 : editorWordAt(e.clientX, e.clientY);
    wordCards.hoverWord(idx >= 0 && spResults[idx].status === 'accepted' ? cardTarget(idx) : null);
  });
  el.addEventListener('pointerleave', () => wordCards.hoverWord(null));
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !spSugg) return;
    claimEscape(e);
    dismissPopover();
  });
}

// One Escape closes one thing: a drawer beside the page stays open.
function claimEscape(e) {
  e.preventDefault();
  e.stopPropagation();
}

function dismissPopover() {
  closeSuggestPopover();
  spSelectedIdx = -1;
  paintSpelling();
}

spPopover?.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !spSugg) return;
  claimEscape(e);
  dismissPopover();
  focusScratchText();
});
spNextBtn?.addEventListener('click', lookUpNextUnknown);
spUndoBtn?.addEventListener('click', () => {
  spUndoBtn.hidden = true;
  if (spUndo && getScratchText() === spUndo.after) setScratchText(spUndo.before);
  spUndo = null;
});

function updateSpEngineStatus(kind, message) {
  if (!spEngineStatus) return;
  spEngineStatus.className = `engine-status ${kind || ''}`;
  spEngineStatus.innerHTML = `<span class="status-dot"></span><span>${esc(message)}</span>`;
}

function setScratchpadMode(mode) {
  spMode = mode === 'interlinear' ? 'interlinear' : 'spell';
  for (const btn of document.querySelectorAll('.sp-mode-btn')) {
    const on = btn.dataset.spMode === spMode;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (spSpellView) spSpellView.style.display = spMode === 'spell' ? 'block' : 'none';
  if (spIlView) spIlView.style.display = spMode === 'interlinear' ? 'block' : 'none';
  closeSuggestPopover();
  if (spIlPanel) spIlPanel.style.display = 'none';
  spSelectedIdx = -1;
  if (spNextBtn) spNextBtn.hidden = !spEditor || spMode !== 'spell';
  if (spEditor) paintSpelling();
  scheduleScratchpadRun(true);
}

function closeSuggestPopover() {
  spSuggSeq++;
  spSugg = null;
  wordCards.reset();
  if (spPopover) spPopover.style.display = 'none';
}

function scheduleScratchpadRun(immediate = false) {
  clearTimeout(spDebounce);
  if (immediate) {
    runScratchpad();
    return;
  }
  spDebounce = setTimeout(runScratchpad, 350);
}

function runScratchpad() {
  if (!spTextarea) return;
  const text = getScratchText();
  if (!HAS_PACK || !HAS_WASM) {
    if (spStatusBar) spStatusBar.textContent = 'Static preview mode — live spell check & interlinear analysis require the grammar .pgpack and pg_wasm.js.';
    if (spPreview) spPreview.textContent = text;
    if (spIlSurface) spIlSurface.innerHTML = `<p style="margin:0;color:var(--text-muted)">Static preview mode (WASM pack not bundled in this local build).</p>`;
    return;
  }
  if (engineError) return;
  if (!workerReady) {
    spPendingRun = true;
    if (!workerLoading) initWorker();
    if (packSizeToConfirm) return;
    if (spStatusBar) spStatusBar.textContent = 'Waiting for grammar pack to finish loading…';
    return;
  }
  if (!text.trim()) {
    spSeq++; // an answer still on its way belongs to text that is gone
    spWords = [];
    spResults = [];
    spCheckedText = text;
    announce('');
    if (spStatusBar) spStatusBar.textContent = 'Type or pick a sample sentence above.';
    if (spPreview) spPreview.innerHTML = '';
    if (spIlSurface) spIlSurface.innerHTML = '';
    closeSuggestPopover();
    paintSpelling();
    if (spIlPanel) spIlPanel.style.display = 'none';
    return;
  }
  const reqId = ++spSeq;
  if (spStatusBar) spStatusBar.textContent = spMode === 'spell' ? 'Checking spelling…' : 'Analyzing words…';
  spSentText = text;
  worker.postMessage({ type: 'scratchpad-check', reqId, text });
}

function replaceOccurrenceInScratchpad(word, replacement) {
  const before = getScratchText();
  const replaced = replaceWord(before, spCheckedText, word, replacement);
  closeSuggestPopover();
  spSelectedIdx = -1;
  // A refusal changes nothing; the check below brings the marks back in step.
  if (replaced !== null) {
    spUndo = { before, after: replaced };
    if (spEditor) {
      spEditor.replace(word.start, word.end, replacement);
      if (!spByTouch) spEditor.focus();
    } else {
      setScratchText(replaced);
    }
    if (spUndoBtn) spUndoBtn.hidden = false;
  }
  scheduleScratchpadRun(true);
}

function formatForeignLetters(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map((x) => (typeof x === 'string' ? x : x?.letter ? `${x.letter}${x.script ? ` (${x.script})` : ''}` : ''))
    .filter(Boolean)
    .join(', ');
}

// The parser's "misspelled" only means this grammar could not parse the word.
function scratchStatusLabel(status) {
  return status === 'misspelled' ? 'not recognised' : status;
}

function isFlaggedSpellStatus(status) {
  return status === 'misspelled' || status === 'wrong-script' || status === 'incomplete';
}

function wordClassForStatus(status) {
  if (status === 'misspelled') return 'sp-word sp-word-misspelled';
  if (status === 'wrong-script') return 'sp-word sp-word-wrong-script';
  if (status === 'incomplete') return 'sp-word sp-word-incomplete';
  return 'sp-word';
}

function renderSpellCheckPreview(text) {
  if (!spPreview) return;
  wordCards.close();
  let html = '';
  let cursor = 0;
  spWords.forEach((w, idx) => {
    const start = Math.max(cursor, w.start);
    const end = Math.max(start, w.end);
    if (start > cursor) html += esc(text.slice(cursor, start));
    const r = spResults[idx] || { status: 'unchecked' };
    const status = r.status || 'accepted';
    const sel = idx === spSelectedIdx ? ' sp-word-selected' : '';
    const foreignText = formatForeignLetters(r.foreignLetters);
    const titleAttr =
      status === 'incomplete'
        ? ` title="Incomplete check${r.limits ? ` (${esc(JSON.stringify(r.limits))})` : ''}"`
        : status === 'wrong-script'
          ? ` title="Unexpected script characters${foreignText ? `: ${esc(foreignText)}` : ''}"`
          : status === 'other-script'
            ? ` title="Other script${foreignText ? `: ${esc(foreignText)}` : ''}"`
            : status === 'misspelled'
              ? ` title="Spelling suggestions"`
              : '';
    if (status === 'accepted') {
      html += `<span class="${wordClassForStatus(status)}${sel}" data-sp-word="${idx}" tabindex="0">${esc(text.slice(start, end))}</span>`;
    } else if (!isFlaggedSpellStatus(status)) {
      html += `<span class="${wordClassForStatus(status)}${sel}"${titleAttr}>${esc(text.slice(start, end))}</span>`;
    } else {
      html += `<span class="${wordClassForStatus(status)}${sel}" data-sp-idx="${idx}" role="button" tabindex="0"${titleAttr}>${esc(text.slice(start, end))}</span>`;
    }
    cursor = end;
  });
  if (cursor < text.length) html += esc(text.slice(cursor));
  spPreview.innerHTML = html;

  for (const el of spPreview.querySelectorAll('[data-sp-word]')) {
    wordCards.attachWord(el, spWords[Number(el.dataset.spWord)].text);
  }

  for (const el of spPreview.querySelectorAll('[data-sp-idx]')) {
    const open = () => openSuggestPopover(Number(el.dataset.spIdx));
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
        // The word was redrawn; put the keyboard at the start of its popover.
        spPopover?.focus({ preventScroll: true });
      }
    });
  }
}

function openSuggestPopover(idx) {
  const w = spWords[idx];
  const r = spResults[idx];
  // The preview lags the textarea until the next check answers; its offsets are no use until then.
  if (!w || !r || !spPopover || getScratchText() !== spCheckedText) return;
  spSelectedIdx = idx;
  wordCards.reset();
  paintSpelling();

  const fixWord = r.fix?.word;
  const headerHtml =
    `<div class="sp-popover-head">` +
    `<div><strong>${esc(w.text)}</strong> <span class="badge ${r.status === 'misspelled' ? 'badge-danger' : 'badge-warn'}">${esc(scratchStatusLabel(r.status))}</span></div>` +
    `<button type="button" class="btn btn-sm" id="sp-pop-close">Close</button>` +
    `</div>`;

  const quickFixHtml = fixWord ? '<div class="sp-fix"><span>Script fix:</span></div>' : '';
  const noGlossHtml = `<div class="wc-none wc-typed">No gloss for “${esc(w.text)}”: ${
    r.status === 'incomplete' ? 'the parse did not finish.' : 'this grammar cannot parse it.'
  }</div>`;

  const foreignText = formatForeignLetters(r.foreignLetters);
  const infoHtml =
    r.status === 'wrong-script' && foreignText
      ? `<div style="font-size:0.84rem;color:var(--text-muted);margin-bottom:0.4rem">Foreign letters: ${esc(foreignText)}</div>`
      : r.status === 'incomplete'
        ? `<div style="font-size:0.84rem;color:var(--text-muted);margin-bottom:0.4rem">Parser reached a limit before completing this word.</div>`
        : '';

  spPopover.setAttribute('tabindex', '-1');
  spPopover.setAttribute('aria-label', `Spelling suggestions for ${w.text}`);
  spPopover.innerHTML = `${headerHtml}${noGlossHtml}${infoHtml}${quickFixHtml}<div id="sp-sugg-area" style="font-size:0.86rem;color:var(--text-muted)">Loading suggestions…</div>`;
  spPopover.style.display = 'block';
  document.getElementById('sp-pop-close')?.addEventListener('click', () => {
    dismissPopover();
    if (!spByTouch) focusScratchText();
  });
  if (fixWord) {
    spPopover.querySelector('.sp-fix').append(
      wordCards.suggestionTile({ word: fixWord, kind: 'script' }, w.text, {
        onPick: (chosen) => replaceOccurrenceInScratchpad(w, chosen),
      }),
    );
  }

  spSugg = { reqId: ++spSuggSeq, word: w, shown: new Set(), elapsedMs: 0 };
  requestSuggestions(1);
}

// One edit is searched first. Two edits can take the whole time limit and cannot be cancelled,
// so that search runs only when asked for.
function requestSuggestions(maxEdits) {
  worker.postMessage({
    type: 'suggest',
    reqId: spSugg.reqId,
    word: spSugg.word.text,
    maxSuggestions: SUGGESTION_LIMIT,
    maxEdits,
    timeoutMs: 5000,
  });
}

function handleSuggestResult(msg) {
  const area = document.getElementById('sp-sugg-area');
  if (!area || !spSugg) return;
  const first = msg.maxEdits === 1;
  const error = msg.error || (msg.response?.type === 'error' ? msg.response.message || 'unknown error' : '');
  if (error) {
    if (first) area.textContent = `Could not fetch suggestions: ${error}`;
    else renderSuggestStatus(area, `The wider search failed: ${error}`);
    return;
  }
  const group = msg.response?.results?.[0];
  if (first) {
    area.innerHTML = '<div class="sp-sugg-note" role="status"></div><div class="sp-sugg-list"></div>';
  }
  const list = area.querySelector('.sp-sugg-list');
  const { word } = spSugg;
  const search = {
    maxEdits: group?.maxEditsApplied ?? msg.response?.maxEditsApplied,
    elapsedMs: msg.elapsedMs,
    timedOut: group?.stopReason === 'deadline',
  };
  // Only append: a chip already on screen must not move under the pointer.
  for (const s of suggestionsToAppend(spSugg.shown, group?.suggestions || [], SUGGESTION_LIMIT)) {
    spSugg.shown.add(s.word);
    list.append(
      wordCards.suggestionTile(s, word.text, {
        search,
        onPick: (chosen) => replaceOccurrenceInScratchpad(word, chosen),
      }),
    );
  }
  spSugg.elapsedMs += msg.elapsedMs || 0;
  spSugg.maxEdits = group?.maxEditsApplied ?? msg.response?.maxEditsApplied;
  spSugg.timedOut = group?.stopReason === 'deadline';
  const screen = msg.response?.screen;
  // Without its screen the engine searches no further than one edit.
  const canSearchFurther = !screen || screen === 'used' || screen === 'building' || group?.complete === false;
  renderSuggestStatus(area);
  // The tiles make the popover taller than it was when the word was chosen.
  if (first && spEditor) showPopover();
  if (first && group?.status !== 'accepted' && spSugg.shown.size < SUGGESTION_LIMIT && canSearchFurther) {
    const further = document.createElement('button');
    further.type = 'button';
    further.className = 'btn btn-sm sp-look-further';
    further.textContent = 'Look further';
    const hint = document.createElement('span');
    hint.className = 'sp-sugg-note';
    hint.textContent = ' Searches two edits away; this can take a few seconds.';
    const row = document.createElement('div');
    row.append(further, hint);
    area.append(row);
    further.addEventListener('click', () => {
      row.remove();
      renderSuggestStatus(area, '', true);
      requestSuggestions(2);
    });
  }
}

function renderSuggestStatus(area, problem = '', searching = false) {
  const { shown, elapsedMs, maxEdits, timedOut } = spSugg;
  const note = area.querySelector('.sp-sugg-note');
  const further = searching ? ' <span class="sp-sugg-further">Looking further…</span>' : '';
  let text;
  if (shown.size) {
    text = `Suggestions (${elapsedMs} ms) — choose one to replace the word:`;
    if (!searching && timedOut) text += ' (the search reached its time limit, so the list may be incomplete)';
  } else if (searching) {
    text = 'No suggestions yet.';
  } else if (timedOut) {
    text = 'No suggestions found before the time limit. The search did not finish.';
  } else if (problem) {
    text = 'No suggestions found.';
  } else {
    text = `No suggestions found${maxEdits ? ` (within ${maxEdits} edit${maxEdits === 1 ? '' : 's'})` : ''}.`;
  }
  note.innerHTML = `${esc(problem ? `${text} ${problem}` : text)}${further}`;
}

async function handleScratchpadCheckResult(msg) {
  if (msg.error) {
    if (spStatusBar) spStatusBar.textContent = `Check failed: ${msg.error}`;
    announce('The check failed.');
    return;
  }
  // Typed since this check was sent: the debounced check that follows is the one to show.
  if (getScratchText() !== spSentText) return;
  const selected = spCheckedText === spSentText ? spWords[spSelectedIdx]?.start : undefined;
  spCheckedText = spSentText;
  spWords = msg.words || [];
  spResults = msg.results || [];
  spSelectedIdx = selected === undefined ? -1 : spWords.findIndex((w) => w.start === selected);

  const counts = { accepted: 0, misspelled: 0, 'wrong-script': 0, incomplete: 0 };
  for (const r of spResults) {
    if (!r) continue;
    const k = r?.status || 'accepted';
    counts[k] = (counts[k] || 0) + 1;
  }
  const parts = [`${spWords.length} word${spWords.length === 1 ? '' : 's'}`, `${counts.accepted} accepted`];
  if (counts.misspelled) parts.push(`${counts.misspelled} not recognised`);
  if (counts['wrong-script']) parts.push(`${counts['wrong-script']} wrong script`);
  if (counts['other-script']) parts.push(`${counts['other-script']} other script`);
  if (counts.incomplete) parts.push(`${counts.incomplete} incomplete`);
  if (msg.pending) parts.push(`checking ${msg.pending} more`);
  else if (Number.isFinite(msg.elapsedMs)) parts.push(`${msg.elapsedMs} ms`);
  if (spStatusBar) spStatusBar.textContent = parts.join(' · ');
  if (spMode === 'spell' && !msg.pending) {
    const flagged = spResults.filter((r) => isFlaggedSpellStatus(r?.status)).length;
    announce(flagged ? `${flagged} word${flagged === 1 ? '' : 's'} not recognised.` : 'All words recognised.');
  }

  if (spMode === 'spell') {
    paintSpelling();
    return;
  }
  if (msg.pending) return;

  // Interlinear mode: deduplicate unique words and parse uncached ones in batch
  await Promise.all([
    ensureMorphIndex().catch(() => ({ f: {}, m: {} })),
    ensureLexicon().catch(() => null),
  ]);
  const missing = [...new Set(spWords.map((w) => w.text))].filter((w) => !spParseCache.has(w));
  if (missing.length === 0) {
    renderInterlinearView(spCheckedText);
    return;
  }
  renderInterlinearView(spCheckedText); // immediate skeleton with cached words
  const reqId = ++spBatchSeq;
  worker.postMessage({ type: 'parse-batch', reqId, words: missing });
}

async function handleScratchpadBatchResult(msg) {
  if (msg.error) {
    if (spStatusBar) spStatusBar.textContent = `Analysis failed: ${msg.error}`;
    return;
  }
  for (const [w, res] of Object.entries(msg.parsed || {})) {
    spParseCache.set(w, res);
  }
  if (spMode === 'interlinear') {
    renderInterlinearView(spCheckedText);
  }
}

function renderInterlinearView(text) {
  if (!spIlSurface) return;
  const morphIndex = cache.morphIndex || { f: {}, m: {} };

  // Split words into line groups based on exact newline boundaries in `text`
  const lineRanges = [];
  let ls = 0;
  while (true) {
    const nl = text.indexOf('\n', ls);
    if (nl === -1) {
      lineRanges.push([ls, text.length]);
      break;
    }
    lineRanges.push([ls, nl]);
    ls = nl + 1;
  }

  let wCursor = 0;
  const linesHtml = lineRanges.map(([start, end]) => {
    const items = [];
    let pos = start;
    while (wCursor < spWords.length && spWords[wCursor].start < end) {
      const idx = wCursor++;
      const w = spWords[idx];
      if (w.start > pos) {
        const gap = text.slice(pos, w.start).trim();
        if (gap) items.push(`<span class="il-punct">${esc(gap)}</span>`);
      }
      const pRes = spParseCache.get(w.text);
      const analyses = Array.isArray(pRes?.analyses) ? pRes.analyses : null;
      const readingIdx = analyses && analyses.length ? (spReadingChoice.get(idx) || 0) % analyses.length : 0;
      const activeAnalysis = analyses && analyses.length ? analyses[readingIdx] : null;
      const morphs = activeAnalysis ? (activeAnalysis.morphs || []).map((m) => resolveMorphInfo(m, morphIndex)) : [];
      const isUnparsed = analyses !== null && analyses.length === 0;
      const isSel = idx === spSelectedIdx;

      const morphLine = morphs.map((m) => m.text).join('-');
      const glossLine = morphs.map((m) => shortenGloss(m.gloss) || m.pos || '?').join('-');

      items.push(
        `<div class="il-word-card${isUnparsed ? ' is-unparsed' : ''}${isSel ? ' is-selected' : ''}" data-il-idx="${idx}" role="button" tabindex="0">` +
        `<div class="il-w-head">` +
        `<span class="il-w-surface">${esc(w.text)}</span>` +
        (analyses && analyses.length > 1
          ? `<button type="button" class="il-reading-btn" data-cycle-idx="${idx}" title="Cycle analysis (${readingIdx + 1} of ${analyses.length})">${readingIdx + 1}/${analyses.length} ▾</button>`
          : '') +
        `</div>` +
        (isUnparsed
          ? `<span class="il-w-miss">unparsed — click for fixes</span>`
          : !analyses
            ? `<span class="il-w-gloss">…</span>`
            : `${spIlDisplay === 'morphemes' || spIlDisplay === 'both' ? `<span class="il-w-morphs">${esc(morphLine)}</span>` : ''}` +
              `${spIlDisplay === 'glosses' || spIlDisplay === 'both' ? `<span class="il-w-gloss" title="${esc(morphs.map((m) => m.gloss || m.text).join(' - '))}">${esc(glossLine)}</span>` : ''}`) +
        `</div>`,
      );
      pos = w.end;
    }
    if (pos < end) {
      const tail = text.slice(pos, end).trim();
      if (tail) items.push(`<span class="il-punct">${esc(tail)}</span>`);
    }
    return `<div class="il-line">${items.join('')}</div>`;
  });

  spIlSurface.innerHTML = linesHtml.join('');

  for (const btn of spIlSurface.querySelectorAll('[data-cycle-idx]')) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.cycleIdx);
      const w = spWords[idx];
      const count = spParseCache.get(w?.text)?.analyses?.length || 1;
      spReadingChoice.set(idx, ((spReadingChoice.get(idx) || 0) + 1) % count);
      renderInterlinearView(spCheckedText);
      if (spSelectedIdx === idx) renderAnalysisPanel(idx);
    });
  }

  for (const card of spIlSurface.querySelectorAll('[data-il-idx]')) {
    const open = () => {
      const idx = Number(card.dataset.ilIdx);
      const w = spWords[idx];
      const pRes = spParseCache.get(w?.text);
      if (pRes && Array.isArray(pRes.analyses) && pRes.analyses.length === 0) {
        // Jump to Spell Check suggestions for unparsed word
        setScratchpadMode('spell');
        openSuggestPopover(idx);
        return;
      }
      spSelectedIdx = idx;
      renderInterlinearView(spCheckedText);
      renderAnalysisPanel(idx);
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  }
}

function renderAnalysisPanel(idx) {
  if (!spIlPanel) return;
  const w = spWords[idx];
  if (!w) {
    spIlPanel.style.display = 'none';
    return;
  }
  const pRes = spParseCache.get(w.text);
  const analyses = Array.isArray(pRes?.analyses) ? pRes.analyses : [];
  const morphIndex = cache.morphIndex || { f: {}, m: {} };

  if (!analyses.length) {
    spIlPanel.style.display = 'none';
    return;
  }

  const readingsHtml = analyses
    .map((a, rIdx) => {
      const morphs = (a.morphs || []).map((m) => resolveMorphInfo(m, morphIndex));
      return (
        `<div class="flex-reading">` +
        `<div class="flex-reading-lbl">Analysis ${rIdx + 1} of ${analyses.length}</div>` +
        `<table class="flex-table">` +
        `<tbody>` +
        `<tr class="flex-row-morphs"><th class="flex-label" scope="row">Morphemes</th>` +
        morphs
          .map(
            (m) =>
              `<td class="flex-col${m.guessed ? ' flex-col-guessed' : ''}"><button type="button" class="flex-cell-btn" data-guid="${esc(m.entryGuid)}">${esc(m.text)}</button></td>`,
          )
          .join('') +
        `</tr>` +
        `<tr class="flex-row-gloss"><th class="flex-label" scope="row">Gloss</th>` +
        morphs
          .map(
            (m) =>
              `<td class="flex-col${m.guessed ? ' flex-col-guessed' : ''}">${esc(shortenGloss(m.gloss) || '—')}</td>`,
          )
          .join('') +
        `</tr>` +
        `<tr class="flex-row-cat"><th class="flex-label" scope="row">Category</th>` +
        morphs
          .map(
            (m) =>
              `<td class="flex-col${m.guessed ? ' flex-col-guessed' : ''}">${esc(m.pos || '—')}</td>`,
          )
          .join('') +
        `</tr>` +
        `</tbody></table></div>`
      );
    })
    .join('');

  spIlPanel.innerHTML =
    `<div class="il-panel-head">` +
    `<h3>${esc(w.text)}</h3>` +
    `<span style="font-size:0.82rem;color:var(--text-muted)">${analyses.length} analysis${analyses.length === 1 ? '' : 'es'} · click any morpheme to inspect</span>` +
    `<button type="button" class="btn btn-sm" id="il-panel-close">Close</button>` +
    `</div>` +
    readingsHtml;
  spIlPanel.style.display = 'block';

  document.getElementById('il-panel-close')?.addEventListener('click', () => {
    spIlPanel.style.display = 'none';
    spSelectedIdx = -1;
    renderInterlinearView(spCheckedText);
  });
  for (const btn of spIlPanel.querySelectorAll('.flex-cell-btn[data-guid]')) {
    btn.addEventListener('click', () => openObject(btn.dataset.guid));
  }
}

spTextarea?.addEventListener('input', () => scratchTextChanged(spTextarea.value));
spTextarea?.addEventListener('compositionstart', () => { spComposing = true; });
spTextarea?.addEventListener('compositionend', () => { spComposing = false; });
for (const btn of document.querySelectorAll('.sp-mode-btn')) {
  btn.addEventListener('click', () => setScratchpadMode(btn.dataset.spMode));
}
for (const btn of document.querySelectorAll('.il-display-btn')) {
  btn.addEventListener('click', () => {
    spIlDisplay = btn.dataset.ilDisplay;
    for (const b of document.querySelectorAll('.il-display-btn')) {
      b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    }
    if (spMode === 'interlinear') renderInterlinearView(spCheckedText);
  });
}
for (const btn of document.querySelectorAll('.sp-sample-btn')) {
  btn.addEventListener('click', () => {
    spReadingChoice.clear();
    setScratchText(btn.dataset.text || '');
    scheduleScratchpadRun(true);
  });
}
document.getElementById('sp-clear-btn')?.addEventListener('click', () => {
  spReadingChoice.clear();
  setScratchText('');
  scheduleScratchpadRun(true);
});

// ---- Links to a Guide section, an issue or a phonology item (in-page or from a shared URL) ----
function showSection(id) {
  // Older `obj-` addresses of phonology items lead to the item too.
  const anchor = id.replace(/^obj-/, 'ph-');
  const section = /^(sec|issue|ph)-/.test(anchor) ? document.getElementById(anchor) : null;
  if (!section) return false;
  activateTab(section.closest('.tab-panel').dataset.tabPanel);
  // A search that has filtered the section away is cleared.
  const search = section.classList.contains('hidden') && section.closest('.guide-layout')?.querySelector('.guide-search');
  if (search) {
    search.value = '';
    search.dispatchEvent(new Event('input'));
  }
  const listed = section.closest('.guide-layout')?.querySelector(`.toc-link[href="#${anchor}"]`);
  for (const group of [section.closest('details'), listed?.closest('details')]) if (group) group.open = true;
  try {
    history.replaceState(history.state, '', `#${anchor}`);
  } catch { /* ignore */ }
  section.dispatchEvent(new CustomEvent('show-section', { bubbles: true }));
  section.scrollIntoView();
  return true;
}
// Choosing the same link again changes no hash, so show its target directly.
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href^="#ph-"], a[href^="#sec-"]');
  if (link && link.getAttribute('href') === location.hash) showSection(location.hash.slice(1));
});
const validTabs = new Set(tabButtons.map((b) => b.dataset.tab));

function routeHash(rawHash, { onBoot = false } = {}) {
  const id = (rawHash || '').replace(/^#/, '');
  // A Guide link to another section reads `#obj-<its record>`: it shows the section.
  const linkedRecord = id.startsWith('obj-')
    ? document.querySelector(`.guide-section[data-record="${CSS.escape(id.slice('obj-'.length).toLowerCase())}"]`)
    : null;
  if (showSection(linkedRecord?.id ?? id)) {
    if (!onBoot) closeDrawer({ returnFocus: false });
    return true;
  }
  if (id.startsWith('obj-')) {
    // A link from the Rules tab, opened on its own: that tab, with the object in the drawer.
    if (onBoot) {
      activateTab('rules');
      try {
        history.replaceState(history.state, '', `#${id}`);
      } catch { /* ignore */ }
    }
    openObject(id.slice('obj-'.length));
    return true;
  }
  if (validTabs.has(id)) {
    if (!onBoot) closeDrawer({ returnFocus: false });
    activateTab(id);
    return true;
  }
  // Not every grammar has issues; an old link then shows the first tab.
  if (id === 'issues' && tabButtons.length) {
    if (!onBoot) closeDrawer({ returnFocus: false });
    activateTab(tabButtons[0].dataset.tab);
    return true;
  }
  return false;
}

window.addEventListener('hashchange', () => {
  // Back to where a link was followed from: popstate has already put the page there.
  if (history.state?.at) return;
  routeHash(location.hash);
});

// ---- Boot ----
if (!routeHash(location.hash, { onBoot: true }) && HAS_PACK && HAS_WASM) {
  initWorker();
}
