// Where to get a grammar's FieldWorks project and its releases. Both stay on GitHub: the site
// hosts no copy of either.
import fs from 'node:fs';
import path from 'node:path';
import { extLink, SITE_REPO } from './html.mjs';

const REPO_URL = `https://github.com/${SITE_REPO}`;

/** Every published release, or null when GitHub could not be asked. */
export async function readReleases(remote) {
  const list = await remote.api(`repos/${SITE_REPO}/releases?per_page=100`);
  return Array.isArray(list) ? list.filter((r) => !r.draft) : null;
}

export function renderDownloads(code, fwdataPath, releases) {
  const file = path.basename(fwdataPath);
  const mb = (fs.statSync(fwdataPath).size / (1024 * 1024)).toFixed(1);
  const project = extLink(
    `${REPO_URL}/raw/main/grammars/${encodeURIComponent(code)}/project/${encodeURIComponent(file)}`,
    `Download the FieldWorks project (${file}, ${mb} MB)`,
    'btn btn-sm',
  );
  if (!releases) return project + extLink(`${REPO_URL}/releases`, 'Releases', 'btn btn-sm');
  return (
    project +
    releases
      .filter((r) => r.tag_name?.startsWith(`${code}-v`))
      .map((r) => extLink(r.html_url, `Release ${r.tag_name}`, 'btn btn-sm'))
      .join('')
  );
}
