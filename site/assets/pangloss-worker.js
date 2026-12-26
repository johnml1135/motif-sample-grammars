// Web Worker hosting a PanGloss WASM session so parsing never blocks the UI thread.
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
  const builder = new mod.PanGlossSessionBuilder();
  const nextBuilder = builder.addPack(new Uint8Array(packBuf), null);
  session = (nextBuilder || builder).build();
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
  });
}

self.addEventListener('message', async (ev) => {
  const msg = ev.data || {};
  if (msg.type === 'init') {
    try {
      await loadGrammar(msg);
    } catch (err) {
      self.postMessage({
        type: 'init-error',
        error: err?.message || (typeof err === 'object' ? JSON.stringify(err) : String(err)),
      });
    }
    return;
  }

  if (msg.type === 'parse') {
    const id = String(++reqSeq);
    if (!session) {
      self.postMessage({
        type: 'parse-result',
        reqId: msg.reqId,
        error: 'Grammar engine is not loaded yet.',
      });
      return;
    }
    try {
      const t0 = performance.now();
      const baseReq = {
        id,
        op: 'parse',
        word: msg.word,
        analyses: true,
        casePolicy: 'written-then-lower',
      };
      const raw = session.call(JSON.stringify(baseReq));
      const parsed = JSON.parse(raw);

      let trace = null;
      if (msg.traceDetails) {
        const traceReq = {
          id: `${id}-t`,
          op: 'parse',
          word: msg.word,
          traceDetails: true,
          casePolicy: 'written-then-lower',
        };
        const rawTrace = session.call(JSON.stringify(traceReq));
        trace = JSON.parse(rawTrace);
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
  }
});
