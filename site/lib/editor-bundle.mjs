// The Scratchpad's editor as files the site serves itself, with the licences of everything in them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The package folders whose files esbuild put in the bundle. */
function packagesIn(metafile) {
  const found = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
    if (match) found.add(match[1]);
  }
  return [...found].sort();
}

function licenceOf(dir) {
  const { name, version, license } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
  const text = file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : `Licence: ${license}`;
  return `${name} ${version} (${license})\n\n${text}\n`;
}

/** Write editor.js, editor.css and editor.LICENSE.txt into `outDir`. */
export async function bundleEditor(outDir) {
  const { metafile } = await esbuild.build({
    absWorkingDir: SITE,
    entryPoints: { editor: 'editor/entry.js' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    // The text rules are served once, beside the other assets.
    external: ['../assets/scratch-text.js'],
    outdir: outDir,
    metafile: true,
    logLevel: 'warning',
  });
  const licences = packagesIn(metafile).map((dir) => licenceOf(path.join(SITE, dir)));
  fs.writeFileSync(path.join(outDir, 'editor.LICENSE.txt'), licences.join(`\n${'-'.repeat(72)}\n\n`));
  // The import is written relative to the source; the bundle sits beside the file it names.
  const js = path.join(outDir, 'editor.js');
  fs.writeFileSync(js, fs.readFileSync(js, 'utf8').replaceAll('../assets/scratch-text.js', './scratch-text.js'));
}
