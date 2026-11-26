# Academic Work — Obsidian Plugin

**Academic Work** streamlines academic note-taking and Zettelkasten workflows in Obsidian:

1. **Question Callouts Finder & Sidebar (`[!question]`)**
   - Filter `> [!question]` callouts across your vault by **tags** (AND-combined, supports `-tag` negation), **parent topic (`up`)** (with optional recursive subtopic traversal), **creation date range (`created`)** (`heute`, `>=7d`, `>=30d`, custom `DD.MM.YYYY .. DD.MM.YYYY` or `YYYY-MM-DD`), and **answer status** (`All`, `Open / Unanswered`, `Answered` — automatically treating empty or `Contents` placeholder bodies as open).
   - **Right Sidebar View**: Browse matching questions in a dedicated right-sidebar panel with native Markdown & LaTeX rendering, collapsible answer previews (`▸` / `▾`), live search, and one-click jump to the exact line in the source note (opening in the main editor while keeping the sidebar open).
   - **Generate Note from Template**: Compile matching questions into a new note using any template from your vault, resolving Templater expressions (`<% tp.date.now(...) %>`, `<% tp.file.title.split(" - ")[1] %>`, `<% tp.file.title %>`) and inserting the questions directly below the YAML frontmatter.

2. **Split Note into Atomic Notes (+ Automatic PDF Footnotes)**
   - Splits a long lecture or reading note into atomic notes along its Markdown headings (`#` to `######`).
   - Automatically links parent headings in the `up` frontmatter property, supports keyword-specific templates (e.g. for exercises or definitions), renumbers footnotes per atomic note, and optionally converts all `[[file.pdf#page=X]]` wikilinks into numbered footnotes (`[^1]` + `[^1]: [[file.pdf#page=X]]`).

3. **Keep Overarching Topic Note & Split Sub-Notes**
   - Keeps the active note as the overarching parent topic (`up`) while extracting headings up to a chosen heading level (`H1`–`H6`) into atomic child notes.
   - Choose between replacing extracted text with a `# Unterthemen` Dataview block or keeping the heading structure with block transclusions (`![[Note#^id]]`).

4. **Batch-Create Notes from Template (Name List & Numbered Series)**
   - **Name List Mode**: Create multiple notes at once from a comma- or line-separated list of titles using a selected template, optional `up` parent topic, and optional timestamp prefix.
   - **Numbered Series Mode**: Create an enumerated sequence of notes (e.g. `Aufgabe {n}`, `Übungsblatt {0n}`, `Name {fortlaufende Nummer}` from start to end number) with full template & `up` support.

5. **Insert PDF Page Footnote (with Standard Footnote Fallback)**
   - Scans `# Quellen` / `# Sources` (including bullet points and existing footnote definitions below them) for linked PDFs.
   - If 1 PDF is found, prompts directly for the page number; if multiple PDFs are found, opens a quick fuzzy picker first, then inserts `[^N]` at the cursor and appends `[^N]: [[file.pdf#page=X]]` at the bottom of the note.
   - If no PDFs are linked under `# Quellen` / `# Sources`, automatically falls back to Obsidian's built-in `editor:insert-footnote` command.

---

## Commands

| Command | Description |
| :--- | :--- |
| **Academic Work: Find [!question] callouts (Sidebar or Note)** | Opens the filter & note-generation modal for `> [!question]` callouts. |
| **Academic Work: Open [!question] callouts sidebar** | Opens or reveals the interactive questions panel in the right sidebar. |
| **Academic Work: Insert PDF page footnote** | Inserts a `[[file.pdf#page=X]]` footnote from `# Quellen` / `# Sources` (or falls back to a standard footnote). |
| **Academic Work: Split note into atomic notes (with PDF footnotes)** | Splits the active note into atomic notes and converts PDF links to footnotes. |
| **Academic Work: Split note into atomic notes** | Splits the active note into atomic notes without converting PDF links. |
| **Academic Work: Keep overarching note & split sub-notes** | Splits sub-headings into child notes while keeping the current note as overarching `up` note. |
| **Academic Work: Batch-create notes from template** | Opens the batch creation modal (Name List or Numbered Series). |

---

## Installation

### Manual / Local Vault Installation
Copy `main.js`, `manifest.json`, and `styles.css` into your vault's plugin directory:
```
<Vault>/.obsidian/plugins/academic-work/
```
Then reload Obsidian and enable **Academic Work** under **Settings → Community plugins**.

### Building from Source
```bash
node build.js
npm test
```

## License
[MIT](LICENSE)
