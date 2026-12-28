// The FWMD Rich Text Editor holding plain text, with the few things the Scratchpad asks of it.
import { createFwmdEditor } from '@fwmd/editor';
import { editorKeyAction, unwrapText, wrapText } from '../assets/scratch-text.js';

const OWNER = 'spell';
const SELECTED = 'selected';

/**
 * Mount an editor for `text` in `container`. `onChange(text)` follows every change of the text;
 * `onLookup()` is the key that asks about the word at the caret.
 */
export function createTextEditor(container, text, { onChange, onLookup, label = 'Text', placeholder = '' } = {}) {
  const doc = container.ownerDocument;
  let failed = null;
  let last = text;
  const editor = createFwmdEditor(container, wrapText(text), {
    toolbar: 'none',
    spellcheck: false,
    onError: (error) => { failed = error; },
    onChange({ text: markdown }) {
      const plain = unwrapText(markdown);
      if (plain === null) queueMicrotask(repair);
      else report(plain);
    },
  });
  const content = () => container.querySelector('.fwmd-pm');
  if (failed || !content()) {
    editor.destroy();
    throw new Error(failed?.message || 'The editor could not start.');
  }
  const element = content();
  for (const [name, value] of Object.entries({
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-label': label,
    autocorrect: 'off',
    autocapitalize: 'off',
    autocomplete: 'off',
    translate: 'no',
    'data-placeholder': placeholder,
  })) element.setAttribute(name, value);

  function report(plain) {
    container.classList.toggle('is-empty', plain === '');
    if (plain === last) return;
    last = plain;
    onChange?.(plain);
  }
  report(text);
  container.classList.toggle('is-empty', text === '');

  let painted = '';
  /** Note that the marks now on the page are `marks`, without drawing them. */
  const marksMoved = (marks, selected = null) => {
    painted = JSON.stringify([marks, selected && [selected.start, selected.end]]);
  };
  const code = () => element.querySelector('code');
  const markdownStart = () => editor.getText().indexOf('\n') + 1;
  const getText = () => unwrapText(editor.getText()) ?? last;

  function setText(next) {
    const markdown = editor.getText();
    editor.applyEdits([{ from: 0, to: markdown.length, insert: wrapText(next) }]);
  }

  // An edit that left the code block, such as a drop: keep what is on screen, as plain text again.
  function repair() {
    if (unwrapText(editor.getText()) !== null) return;
    setText(element.innerText.replace(/\n$/, ''));
  }

  /** The DOM range over `start` to `end` of the text, or null while it is not on the page. */
  function rangeOf(start, end) {
    const root = code();
    if (!root) return null;
    const range = doc.createRange();
    const walker = doc.createTreeWalker(root, 4 /* text nodes */);
    let seen = 0;
    let started = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = seen + node.length;
      if (!started && start < next) {
        range.setStart(node, start - seen);
        started = true;
      }
      if (started && end <= next) {
        range.setEnd(node, end - seen);
        return range;
      }
      seen = next;
    }
    return null;
  }

  /** The offset in the text of the character boundary under a screen point, or null. */
  function offsetAtPoint(x, y) {
    const at = doc.caretPositionFromPoint?.(x, y);
    const fallback = at ? null : doc.caretRangeFromPoint?.(x, y);
    const node = at ? at.offsetNode : fallback?.startContainer;
    const offset = at ? at.offset : fallback?.startOffset;
    const root = code();
    if (!node || !root?.contains(node)) return null;
    const before = doc.createRange();
    before.setStart(root, 0);
    before.setEnd(node, offset);
    return before.toString().length;
  }

  function onKeyDown(event) {
    const action = editorKeyAction({
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      altGraph: Boolean(event.getModifierState?.('AltGraph')),
    });
    if (action === 'pass') return;
    event.stopPropagation();
    if (action === 'native') return;
    event.preventDefault();
    if (action === 'newline') insertAtSelection('\n');
    else if (action === 'lookup') onLookup?.();
  }
  container.addEventListener('keydown', onKeyDown, true);
  const onBeforeInput = (event) => {
    if (event.inputType?.startsWith('format')) event.preventDefault();
    // Dictation and input methods can send several lines at once, of which the editor keeps the first.
    else if (event.data?.includes('\n') && /^insert(Text|ReplacementText)$/.test(event.inputType)) {
      event.preventDefault();
      insertAtSelection(event.data.replace(/\r\n?/g, '\n'));
    }
  };

  function insertAtSelection(inserted) {
    const view = editor.getViewState();
    if (!view) return;
    const head = markdownStart();
    const [from, to] = [view.anchor, view.head].map((at) => Math.max(0, at - head)).sort((a, b) => a - b);
    const plain = getText();
    setText(plain.slice(0, from) + inserted + plain.slice(to));
    const caret = markdownStart() + from + inserted.length;
    editor.revealRange(caret, caret);
  }
  container.addEventListener('beforeinput', onBeforeInput, true);

  const decoration = (start, end, style, color) => ({ start, end, style, ...(color && { color }) });

  return {
    element,
    getText,
    setText,
    /** Replace one stretch of the text; the caret stays with the text around it, and undo takes it back. */
    replace(start, end, replacement) {
      const plain = getText();
      setText(plain.slice(0, start) + replacement + plain.slice(end));
    },
    /** Underline `marks` (`{ start, end, color }`) and box the word at `selected`. */
    setMarks(marks, selected = null) {
      // The editor moves its marks along with edits, and drawing many again is slow.
      const next = JSON.stringify([marks, selected && [selected.start, selected.end]]);
      if (next === painted && element.querySelectorAll('.fwmd-ext-deco-underline').length >= marks.length) return;
      painted = next;
      const head = markdownStart();
      editor.setDecorations(OWNER, marks.map((m) => decoration(head + m.start, head + m.end, 'underline', m.color)));
      editor.setDecorations(SELECTED, selected ? [decoration(head + selected.start, head + selected.end, 'box')] : []);
    },
    caretOffset() {
      const head = editor.getViewState()?.head;
      return head === undefined ? null : Math.max(0, head - markdownStart());
    },
    setCaret(offset) {
      const at = markdownStart() + offset;
      editor.revealRange(at, at, { focus: false });
    },
    /** Select from `start` to `end` of the text and take the keyboard focus. */
    select(start, end) {
      const at = markdownStart();
      editor.revealRange(at + start, at + end);
    },
    focus: () => editor.focus(),
    rangeOf,
    offsetAtPoint,
    marksMoved,
    destroy() {
      container.removeEventListener('keydown', onKeyDown, true);
      container.removeEventListener('beforeinput', onBeforeInput, true);
      editor.destroy();
    },
  };
}
