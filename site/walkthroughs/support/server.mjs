// The built site, served as GitHub Pages serves it: under a project sub-path, so a path that is
// only right at the server's root fails here as it would when published.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export const BASE = '/pangloss-public-grammars/';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pgpack': 'application/octet-stream',
};

export async function serve(siteDir) {
  const root = path.resolve(siteDir);
  // Set by a walkthrough that needs something to be missing or different.
  const faults = { missing: null, rewrite: null };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://local');
    const answer = (status, type, body) => {
      res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
      res.end(body);
    };
    const notFound = () => answer(404, 'text/plain', 'not found');
    if (pathname === '/favicon.ico') return answer(204, 'image/x-icon', '');
    if (!pathname.startsWith(BASE) || faults.missing?.test(pathname)) return notFound();
    let file = path.join(root, decodeURIComponent(pathname.slice(BASE.length)));
    if (file !== root && !file.startsWith(root + path.sep)) return notFound();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { location: `${pathname}/` });
        return res.end();
      }
      file = path.join(file, 'index.html');
    }
    if (!fs.existsSync(file)) return notFound();
    let body = fs.readFileSync(file);
    if (faults.rewrite) body = faults.rewrite(pathname, body);
    return answer(200, TYPES[path.extname(file)] || 'application/octet-stream', body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    url: `${origin}${BASE}`,
    faults,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    }),
  };
}
