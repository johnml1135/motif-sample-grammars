# The site reads grammars through PanGloss

The site takes everything it shows about a grammar from PanGloss's own reading of the project. It never parses the `.fwdata` file itself, with two exceptions: the Guide and the open issues, which PanGloss does not read because they do not affect parsing. This way the site shows what the engine really uses, and FieldWorks' file format is understood in one place. When PanGloss does not expose something the site needs, we open an issue there and do not read it from the file.

The site shows a grammar's texts from the FieldWorks Markdown documents that Motif writes from the project, for the same reason: the file format is read in one place. PanGloss parses the words that have no stored analysis. `tools/check.py` does look in the `.fwdata` for Text records, but only to check that each is listed; the site shows nothing from that reading.

## Considered Options

- **A parser of our own in the site.** We did this at first. It was quick to write, but it was a second reading of the same file and could disagree with the engine: it counted 861 Cebuano affixes where there are 140.

## Consequences

- Something PanGloss does not expose stays off the site until it does.
- Hashing or copying a project file is not parsing it, and is allowed.
