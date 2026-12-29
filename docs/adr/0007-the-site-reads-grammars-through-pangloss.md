# The site reads grammars through PanGloss

The site takes everything it shows about a grammar from PanGloss's own reading of the project. It does not parse the `.fwdata` file itself. The Guide and the open issues are an exception until PanGloss can write them. This way the site shows what the engine really uses, and FieldWorks' file format is understood in one place. When PanGloss does not expose something the site needs, we open an issue there and do not read it from the file.

PanGloss is to write the Guide, the issues and the texts as FieldWorks Markdown, with the links between them (sillsdev/PanGloss#1877). Motif and vern are to call the same converter. The site then draws those documents and its own reader of the Guide and the issues is deleted. The site never reads texts from the project itself. PanGloss is also to parse the words of a text that have no stored analysis. `tools/check.py` does look in the `.fwdata` for Text records, but only to check that each is listed; the site shows nothing from that reading.

## Considered Options

- **A parser of our own in the site.** We did this at first. It was quick to write, but it was a second reading of the same file and could disagree with the engine: it counted 861 Cebuano affixes where there are 140.
- **The converter in Motif (C#) or in FieldWorks Markdown (TypeScript).** Either would leave one of Motif, vern and the site shipping a second runtime, or reading the project twice. All three already call PanGloss.

## Consequences

- Something PanGloss does not expose stays off the site until it does.
- Hashing or copying a project file is not parsing it, and is allowed.
