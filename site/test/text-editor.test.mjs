import test from 'node:test';
import assert from 'node:assert/strict';
import { makePage } from './dom.mjs';

const window = makePage('<div id="box"></div>');
const { createTextEditor } = await import('../editor/text-editor.js');
const box = window.document.getElementById('box');
const seen = [];
let lookups = 0;
const editor = createTextEditor(box, 'one *two*\nthree', {
  label: 'Scratchpad text',
  placeholder: 'Type here…',
  lang: 'sw',
  dir: 'auto',
  onChange: (text) => seen.push(text),
  onLookup: () => lookups++,
});
const linesText = () => [...box.querySelectorAll('.cm-line')].map((el) => (el.querySelector('.cm-placeholder') ? '' : el.textContent)).join('\n');
const underlined = () => [...box.querySelectorAll('.sp-deco-underline')].map((el) => el.textContent);
const boxed = () => [...box.querySelectorAll('.sp-deco-box')].map((el) => el.textContent);
const press = (key, more) => editor.element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));

test('the editor shows the text as typed and configures accessibility attributes', () => {
  assert.equal(linesText(), 'one *two*\nthree');
  assert.equal(editor.getText(), 'one *two*\nthree');
  assert.equal(editor.element.getAttribute('role'), 'textbox');
  assert.equal(editor.element.getAttribute('aria-multiline'), 'true');
  assert.equal(editor.element.getAttribute('aria-label'), 'Scratchpad text');
  assert.equal(editor.element.getAttribute('lang'), 'sw');
  assert.equal(editor.element.getAttribute('dir'), 'auto');
  assert.equal(editor.element.getAttribute('autocorrect'), 'off');
  assert.equal(editor.element.getAttribute('spellcheck'), 'false');
  assert.equal(editor.scrollElement, box.querySelector('.cm-scroller'));
  assert.notEqual(editor.scrollElement, editor.element);
});

test('a replacement changes only its own stretch, marks move with the text, and selected word is boxed', () => {
  editor.setMarks([{ start: 10, end: 15, color: 'var(--danger)' }], { start: 10, end: 15 });
  assert.deepEqual(underlined(), ['three']);
  assert.deepEqual(boxed(), ['three']);
  editor.replace(5, 8, 'fourteen');
  assert.equal(editor.getText(), 'one *fourteen*\nthree');
  assert.equal(seen.at(-1), 'one *fourteen*\nthree');
  assert.deepEqual(underlined(), ['three']);
  assert.deepEqual(boxed(), ['three']);
});

test('lookup keys invoke onLookup and newline keys insert plain line breaks', () => {
  editor.setCaret(4);
  assert.equal(editor.caretOffset(), 4);
  press('.', { ctrlKey: true });
  press('Enter', { altKey: true });
  assert.equal(lookups, 2);

  editor.select(0, 3);
  press('Enter', { shiftKey: true });
  assert.equal(editor.getText(), '\n *fourteen*\nthree');
});

test('undo and redo revert and reapply edits', () => {
  const before = editor.getText();
  editor.replace(0, 1, 'ZZ\n');
  assert.notEqual(editor.getText(), before);
  press('z', { ctrlKey: true });
  assert.equal(editor.getText(), before);
  press('y', { ctrlKey: true });
  assert.equal(editor.getText(), 'ZZ\n *fourteen*\nthree');
});

test('programmatic edits remain separate undo steps', () => {
  editor.setText('one two three');
  editor.setCaret(0);
  editor.replace(0, 3, 'ONE');
  const afterReplace = editor.getText();
  assert.equal(afterReplace, 'ONE two three');
  press('Delete');
  assert.equal(editor.getText(), 'NE two three');
  press('z', { ctrlKey: true });
  assert.equal(editor.getText(), afterReplace);
  press('z', { ctrlKey: true });
  assert.equal(editor.getText(), 'one two three');
});

test('setting literal Markdown, fences, empty text, and RTL preserves exact text', () => {
  const samples = [
    '',
    '  two  spaces\ttab \n\n\nblank lines\n',
    '**a** _b_ [c]{.v lang=ceb} # not a heading',
    '```\nfenced\n```\n~~~~\n````',
    'שלום עולם\nمرحبا *x*',
    'a\n',
    'plain',
  ];
  for (const text of samples) {
    editor.setText(text);
    assert.equal(editor.getText(), text);
    assert.equal(linesText(), text);
    assert.equal(box.querySelectorAll('.cm-content').length, 1);
  }
  assert.equal(editor.rangeOf(0, 5)?.toString(), 'plain');
  editor.setMarks([]);
  assert.deepEqual(underlined(), []);
  assert.deepEqual(boxed(), []);
  editor.destroy();
  assert.equal(box.querySelector('.cm-editor'), null);
});
