// Says at the end of a run what was not walked and why, and which walkthroughs passed only on a
// second try; in CI both are also written to the run's summary.
import fs from 'node:fs';

const title = (test) => test.titlePath().filter(Boolean).join(' > ');

export default class RunReporter {
  flaky = new Set();
  notWalked = new Set();

  onTestEnd(test, result) {
    if (result.status === 'passed' && result.retry > 0) this.flaky.add(title(test));
    for (const { type, description } of [...test.annotations, ...(result.annotations || [])]) {
      if (type === 'not walked') this.notWalked.add(`${title(test)}: ${description}`);
      if (type === 'skip') this.notWalked.add(`${title(test)}: ${description || 'skipped'}`);
    }
  }

  onEnd() {
    for (const line of this.notWalked) console.log(`not walked: ${line}`);
    if (process.env.CI) for (const name of this.flaky) console.log(`::warning title=Walkthrough needed a retry::${name}`);
    if (!process.env.GITHUB_STEP_SUMMARY) return;
    for (const [heading, lines] of [
      ['Walkthroughs that needed a retry', this.flaky],
      ['Not walked', this.notWalked],
    ]) {
      if (lines.size) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${heading}\n\n${[...lines].map((l) => `- ${l}`).join('\n')}\n`);
    }
  }
}
