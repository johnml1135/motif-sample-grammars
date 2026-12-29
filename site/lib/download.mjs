// The grammar's FieldWorks project as one zip the site serves, and the menu of all its downloads.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, safeExternalUrl, SITE_REPO } from './html.mjs';
import { warn } from './remote.mjs';

const ZIP_TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../tools/project_zip.py');
const REPO_URL = `https://github.com/${SITE_REPO}`;

/** Write the zip into `outDir`, or return null when there is no Python to write it with. */
export function makeProjectZip(grammarDir, outDir, code, pythons = ['python3', 'python']) {
  const name = `${code}-fieldworks.zip`;
  const out = path.join(outDir, name);
  let failure = '';
  for (const python of pythons) {
    try {
      execFileSync(python, ['-B', ZIP_TOOL, grammarDir, out], { stdio: 'pipe' });
      return { name, size: fs.statSync(out).size };
    } catch (err) {
      failure = String(err.stderr || err.message).trim().split('\n').at(-1);
    }
  }
  warn(`${code}: no project zip, so no download: ${failure}`);
  return null;
}

/** Every published release, or null when GitHub could not be asked. */
export async function readReleases(remote) {
  const list = await remote.api(`repos/${SITE_REPO}/releases?per_page=100`);
  return Array.isArray(list) ? list.filter((r) => !r.draft) : null;
}

/** The day the grammar last changed on GitHub (YYYY-MM-DD), or '' when GitHub could not say. */
export async function readChanged(remote, code) {
  const commits = await remote.api(`repos/${SITE_REPO}/commits?path=grammars/${encodeURIComponent(code)}&per_page=1`);
  return commits?.[0]?.commit?.committer?.date?.slice(0, 10) ?? '';
}

/** One line of the download menu: what it is, and under it what kind of file. */
function item(href, title, meta, attrs) {
  return `<a class="dl-item" href="${esc(href)}" ${attrs}><b>${esc(title)}</b> <small>${meta}</small></a>`;
}

const OUT = 'target="_blank" rel="noopener noreferrer"';
/** Facts about a file; none of them, a date above all, breaks across lines. */
const facts = (...list) => list.filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join(', ');
const megabytes = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

function latestRelease(code, releases) {
  if (!releases) return item(`${REPO_URL}/releases`, 'Releases', 'on GitHub', OUT);
  const [latest] = releases
    .filter((r) => r.tag_name?.startsWith(`${code}-v`))
    .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  return latest ? item(safeExternalUrl(latest.html_url), 'Latest release', facts(latest.tag_name), OUT) : '';
}

/** The home page's word on the downloads, only when every grammar has one. */
export function zipFooter(grammars) {
  return grammars.length && grammars.every((g) => g.hasZip)
    ? '<span>Each grammar’s page offers its FieldWorks project as a zip made from this repository.</span>'
    : '';
}

/** The Download button of a grammar's page and its menu. `zip` and `pack` are null when there is none. */
export function renderDownloads({ code, zip, pack, changed, releases }) {
  const zipItem = zip
    ? item(zip.name, 'FieldWorks project', facts('zip', megabytes(zip.size), changed), 'download') +
      `<p class="download-note">Unzip it directly into your FieldWorks Projects folder, so that you get ` +
      `<code>Projects/${esc(code)}/${esc(code)}.fwdata</code>. If you already have a project named ${esc(code)}, ` +
      `rename or back it up first.</p>`
    : '';
  const packItem = pack ? item(`../packs/${code}.pgpack`, 'PanGloss pack', facts('.pgpack', megabytes(pack.size)), 'download') : '';
  return (
    `<details class="pop pop-download"><summary class="btn btn-sm btn-primary">Download</summary><div class="pop-box">` +
    zipItem +
    packItem +
    latestRelease(code, releases) +
    item(`${REPO_URL}/tree/main/grammars/${code}`, 'Source files', 'on GitHub', OUT) +
    `</div></details>`
  );
}
