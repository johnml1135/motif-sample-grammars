// Says on the run, and in its summary, which walkthroughs passed only on a second try.
import fs from 'node:fs';

export default class FlakyReporter {
  flaky = new Set();

  onTestEnd(test, result) {
    if (result.status === 'passed' && result.retry > 0) this.flaky.add(test.titlePath().filter(Boolean).join(' > '));
  }

  onEnd() {
    for (const title of this.flaky) console.log(`::warning title=Walkthrough needed a retry::${title}`);
    if (this.flaky.size && process.env.GITHUB_STEP_SUMMARY) {
      const list = [...this.flaky].map((t) => `- ${t}`).join('\n');
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Walkthroughs that needed a retry\n\n${list}\n`);
    }
  }
}
