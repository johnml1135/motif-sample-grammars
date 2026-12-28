// FieldWorks opens a project with its older parser, XAmple, unless the project names HermitCrab.
import { esc } from './html.mjs';

/** What to do in FieldWorks before testing words, or '' when the project already names HermitCrab. */
export function parserNote(snapshot, name) {
  if (snapshot.morphology.parserParameters?.activeParser === 'hc') return '';
  return `<p class="notice" data-parser-note><strong>Opening this grammar in FieldWorks?</strong> Choose the parser
        before you try a word: in Texts &amp; Words, <strong>Parser &gt; Choose Parser &gt; Phonological Rule-based Parser
        (HermitCrab.NET)</strong>. The ${esc(name)} grammar is written for HermitCrab, but this
        project does not select it yet, so FieldWorks opens it with XAmple, its default parser.</p>`;
}
