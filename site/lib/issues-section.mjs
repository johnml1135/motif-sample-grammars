// The Issues tab of every grammar. A project that records no issues is not one with nothing left to
// do, so the tab says only that none are recorded, and points to the Guide's own open questions.
import { esc } from './html.mjs';
import { renderIssuesPanel } from './issues.mjs';

const OPEN_QUESTIONS = /<h[1-6][^>]*>\s*Open questions\s*<\/h[1-6]>/i;

export function renderIssuesSection(read, guide) {
  if (read.issues.length) {
    return renderIssuesPanel(read).replace(
      '<p>No open issues.</p>',
      '<p>The issues recorded in the project file are all done, answered or dropped. Work still to do is not recorded in it yet.</p>',
    );
  }
  const links = guide.records
    .filter((r) => /^open questions\b/i.test(r.title) || OPEN_QUESTIONS.test(`${r.descriptionHtml}${r.discussionHtml}`))
    .map((r) => `<li><a href="#sec-${esc(r.slug)}">${r.titleHtml.replace(/<a\b[^>]*>|<\/a>/g, '')}</a></li>`)
    .join('');
  return (
    `<div class="panel prose"><p>No issues are recorded in the project file yet.</p>` +
    (links ? `<p>The Grammar Guide has &ldquo;Open questions&rdquo; in these sections:</p><ul>${links}</ul>` : '') +
    `</div>`
  );
}
