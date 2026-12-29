# The Scratchpad's text is literal

The Scratchpad is edited in a minimal CodeMirror 6 plain-text editor (`@codemirror/state`,
`@codemirror/view`, `@codemirror/commands`). It replaced `@fwmd/editor` so that the visitor's text
is held directly as plain text without wrapping it in a fenced Markdown code block or shipping a
rich-text parser and DOM sanitizer to the browser.

A spelling check must leave the text as the visitor typed or pasted it. A rich view does not: it joins
wrapped lines, collapses spaces, turns `*x*` into emphasis as it is typed and rewrites a block that is
edited. A sentence pasted from elsewhere is more likely to hold such characters by chance than to be
FWMD meant for rendering.

So FWMD markup is shown as written, and its words are checked like any others. Checking only the
language's own words in rendered FWMD would be a separate view.

`markdown-it-fwmd` remains pinned from npm for build-time Grammar Guide rendering. The editor is
bundled by the site build and loaded when the Scratchpad opens; if it does not load, a plain text box
stays.
