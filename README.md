# Academic Work — Obsidian Plugin

**Academic Work** streamlines academic note-taking and Zettelkasten workflows in Obsidian:

1. **Hybrid Offline Vault Search (Topics, LaTeX Formulas & Metadata Filters)**
   - **100% local & offline** with zero external APIs or dependencies: combines full-text inverted **Okapi BM25** across all sections/paragraphs, **German compound word decomposition** (*Komposita*, e.g. `Leiterschleife` ↔ `Leiter` + `Schleife`, `Flächenladungsdichte` ↔ `Ladungsdichte`), vault-wide 3-gram fuzzy typo search, and **LaTeX mathematical equivalence** (`\vec{B} = \mathbf{B} = \underline{B}`, `\nabla \times = \operatorname{rot}`, `\nabla \cdot = \operatorname{div}`, `\nabla = \operatorname{grad}`, `\dot{x} = dx/dt`, `\partial_t B = \frac{\partial B}{\partial t}`, fractions, subscripts/superscripts, and reordered factors).
   - **Rich Metadata Filters**: Filter live by `tag:` (with `-tag:` negation), `up:`, `requires:`, `required_by:`, `prev:`, `next:`, `done:`, `created:` date ranges, and `folder:`.
   - **Fast Warm Startup & Optional Local Vector Index**: Uses Obsidian's in-RAM `MetadataCache` for near-instant zero-I/O startup (`< 1 ms` warm open) and optionally attaches a local vector index directory (configurable in settings) for hybrid neural + BM25 ranking.

2. **Universal Callout Finder & Sidebar (`[!question]`, `[!warning]`, `[!note]`, custom callouts, ...)**
   - Automatically discovers **all callout types** present in your vault with live counts and clickable filter pills (plus `-type` exclusion).
   - Filter callouts across your vault by **callout type**, **tags** (AND-combined, supports `-tag` negation), **parent topic (`up`)** (with optional recursive subtopic traversal), **creation date range (`created`)** (`heute`, `>=7d`, `>=30d`, custom `DD.MM.YYYY .. DD.MM.YYYY` or `YYYY-MM-DD`), and **content/answer status** (`All`, `Open / Empty`, `With Content / Answered`).
   - **Right Sidebar View**: Browse matching callouts in a dedicated right-sidebar panel with native Markdown & LaTeX rendering, callout-type badges & dropdown filter, collapsible previews (`▸` / `▾`), live search, and one-click jump to the exact line in the source note.
   - **Generate Note from Template**: Compile matching callouts into a new note (grouped by note, `up` parent, `[!type]`, or flat list) using any template from your vault directly below YAML frontmatter.

3. **Split Note into Atomic Notes & Keep Overarching Topic Note**
   - Splits a long lecture or reading note into atomic notes along its Markdown headings (`#` to `######`), linking parent headings in `up` and renumbering footnotes per note.
   - Alternatively keeps the active note as the overarching parent topic (`up`) while extracting sub-headings into child notes (with `# Unterthemen` Dataview block or block transclusions).

4. **Batch & Quick Blank Note Creation**
   - **Template Batch Mode**: Create multiple notes from a comma- or newline-separated name list or a numbered series (`Aufgabe {n}`, `Übungsblatt {0n}`) with template, optional `up` parent topic, and timestamp prefix.
   - **Quick Blank Notes Mode**: Rapidly create empty notes (with optional timestamp prefix and folder autocompletion) from a comma- or newline-separated list without needing a template.

5. **Zettelkasten Organization, Difficult Exercises Finder & Topic PDF Export**
   - **Difficult Exercises Finder (`#aufgaben` / `#schwer`)**: Scans exercise notes for sub-tasks or headings marked with a difficulty tag (configurable), filters by referenced links and tags, and compiles a checkable review note.
   - **Move Referenced or Tagged Notes to Folder**: Collect notes referencing a chosen note in frontmatter or carrying a specific frontmatter tag (including nested sub-tags) into a target folder.
   - **Replace `up` Link in Child Notes**: Select an existing parent note, choose affected child notes in an interactive checkbox modal, and reassign their `up` link cleanly without duplicates.
   - **Compile Topic Summary & Outline to PDF**: Build a numbered, hierarchical Markdown document with summary, clickable table of contents (including `requires` prerequisites), releveled headings, and unified sequential footnotes, then open Obsidian's native PDF export.

6. **Insert Source / PDF Footnote (with Standard Footnote Fallback)**
   - Scans `# Quellen` / `# Sources` for linked PDFs, media/document wikilinks with file extensions, and external URLs, inserting `[^N]` at the cursor and appending `[^N]: ...` at the bottom (with page prompt for PDFs, or fallback to `editor:insert-footnote`).

---

## Commands

| Command | Description |
| :--- | :--- |
| **Callouts suchen & filtern (Sidebar oder Note generieren)** | Opens the filter & note-generation modal for all vault callout types. |
| **Callouts direkt in der rechten Sidebar öffnen** | Opens or reveals the interactive callouts panel in the right sidebar. |
| **Quellen- / PDF-Fußnote einfügen** | Inserts a source or `[[file.pdf#page=X]]` footnote from `# Quellen` / `# Sources`. |
| **Atomare Notizen aus Überschriften erstellen** | Splits the active note into atomic notes along its headings. |
| **Oberthema-Notiz behalten & Unter-Notizen abspalten** | Splits sub-headings into child notes while keeping the current note as overarching `up` note. |
| **Batch-Erstellung mit Template (Namensliste)** | Opens the batch creation modal in Name List mode. |
| **Batch-Erstellung mit Template (Nummerierte Notiz-Serie)** | Opens the batch creation modal in Numbered Series mode. |
| **Schnelle Notizerstellung ohne Template (Namensliste)** | Rapidly creates blank notes from a comma- or newline-separated list. |
| **Referenzierende oder getaggte Notizen in Ordner verschieben** | Moves notes referencing a target note or frontmatter tag into a folder. |
| **Themen-Zusammenfassung & Gliederung als PDF erstellen** | Compiles a hierarchical topic summary + clickable TOC and triggers PDF export. |
| **'up'-Verlinkung in Kind-Notizen ersetzen** | Reassigns `up` frontmatter links across selected child notes via checkbox modal. |
| **Schwere Teilaufgaben (#aufgaben / #schwer) filtern & als Note generieren** | Scans notes carrying the configured exercise tag (default `#aufgaben`) for sub-tasks/headings marked with the configured difficulty tag (default `#schwer`), filtered by referenced links (frontmatter + body, optionally sub-task-level) and tags, and generates a checkable review note. |
| **Vault durchsuchen (Thema, Formel & Filter)** | Opens the offline hybrid vault search modal with topic, LaTeX formula, and frontmatter metadata filters (plus optional local vector index support). |

---

## Privacy & Vault Access

- **100% Local & Offline**: Academic Work makes **zero network requests**, uses **no external APIs or telemetry**, and never transmits any vault data outside Obsidian.
- **Why `vault.getMarkdownFiles()` is used**: Features such as the offline Hybrid Vault Search, vault-wide Callout Finder, Difficult Exercises Finder, `up`-link refactoring across child notes, moving notes by frontmatter tag/reference, and building hierarchical topic trees scan your local Markdown notes via Obsidian's `Vault` and `MetadataCache` APIs. Folder suggestions and template lookups scope directly to Obsidian's folder tree (`vault.getAllFolders` / `getAbstractFileByPath`) without enumerating non-Markdown attachments.

## Building from Source

```bash
npm ci
npm run build
npm test
```

## License
[MIT](LICENSE)
