// A minimal CodeMirror 6 plain-text editor with the few things the Scratchpad asks of it.
import { EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { history, historyKeymap, insertNewline, isolateHistory, standardKeymap } from '@codemirror/commands';

const setMarksEffect = StateEffect.define();

function buildDecorations(docLength, marks, selected) {
  const ranges = [];
  for (const m of marks || []) {
    const from = Math.max(0, Math.min(m.start, docLength));
    const to = Math.max(0, Math.min(m.end, docLength));
    if (from >= to) continue;
    ranges.push(
      Decoration.mark({
        class: 'sp-deco-underline',
        ...(m.color ? { attributes: { style: `--sp-deco-color: ${m.color}` } } : {}),
      }).range(from, to),
    );
  }
  if (selected) {
    const from = Math.max(0, Math.min(selected.start, docLength));
    const to = Math.max(0, Math.min(selected.end, docLength));
    if (from < to) ranges.push(Decoration.mark({ class: 'sp-deco-box' }).range(from, to));
  }
  return Decoration.set(ranges, true);
}

const marksField = StateField.define({
  create: () => Decoration.none,
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
    for (const effect of tr.effects) {
      if (effect.is(setMarksEffect)) {
        next = buildDecorations(tr.state.doc.length, effect.value.marks, effect.value.selected);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const editorTheme = EditorView.theme({
  '&': {
    color: 'var(--text)',
    backgroundColor: 'var(--surface)',
  },
  '.cm-content': {
    caretColor: 'var(--text)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--text)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--accent-soft)',
  },
  '.cm-placeholder': {
    color: 'var(--text-muted)',
  },
});

/**
 * Mount a plain-text editor for `text` in `container`. `onChange(text)` follows every change of
 * the text; `onLookup()` is the key that asks about the word at the caret.
 */
export function createTextEditor(
  container,
  text,
  { onChange, onLookup, label = 'Text', placeholder = '', lang = '', dir = '' } = {},
) {
  const doc = container.ownerDocument;
  let last = text;

  function report(plain) {
    if (plain === last) return;
    last = plain;
    onChange?.(plain);
  }

  const contentAttrs = {
    'aria-label': label,
    'aria-multiline': 'true',
    autocorrect: 'off',
    autocapitalize: 'off',
    autocomplete: 'off',
    spellcheck: 'false',
    translate: 'no',
    ...(lang ? { lang } : {}),
    ...(dir ? { dir } : {}),
  };

  const view = new EditorView({
    parent: container,
    state: EditorState.create({
      doc: text,
      extensions: [
        history(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of(contentAttrs),
        ...(placeholder ? [cmPlaceholder(placeholder)] : []),
        marksField,
        editorTheme,
        Prec.highest(
          keymap.of([
            { key: 'Ctrl-.', run: () => (onLookup?.(), true) },
            { key: 'Cmd-.', run: () => (onLookup?.(), true) },
            { key: 'Alt-Enter', run: () => (onLookup?.(), true) },
            { key: 'Enter', run: insertNewline },
            { key: 'Shift-Enter', run: insertNewline },
            { key: 'Mod-Enter', run: insertNewline },
          ]),
        ),
        keymap.of([...standardKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) report(update.state.doc.toString());
        }),
      ],
    }),
  });

  const element = view.contentDOM;
  const scrollElement = view.scrollDOM;
  let painted = '';

  /** Note that the marks now on the page are `marks`, without drawing them. */
  const marksMoved = (marks, selected = null) => {
    painted = JSON.stringify([marks, selected && [selected.start, selected.end]]);
  };

  const getText = () => view.state.doc.toString();

  function setText(next) {
    const cur = getText();
    if (cur === next) return;
    view.dispatch({
      changes: { from: 0, to: cur.length, insert: next },
      annotations: isolateHistory.of('full'),
      userEvent: 'input',
    });
  }

  /** The DOM range over `start` to `end` of the text, or null while it is not on the page. */
  function rangeOf(start, end) {
    const len = view.state.doc.length;
    if (start < 0 || end < start || end > len) return null;
    if (start < view.viewport.from || end > view.viewport.to) return null;
    const from = view.domAtPos(start, 1);
    const to = view.domAtPos(end, -1);
    const range = doc.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return range;
  }

  /** The offset in the text of the character boundary under a screen point, or null. */
  function offsetAtPoint(x, y) {
    return view.posAtCoords({ x, y }, false);
  }

  return {
    element,
    scrollElement,
    getText,
    setText,
    /** Replace one stretch of the text; the caret stays with the text around it, and undo takes it back. */
    replace(start, end, replacement) {
      const len = view.state.doc.length;
      const from = Math.max(0, Math.min(start, len));
      const to = Math.max(from, Math.min(end, len));
      view.dispatch({
        changes: { from, to, insert: replacement },
        annotations: isolateHistory.of('full'),
        userEvent: 'input',
      });
    },
    /** Underline `marks` (`{ start, end, color }`) and box the word at `selected`. */
    setMarks(marks, selected = null) {
      const next = JSON.stringify([marks, selected && [selected.start, selected.end]]);
      if (next === painted && element.querySelectorAll('.sp-deco-underline').length >= marks.length) return;
      painted = next;
      view.dispatch({ effects: setMarksEffect.of({ marks, selected }) });
    },
    caretOffset: () => view.state.selection.main.head,
    setCaret(offset) {
      const at = Math.max(0, Math.min(offset, view.state.doc.length));
      view.dispatch({ selection: { anchor: at, head: at }, scrollIntoView: true });
    },
    /** Select from `start` to `end` of the text and take the keyboard focus. */
    select(start, end) {
      const len = view.state.doc.length;
      const anchor = Math.max(0, Math.min(start, len));
      const head = Math.max(0, Math.min(end, len));
      view.dispatch({ selection: { anchor, head }, scrollIntoView: true });
      view.focus();
    },
    focus: () => view.focus(),
    rangeOf,
    offsetAtPoint,
    marksMoved,
    destroy: () => view.destroy(),
  };
}
