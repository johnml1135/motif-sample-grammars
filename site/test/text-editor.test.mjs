import test from 'node:test';
import assert from 'node:assert/strict';
import { makePage } from './dom.mjs';

const window = makePage('<div id="box"></div>');
const { createTextEditor } = await import('../editor/text-editor.js');
const box = window.document.getElementById('box');
const seen = [];
const editor = createTextEditor(box, 'one *two*\nthree', { onChange: (text) => seen.push(text) });
const underlined = () => [...box.querySelectorAll('.fwmd-ext-deco-underline')].map((el) => el.textContent);

test('the editor shows the text as typed and names its text box', () => {
  assert.equal(box.querySelector('code').textContent, 'one *two*\nthree');
  assert.equal(editor.getText(), 'one *two*\nthree');
  assert.equal(editor.element.getAttribute('role'), 'textbox');
  assert.equal(editor.element.getAttribute('autocorrect'), 'off');
});

test('a replacement changes only its own stretch, and marks move with the text', () => {
  editor.setMarks([{ start: 10, end: 15 }]);
  assert.deepEqual(underlined(), ['three']);
  editor.replace(5, 8, 'fourteen');
  assert.equal(editor.getText(), 'one *fourteen*\nthree');
  assert.equal(seen.at(-1), 'one *fourteen*\nthree');
  assert.deepEqual(underlined(), ['three']);
});

test('setting text, empty text and fences keeps one literal block', () => {
  for (const text of ['', '```\nx', 'a\n', 'plain']) {
    editor.setText(text);
    assert.equal(editor.getText(), text);
    assert.equal(box.querySelectorAll('pre').length, 1);
  }
  editor.setMarks([]);
  assert.deepEqual(underlined(), []);
  editor.destroy();
});
