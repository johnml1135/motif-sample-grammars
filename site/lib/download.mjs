// The grammar's FieldWorks project as one zip the site serves, and the link to its latest release.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, extLink, SITE_REPO } from './html.mjs';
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

function latestRelease(code, releases) {
  if (!releases) return extLink(`${REPO_URL}/releases`, 'Releases', 'btn btn-sm');
  const [latest] = releases
    .filter((r) => r.tag_name?.startsWith(`${code}-v`))
    .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  return latest ? extLink(latest.html_url, `Latest release (${latest.tag_name})`, 'btn btn-sm') : '';
}

/** The home page's word on the downloads, only when every grammar has one. */
export function zipFooter(grammars) {
  return grammars.length && grammars.every((g) => g.hasZip)
    ? '<span>Each grammar’s page offers its FieldWorks project as a zip made from this repository.</span>'
    : '';
}

export function renderDownloads({ code, zip, changed, releases }) {
  if (!zip) return latestRelease(code, releases);
  const about = ['zip', `${(zip.size / (1024 * 1024)).toFixed(1)} MB`, changed].filter(Boolean).join(', ');
  return (
    `<a class="btn btn-sm" href="${esc(zip.name)}" download>Download the FieldWorks project (${esc(about)})</a>` +
    `<p class="muted download-note">Unzip it directly into your FieldWorks Projects folder, so that you get ` +
    `<code>Projects/${esc(code)}/${esc(code)}.fwdata</code>. If you already have a project named ${esc(code)}, ` +
    `rename or back it up first.</p>` +
    latestRelease(code, releases)
  );
}
