# Academic Work — Obsidian Plugin

**Academic Work** streamlines academic note-taking and Zettelkasten workflows in Obsidian:

> [!NOTE]
> **Hybrid Offline Vault Search has moved!** As of **v2.0.0**, the vault search feature (topics, LaTeX formulas, alias prioritization & metadata filters) has been split out into its own standalone Obsidian plugin: **[Contextual Search](https://github.com/benjaminkost/contextual-search)**.

1. **Universal Callout Finder & Sidebar (`[!question]`, `[!warning]`, `[!note]`, custom callouts, ...)**
   - Automatically discovers **all callout types** present in your vault with live counts and clickable filter pills (plus `-type` exclusion).
   - Filter callouts across your vault by **callout type**, **tags** (AND-combined, supports `-tag` negation), **parent topic (`up`)** (with optional recursive subtopic traversal), **creation date range (`created`)** (`heute`, `>=7d`, `>=30d`, custom `DD.MM.YYYY .. DD.MM.YYYY` or `YYYY-MM-DD`), and **content/answer status** (`All`, `Open / Empty`, `With Content / Answered`).
   - **Right Sidebar View**: Browse matching callouts in a dedicated right-sidebar panel with native Markdown & LaTeX rendering, callout-type badges & dropdown filter, collapsible previews (`▸` / `▾`), live search, and one-click jump to the exact line in the source note.
   - **Generate Note from Template**: Compile matching callouts into a new note (grouped by note, `up` parent, `[!type]`, or flat list) using any template from your vault directly below YAML frontmatter.

2. **Split Note into Atomic Notes & Keep Overarching Topic Note**
   - Splits a long lecture or reading note into atomic notes along its Markdown headings (`#` to `######`), linking parent headings in `up` and renumbering footnotes per note.
   - Alternatively keeps the active note as the overarching parent topic (`up`) while extracting sub-headings into child notes (with `# Unterthemen` Dataview block or block transclusions).

3. **Batch & Quick Blank Note Creation**
   - **Template Batch Mode**: Create multiple notes from a comma- or newline-separated name list or a numbered series (`Aufgabe {n}`, `Übungsblatt {0n}`) with template, optional `up` parent topic, and timestamp prefix.
   - **Quick Blank Notes Mode**: Rapidly create empty notes (with optional timestamp prefix and folder autocompletion) from a comma- or newline-separated list without needing a template.

4. **Zettelkasten Organization, Difficult Exercises Finder & Topic PDF Export**
   - **Difficult Exercises Finder (`#aufgaben` / `#schwer`)**: Scans exercise notes for sub-tasks or headings marked with a difficulty tag (configurable), filters by referenced links and tags, and compiles a checkable review note.
   - **Move Referenced or Tagged Notes to Folder**: Collect notes referencing a chosen note in frontmatter or carrying a specific frontmatter tag (including nested sub-tags) into a target folder.
   - **Replace `up` Link in Child Notes**: Select an existing parent note, choose affected child notes in an interactive checkbox modal, and reassign their `up` link cleanly without duplicates.
   - **Compile Topic Summary & Outline to PDF**: Build a numbered, hierarchical Markdown document with summary, clickable table of contents (including `requires` prerequisites), releveled headings, and unified sequential footnotes, then open Obsidian's native PDF export.

5. **Insert Source / PDF Footnote (with Standard Footnote Fallback)**
   - Scans `# Quellen` / `# Sources` for linked PDFs, media/document wikilinks with file extensions, and external URLs, inserting `[^N]` at the cursor and appending `[^N]: ...` at the bottom (with page prompt for PDFs, or fallback to `editor:insert-footnote`).

---

## Recommended Vault Structure

**Academic Work** works best when your vault is organized in a **hierarchical structure using typed YAML frontmatter fields** — compatible with [Structured Graph](https://github.com/benjaminkost/structured-graph), [Contextual Search](https://github.com/benjaminkost/contextual-search), and [Breadcrumbs](https://github.com/SkepticMystic/breadcrumbs).

All frontmatter field names are **configurable in Settings → Academic Work → Frontmatter-Felder** (matching the schema in [Structured Graph](https://github.com/benjaminkost/structured-graph)).

| Property | Default Frontmatter Key(s) | Purpose in Academic Work |
| :--- | :--- | :--- |
| **Parent Topic** | `up`, `parent`, `parents` | Links a note to its parent topic(s). First key is used when writing new notes. Used by Atomic Note Splitting, Overarching Topic Notes, Batch Creation, Callout Finder (recursive subtopics), Topic Book hierarchy, and `up`-Link Refactoring. |
| **Child** | `down`, `child`, `childs` | Child note links used by Topic Book hierarchy traversal. |
| **Sibling** | `sibling`, `siblings` | Sibling note keys (kept aligned with Structured Graph & Contextual Search). |
| **Prerequisites** | `requires` | Lists prerequisite notes. Automatically compiled into the prerequisites chapter and table of contents when generating a Topic Book. |
| **Display Title** | `aliases` | Clean display name(s) (e.g. without `YYYYMMDDHHmm - ` timestamp prefix). Automatically maintained when splitting atomic notes. |
| **Tags** | `tags` | Categorizes notes (supports nested tags like `physics/em` and configurable exercise tags like `aufgaben`). Used by Callout Finder, Difficult Exercises Finder, and Move/Copy by Metadata. |
| **Creation Date** | `created date`, `created`, `date` | Used by Callout Finder for date-range filtering (`heute`, `>=7d`, `>=30d`, custom ranges). |

### Example Frontmatter

```yaml
---
"created date": 25.12.2026 12:00
aliases:
  - Fourier Transform
tags:
  - mathematics/analysis
up:
  - "[[Signal Processing]]"
siblings:
  - "[[Laplace Transform]]"
down:
  - "[[Discrete Fourier Transform]]"
requires:
  - "[[Complex Numbers]]"
  - "[[Integration]]"
---
```

---

## Installation

### From Community Plugins (recommended)

1. Open **Settings → Community plugins** in Obsidian.
2. Select **Browse** and search for **Academic Work**.
3. Select **Install**, then **Enable**.

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/benjaminkost/academic-work/releases).
2. Create the folder `<vault>/.obsidian/plugins/academic-work/` and copy the three files into it.
3. Reload Obsidian and enable **Academic Work** under **Settings → Community plugins**.

## Usage

1. Open the **Command Palette** (`Cmd/Ctrl + P`) and type `Academic Work` to run any workflow (such as splitting headings into atomic notes, batch-creating notes, compiling a topic book, or inserting a source/PDF footnote).
2. Click the **help-circle** ribbon icon (or run **Callouts direkt in der rechten Sidebar öffnen**) to browse and filter callouts in the right sidebar.
3. Customize your template folder, default target folder, timestamp prefix, ignored headings, and exercise tags under **Settings → Academic Work**.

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

---

## Privacy & Vault Access

- **100% Local & Offline**: Academic Work makes **zero network requests**, uses **no external APIs or telemetry**, and never transmits any vault data outside Obsidian.
- **Why `vault.getMarkdownFiles()` is used**: Features such as the vault-wide Callout Finder, Difficult Exercises Finder, `up`-link refactoring across child notes, moving notes by frontmatter tag/reference, and building hierarchical topic trees scan your local Markdown notes via Obsidian's `Vault` and `MetadataCache` APIs. Folder suggestions and template lookups scope directly to Obsidian's folder tree (`vault.getAllFolders` / `getAbstractFileByPath`) without enumerating non-Markdown attachments.

## Building from Source

```bash
npm ci
npm run build
npm test
```

## License
[MIT](LICENSE)
