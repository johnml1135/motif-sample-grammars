// The parts CI runs side by side, so that no one job is long. Together they are every walkthrough.
//   node walkthroughs/parts.mjs NAME      run one part; further arguments go to Playwright
//   node walkthroughs/parts.mjs --check   fail unless each walkthrough is in exactly one part
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const SIZE = /(wide|normal|half|phone) screen/.source;

// The controls walkthroughs that use each control, as against those that only look at them.
const USING = '(using each control|controls in the state)';

const PARTS = {
  stories: ['--project=chromium', '--grep-invert', SIZE],
  ...Object.fromEntries(
    ['wide', 'normal', 'half', 'phone'].flatMap((size) => [
      [`${size}-controls`, ['--project=chromium', '--grep', `${size} screen`, '--grep-invert', USING]],
      [`${size}-clicks`, ['--project=chromium', '--grep', `${size} screen .*${USING}`]],
    ]),
  ),
  'firefox-webkit': ['--project=firefox', '--project=webkit'],
};

const site = fileURLToPath(new URL('..', import.meta.url));
const playwright = (args, options) => spawnSync('npx', ['playwright', 'test', '-c', 'walkthroughs', ...args], { cwd: site, ...options });

/** The walkthroughs `args` select, one line each, as Playwright lists them. */
function listed(args) {
  const run = playwright([...args, '--list'], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`playwright --list failed:\n${run.stdout}${run.stderr}`);
  return run.stdout.split('\n').filter((line) => /^\s+\[\w+\] ›/.test(line)).map((line) => line.trim());
}

function check() {
  // A part the workflow does not name would never run.
  const workflow = new URL('../../.github/workflows/walkthroughs.yml', import.meta.url);
  const run = yaml.load(fs.readFileSync(workflow, 'utf8')).jobs.walk.strategy.matrix.part;
  if (String([...run].sort()) !== String(Object.keys(PARTS).sort())) {
    throw new Error(`walkthroughs.yml runs ${run.join(', ')}; parts.mjs has ${Object.keys(PARTS).join(', ')}`);
  }
  const all = listed([]);
  const times = new Map(all.map((test) => [test, 0]));
  for (const [name, args] of Object.entries(PARTS)) {
    const tests = listed(args);
    console.log(`${name}: ${tests.length} walkthroughs`);
    for (const test of tests) times.set(test, times.get(test) + 1);
  }
  const wrong = [...times].filter(([, n]) => n !== 1).map(([test, n]) => `in ${n} parts: ${test}`);
  if (!all.length || wrong.length) throw new Error(wrong.join('\n') || 'no walkthroughs were listed');
  console.log(`each of ${all.length} walkthroughs is in exactly one part`);
}

const [name, ...more] = process.argv.slice(2);
if (name === '--check') check();
else if (PARTS[name]) process.exit(playwright([...PARTS[name], ...more], { stdio: 'inherit' }).status ?? 1);
else throw new Error(`unknown part "${name}"; one of ${Object.keys(PARTS).join(', ')}`);
