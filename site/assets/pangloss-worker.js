// Web Worker hosting a PanGloss WASM session so parsing and checking never block the UI thread.
import { msaIdsOf, readingsFromParse, slotsByMsa } from './card-core.js';
import { createSpellChecker } from './spell-check.js';

// One word's parse must not hold up the next request for long.
const GLOSS_TIMEOUT_MS = 2000;
let slots = null; // affix slots and features by MSA id, read once per grammar
let costTable = null; // optional CLDR keyboard cost table for suggest
let loadGen = 0;
let session = null;
let loadedLang = null;
let reqSeq = 0;

const spelling = createSpellChecker({
  segment(text) {
    const seg = checked(invoke({ op: 'segment', mode: 'words', text }));
    return Array.isArray(seg?.words) ? seg.words : [];
  },
  check(words) {
    const answer = checked(invoke({ op: 'check', checks: words.map((word) => ({ word })), casePolicy: 'written-then-lower' }));
    return Array.isArray(answer?.results) ? answer.results : [];
  },
  pause: () => new Promise((resolve) => setTimeout(resolve)),
});

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function fetchCostTable(costTableUrl) {
  if (!costTableUrl) return null;
  try {
    const resp = await fetch(costTableUrl);
    if (!resp.ok) return null;
    const data = await resp.json();
    return data && typeof data === 'object' && !Array.isArray(data) && data.schema === 'pangloss.costTable/1'
      ? data
      : null;
  } catch {
    return null;
  }
}

async function loadGrammar({ wasmUrl, packUrl, lang, costTableUrl }) {
  if (session && loadedLang === lang) {
    self.postMessage({ type: 'ready', lang, cached: true });
    return;
  }
  if (session) {
    try { session.free?.(); } catch { /* ignore */ }
    session = null;
    loadedLang = null;
    slots = null;
    costTable = null;
    spelling.clear();
  }

  const myGen = ++loadGen;
  costTable = null;
  fetchCostTable(costTableUrl).then((ct) => {
    if (myGen === loadGen && ct) costTable = ct;
  });

  self.postMessage({ type: 'status', message: 'Loading PanGloss WASM engine…' });
  const mod = await import(wasmUrl);
  if (typeof mod.default === 'function') {
    await mod.default();
  }

  self.postMessage({ type: 'status', message: `Downloading ${lang} grammar pack…` });
  const resp = await fetch(packUrl);
  if (!resp.ok) {
    throw new Error(`Pack unavailable (${resp.status} ${resp.statusText})`);
  }
  const contentLen = Number(resp.headers.get('content-length') || 0);
  if (contentLen > 0) {
    self.postMessage({ type: 'status', message: `Downloading grammar pack (${formatBytes(contentLen)})…` });
  }
  const packBuf = await resp.arrayBuffer();

  self.postMessage({ type: 'status', message: `Compiling grammar (${formatBytes(packBuf.byteLength)})…` });
  try {
    const builder = new mod.PanGlossSessionBuilder();
    const nextBuilder = builder.addPack(new Uint8Array(packBuf), null);
    session = (nextBuilder || builder).build();
  } catch (cause) {
    // The download worked and the engine refused the grammar, which the page explains differently.
    throw Object.assign(new Error(errorText(cause)), { engineRejected: true });
  }
  loadedLang = lang;

  let ready = null;
  try {
    ready = JSON.parse(session.ready());
  } catch { /* optional */ }

  self.postMessage({
    type: 'ready',
    lang,
    packBytes: packBuf.byteLength,
    engineVersion: ready?.engine?.version || '',
    grammarId: ready?.grammarId || '',
    capabilities: ready?.capabilities || [],
  });
}

function errorText(err) {
  return err?.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));
}

function invoke(payload) {
  const id = String(++reqSeq);
  const raw = session.call(JSON.stringify({ ...payload, id }));
  return JSON.parse(raw);
}

function checked(response) {
  if (response?.type === 'error') throw new Error(response.message || response.code || 'request refused');
  return response;
}

self.addEventListener('message', async (ev) => {
  const msg = ev.data || {};
  if (msg.type === 'init') {
    try {
      await loadGrammar(msg);
    } catch (err) {
      self.postMessage({
        type: 'init-error',
        error: errorText(err),
        engineRejected: Boolean(err?.engineRejected),
      });
    }
    return;
  }

  if (!session) {
    const type = msg.type === 'parse' ? 'parse-result' : 'op-result';
    self.postMessage({ type, reqId: msg.reqId, error: 'Grammar engine is not loaded yet.' });
    return;
  }

  if (msg.type === 'parse') {
    try {
      const t0 = performance.now();
      const parsed = invoke({
        op: 'parse',
        word: msg.word,
        analyses: true,
        casePolicy: 'written-then-lower',
      });
      let trace = null;
      if (msg.traceDetails) {
        trace = invoke({
          op: 'parse',
          word: msg.word,
          traceDetails: true,
          casePolicy: 'written-then-lower',
        });
      }
      const elapsedMs = Math.round(performance.now() - t0);
      self.postMessage({
        type: 'parse-result',
        reqId: msg.reqId,
        word: msg.word,
        response: parsed,
        trace,
        elapsedMs,
      });
    } catch (err) {
      self.postMessage({
        type: 'parse-result',
        reqId: msg.reqId,
        error: err?.message || String(err),
      });
    }
    return;
  }

  if (msg.type === 'scratchpad-check') {
    try {
      const t0 = performance.now();
      await spelling.run(msg.text, (progress) => {
        self.postMessage({
          type: 'scratchpad-check-result',
          reqId: msg.reqId,
          ...progress,
          elapsedMs: Math.round(performance.now() - t0),
        });
      });
    } catch (err) {
      self.postMessage({ type: 'scratchpad-check-result', reqId: msg.reqId, error: errorText(err) });
    }
    return;
  }

  if (msg.type === 'gloss') {
    try {
      const parsed = checked(invoke({
        op: 'parse',
        word: msg.word,
        analyses: true,
        casePolicy: 'written-then-lower',
        wordTimeoutMs: GLOSS_TIMEOUT_MS,
      }));
      const msaIds = msaIdsOf(parsed);
      const found = msaIds.length ? checked(invoke({ op: 'lexiconEntry', msaIds })) : null;
      slots ||= slotsByMsa(invoke({ op: 'templates' }));
      self.postMessage({
        type: 'gloss-result',
        word: msg.word,
        status: parsed.status || 'ok',
        readings: readingsFromParse(parsed, found?.entries, loadedLang, slots),
      });
    } catch (err) {
      self.postMessage({ type: 'gloss-result', word: msg.word, error: errorText(err) });
    }
    return;
  }

  if (msg.type === 'suggest') {
    try {
      const t0 = performance.now();
      const baseReq = {
        op: 'suggest',
        word: msg.word,
        maxSuggestions: msg.maxSuggestions || 8,
        maxEdits: msg.maxEdits,
        timeoutMs: msg.timeoutMs,
      };
      let res = invoke(costTable ? { ...baseReq, costTable } : baseReq);
      if (costTable && res?.type === 'error') {
        costTable = null;
        res = invoke(baseReq);
      }
      self.postMessage({
        type: 'suggest-result',
        reqId: msg.reqId,
        maxEdits: msg.maxEdits,
        word: msg.word,
        response: res,
        elapsedMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      self.postMessage({
        type: 'suggest-result',
        reqId: msg.reqId,
        maxEdits: msg.maxEdits,
        word: msg.word,
        error: err?.message || String(err),
      });
    }
    return;
  }

  if (msg.type === 'parse-batch') {
    try {
      const t0 = performance.now();
      const parsed = {};
      for (const word of msg.words || []) {
        parsed[word] = invoke({
          op: 'parse',
          word,
          analyses: true,
          casePolicy: 'written-then-lower',
        });
      }
      self.postMessage({
        type: 'parse-batch-result',
        reqId: msg.reqId,
        parsed,
        elapsedMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      self.postMessage({
        type: 'parse-batch-result',
        reqId: msg.reqId,
        error: err?.message || String(err),
      });
    }
    return;
  }
});
