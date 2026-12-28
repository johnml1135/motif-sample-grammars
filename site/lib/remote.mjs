// Build-time fetches of public GitHub data. Every fetch fails soft: it logs a warning and
// returns null, and the page that wanted the data links to GitHub instead.

const TIMEOUT_MS = 20000;

export function warn(message) {
  // `::warning::` is shown as an annotation in the GitHub Actions log.
  const line = String(message).replace(/\s+/g, ' ');
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${line}` : `WARNING: ${line}`);
}

// `token` goes to api.github.com only, and is never logged or written out.
export function createRemote({ fetchImpl = globalThis.fetch, token = '', onWarn = warn } = {}) {
  async function request(url, headers) {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  }

  async function soft(url, read, headers) {
    try {
      return await read(await request(url, headers));
    } catch (err) {
      onWarn(`could not fetch ${url}: ${err?.cause?.code || err?.message || err}`);
      return null;
    }
  }

  const apiHeaders = {
    accept: 'application/vnd.github+json',
    'user-agent': 'pangloss-grammar-site-build',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };

  return {
    text: (url) => soft(url, (res) => res.text(), { 'user-agent': 'pangloss-grammar-site-build' }),
    api: (path) => soft(`https://api.github.com/${path}`, (res) => res.json(), apiHeaders),
  };
}
