// Web Worker hosting a PanGloss WASM session so parsing and checking never block the UI thread.
let session = null;
let loadedLang = null;
let reqSeq = 0;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function loadGrammar({ wasmUrl, packUrl, lang }) {
  if (session && loadedLang === lang) {
    self.postMessage({ type: 'ready', lang, cached: true });
    return;
  }
  if (session) {
    try { session.free?.(); } catch { /* ignore */ }
    session = null;
    loadedLang = null;
  }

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
      const seg = invoke({ op: 'segment', mode: 'words', text: msg.text });
      const words = Array.isArray(seg?.words) ? seg.words : [];
      let check = { results: [] };
      if (words.length > 0) {
        check = invoke({
          op: 'check',
          checks: words.map((w) => ({ word: w.text })),
          casePolicy: 'written-then-lower',
        });
      }
      self.postMessage({
        type: 'scratchpad-check-result',
        reqId: msg.reqId,
        words,
        results: Array.isArray(check?.results) ? check.results : [],
        elapsedMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      self.postMessage({
        type: 'scratchpad-check-result',
        reqId: msg.reqId,
        error: err?.message || String(err),
      });
    }
    return;
  }

  if (msg.type === 'suggest') {
    try {
      const t0 = performance.now();
      const res = invoke({
        op: 'suggest',
        word: msg.word,
        maxSuggestions: msg.maxSuggestions || 8,
        maxEdits: msg.maxEdits,
        timeoutMs: msg.timeoutMs,
      });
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
