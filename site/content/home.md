---
title: "PanGloss Public Grammars: describe how your language builds words"
description: "Describe how your language builds words, and get tools that understand them. A tech demo of rule-based grammars for linguists, built with FieldWorks."
---

# Describe how your language builds words, and get tools that understand them

> Notice: This is a tech demo and changing very rapidly. Questions: John Lambert, [john_lambert@sil.org](mailto:john_lambert@sil.org)

Many languages pack a whole phrase into one word. Turkish [<i lang="tr">evlerimizde</i>](tur/#try) means "in our houses": <span lang="tr">ev</span> (house) + <span lang="tr">ler</span> (plural) + <span lang="tr">imiz</span> (our) + <span lang="tr">de</span> (in). No word list can hold every word like this. A grammar can describe how they are all built.

[Jump to the grammars](#grammars)

## What a grammar gives you

- Now: live spell checking and spelling correction in the Scratchpad (using keyboard-aware edits where available), word and text analysis, and benchmarks comparing PanGloss against maintained Hunspell or incumbent dictionaries where they exist.
- Researching: predicting the next word from its context.
- Exploring: help for translation.

## How the pieces fit

- [FieldWorks](https://software.sil.org/fieldworks/) is the official tool, and the only official graphical app, for building and viewing your grammar, along with your dictionary and texts.
- [Motif](https://github.com/sillsdev/motif) can build grammars with AI, working on a FieldWorks project. It has no window of its own: you use it through an AI assistant or the command line. It is a very early alpha: expect changes and problems, and use it only on a copy of your project.
- [PanGloss](pangloss/) is the engine that uses the grammar to read words, quickly enough to run in your browser on each grammar's page.
- [Vern](https://github.com/johnml1135/vern) is an example extension for the VS Code editor that checks spelling and shows word analyses as you write.

## Why rules?

- You can read them. AI helps write the rules. Each grammar's Guide explains what they do and why.
- You can test them. The same grammar and word give the same answer every time. When an answer is wrong, you can find the rule and fix it.
- They know what a word is made of: its parts, and what each one contributes.
- They work for any language whose word structure you can describe in FieldWorks.

## How this compares

| Approach | Good at | Harder |
| --- | --- | --- |
| Word list | Quick to make | Misses words it has never seen |
| Neural model | Uses context, needs no grammar | Needs a lot of text; hard to see why it answered, or to correct one answer |
| Grammar rules | Repeatable, controllable, understandable; handles forms it has never seen of words it knows | Takes time and knowledge to build |

## See for yourself

{{grammars}}, AI-generated and not yet reviewed by native speakers. Try a word, read the Guide, and see how each one scores.

{{cards}}

## Start with your language

1. Open or create your project in [FieldWorks](https://software.sil.org/fieldworks/download/) (Windows). It has everything you need to build a grammar by hand.
2. To try building with AI, make a copy of the project, [install Motif](https://github.com/sillsdev/motif/blob/main/src/SIL.Motif.Help/Content/en/guide/install.md), and connect it to Claude or VS Code. Work only on the copy.
3. Ask the assistant to work on one small part of the grammar, such as plurals.
4. Read the test results. Close the copy in FieldWorks, [apply the changes you agree with](https://github.com/sillsdev/motif/blob/main/src/SIL.Motif.Help/Content/en/guide/apply-to-fieldworks.md) yourself on the command line (the assistant cannot do this step), then open it again to check them. Motif has no undo, so keep a backup.

## Going deeper

- [PanGloss, the engine](pangloss/).
- What the parsers can handle today, and known bugs: the [FieldWorks parser conformance suite](https://github.com/sillsdev/fieldworks-parser-conformance) (technical).
