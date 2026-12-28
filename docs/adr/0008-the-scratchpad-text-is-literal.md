# The Scratchpad's text is literal

The Scratchpad is edited in the FWMD Rich Text Editor, which reads and writes Markdown. The visitor's
text goes to it as one fenced code block, so nothing in it is read as Markdown or FWMD markup.

A spelling check must leave the text as the visitor typed or pasted it. A rich view does not: it joins
wrapped lines, collapses spaces, turns `*x*` into emphasis as it is typed and rewrites a block that is
edited. A sentence pasted from elsewhere is more likely to hold such characters by chance than to be
FWMD meant for rendering.

So FWMD markup is shown as written, and its words are checked like any others. Checking only the
language's own words in rendered FWMD would be a separate view.

The editor is a release asset of its own repository, pinned in `site/package.json`, bundled by the
site build and loaded when the Scratchpad opens. If it does not load, a plain text box stays.
