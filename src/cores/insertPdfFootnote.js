/**
 * Templater User Script: insertPdfFootnote
 *
 * Fast footnote generator linking directly to specific PDF pages:
 * 1. Reads the active note and scans the '# Quellen' / '# Sources' section (including bullet points
 *    and existing footnote definitions below them) for linked PDFs.
 * 2. If no PDFs are found: falls back to Obsidian's built-in footnote command ('editor:insert-footnote'),
 *    or manually inserts a standard footnote [^N] / [^N]: and places the cursor at the definition.
 * 3. If exactly 1 PDF is found: skips the selection dialog and immediately asks for the page number.
 * 4. If multiple PDFs are found: displays a quick suggester with just those few PDFs, then prompts for page.
 * 5. Automatically determines the next available footnote number [^N] in the note.
 * 6. Inserts [^N] at the current cursor position, keeping the cursor right after it.
 * 7. Appends '[^N]: [[filename.pdf#page=X]]' at the very bottom of the note (after '# Quellen' / '# Sources').
 *
 * Usage in a Templater template (e.g. insert-pdf-footnote.md):
 *   <%* await tp.user.insertPdfFootnote(tp) -%>
 */

/**
 * Extracts a list of unique PDF file names referenced in the '# Quellen' / '# Sources' section
 * of a note, including both bullet points and existing footnote definitions below them.
 *
 * @param {string} content - Full text of the Markdown note.
 * @returns {string[]} List of unique PDF filenames (e.g. ['lecture-notes.pdf']).
 */
function extractPdfsFromQuellen(content) {
    if (!content || typeof content !== "string") {
        return [];
    }

    // Match any heading like '# Quellen', '## Quellen', '# Sources', '## Sources' (case-insensitive)
    const quellenHeadingRegex = /^(#{1,6})\s+(?:Quellen|Sources)\b/gmi;
    const pdfs = [];
    let match;

    while ((match = quellenHeadingRegex.exec(content)) !== null) {
        const headingLevel = match[1].length;
        const startIndex = match.index + match[0].length;
        const remainingText = content.slice(startIndex);

        // Section ends at the next heading of the same or higher level (includes bullet points & footnotes below)
        const sectionEndRegex = new RegExp(`^#{1,${headingLevel}}\\s+`, "m");
        const endMatch = sectionEndRegex.exec(remainingText);
        const quellenSectionText = endMatch ? remainingText.slice(0, endMatch.index) : remainingText;

        // 1. Wikilinks like [[filename.pdf]], [[filename.pdf#page=5]], [[filename.pdf|Alias]]
        //    or escaped like \[\[filename.pdf\]\] (in bullet points and footnote definitions alike)
        const wikilinkPdfRegex = /(?:\\\[|\[){2}([^\]\r\n|#]+?\.pdf)(?:#[^\]\r\n|]+)?(?:\|[^\]\r\n]*)?(?:\\\]|\]){2}/gi;
        let wlMatch;
        while ((wlMatch = wikilinkPdfRegex.exec(quellenSectionText)) !== null) {
            const rawName = wlMatch[1].trim();
            if (rawName && !pdfs.includes(rawName)) {
                pdfs.push(rawName);
            }
        }

        // 2. Unbracketed PDF names in bullet points or footnote definitions (e.g. "- my_document.pdf" or "[^1]: my_document.pdf")
        //    Strip already-matched wikilinks first so filenames with spaces + '#page=...' aren't partially re-matched.
        const textWithoutWikilinks = quellenSectionText.replace(wikilinkPdfRegex, " ");
        const plainPdfRegex = /(?:^|\s*[-*]\s+|\s+|:\s*)([^\s\[\]\(\)<>"'#|*?:]+\.pdf)(?!\s*\]\])(?!\s*\\\]\\\])/gi;
        let plainMatch;
        while ((plainMatch = plainPdfRegex.exec(textWithoutWikilinks)) !== null) {
            const rawName = plainMatch[1].trim();
            if (rawName && !pdfs.includes(rawName)) {
                pdfs.push(rawName);
            }
        }
    }

    return pdfs;
}

/**
 * Computes the next available numeric footnote index in the document.
 * E.g., if [^1] and [^2] exist, returns 3.
 *
 * @param {string} content - Full text of the Markdown note.
 * @returns {number} Next footnote number (minimum 1).
 */
function getNextFootnoteNumber(content) {
    if (!content || typeof content !== "string") {
        return 1;
    }

    const footnoteRegex = /\[\^(\d+)\]/g;
    let highest = 0;
    let match;

    while ((match = footnoteRegex.exec(content)) !== null) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > highest) {
            highest = num;
        }
    }

    return highest + 1;
}

/**
 * Cleans the user's page input string into a standard page identifier.
 * E.g.: "14" -> "14", "page=14" -> "14", "S. 14" -> "14", "14-16" -> "14-16".
 *
 * @param {string} rawInput - User input from prompt.
 * @returns {string|null} Cleaned page string or null if empty/invalid.
 */
function cleanPageInput(rawInput) {
    if (!rawInput || typeof rawInput !== "string") {
        return null;
    }

    let cleaned = rawInput.trim();
    if (!cleaned) {
        return null;
    }

    // Strip leading "page=", "page:", "p.", "s.", "seite"
    cleaned = cleaned.replace(/^(?:page\s*[:=]\s*|p\.\s*|s\.\s*|seite\s*)/i, "").trim();

    return cleaned.length > 0 ? cleaned : null;
}

/**
 * Displays an Obsidian UI notice or falls back to console.log.
 *
 * @param {string} msg - Message to display.
 */
function showNotice(msg) {
    if (typeof Notice !== "undefined") {
        new Notice(msg, 4000);
    } else {
        console.log(msg);
    }
}

/**
 * Fallback to Obsidian's native footnote command (`editor:insert-footnote`).
 * If the built-in command is unavailable, inserts a standard footnote `[^N]` at the cursor,
 * appends `[^N]: ` at the end of the note, and moves the cursor into the new definition.
 *
 * @param {object} app - Obsidian App instance.
 * @param {object|null} activeEditor - Active Obsidian Editor instance.
 * @param {object|null} activeFile - Active TFile instance.
 * @param {string} content - Current note content.
 * @returns {Promise<"command"|"manual"|"none">} Which fallback path was executed.
 */
async function triggerNormalFootnoteFallback(app, activeEditor, activeFile, content) {
    if (app && app.commands && typeof app.commands.executeCommandById === "function") {
        const executed = app.commands.executeCommandById("editor:insert-footnote");
        if (executed !== false) {
            return "command";
        }
    }

    const nextNum = getNextFootnoteNumber(content);
    const footnoteRef = `[^${nextNum}]`;
    const footnoteDefPrefix = `[^${nextNum}]: `;

    if (activeEditor) {
        const cursor = activeEditor.getCursor();
        activeEditor.replaceRange(footnoteRef, cursor);

        const lastLineNum = activeEditor.lastLine();
        const lastLineContent = activeEditor.getLine(lastLineNum);
        const prefix = lastLineContent.trim() === "" ? "\n" : "\n\n";
        const appendPosition = {
            line: lastLineNum,
            ch: lastLineContent.length,
        };

        activeEditor.replaceRange(`${prefix}${footnoteDefPrefix}`, appendPosition);

        const defLine = activeEditor.lastLine();
        activeEditor.setCursor({
            line: defLine,
            ch: footnoteDefPrefix.length,
        });
        return "manual";
    }

    if (activeFile && app && app.vault && typeof app.vault.modify === "function") {
        let newContent = content;
        if (!newContent.endsWith("\n")) {
            newContent += "\n";
        }
        if (!newContent.endsWith("\n\n")) {
            newContent += "\n";
        }
        newContent += `${footnoteDefPrefix}\n`;
        await app.vault.modify(activeFile, newContent);
        return "manual";
    }

    return "none";
}

/**
 * Main export function invoked by Templater.
 *
 * @param {object} tp - Templater execution context.
 * @param {object} [options] - Optional overrides for programmatic use.
 */
async function insertPdfFootnote(tp, options = {}) {
    const app = (tp && tp.app) || window.app;
    if (!app) {
        showNotice("❌ Kein Obsidian-App-Kontext verfügbar.");
        return;
    }

    // 1. Resolve active markdown view and editor
    let activeEditor = null;
    let activeFile = null;

    if (app.workspace) {
        const markdownViewType = (tp && tp.obsidian && tp.obsidian.MarkdownView)
            ? tp.obsidian.MarkdownView
            : null;

        const activeView = (markdownViewType && typeof app.workspace.getActiveViewOfType === "function")
            ? app.workspace.getActiveViewOfType(markdownViewType)
            : (app.workspace.activeLeaf && app.workspace.activeLeaf.view);

        if (activeView && activeView.editor) {
            activeEditor = activeView.editor;
            activeFile = activeView.file;
        } else if (typeof app.workspace.getActiveFile === "function") {
            activeFile = app.workspace.getActiveFile();
        }
    }

    if (!activeFile && options.targetFile) {
        activeFile = typeof options.targetFile === "string"
            ? app.vault.getAbstractFileByPath(options.targetFile)
            : options.targetFile;
    }

    if (!activeFile && !activeEditor) {
        showNotice("❌ Keine aktive Notiz geöffnet!");
        return;
    }

    // 2. Read content (from editor if active, otherwise from vault file)
    const content = activeEditor ? activeEditor.getValue() : await app.vault.read(activeFile);

    // 3. Extract PDFs from '# Quellen' / '# Sources' (including existing footnotes)
    const pdfs = extractPdfsFromQuellen(content);

    if (pdfs.length === 0) {
        await triggerNormalFootnoteFallback(app, activeEditor, activeFile, content);
        return;
    }

    // 4. Select target PDF:
    //    If exactly 1 PDF is found, skip suggester entirely!
    let selectedPdf = null;
    if (pdfs.length === 1) {
        selectedPdf = pdfs[0];
    } else {
        if (!tp || !tp.system || typeof tp.system.suggester !== "function") {
            selectedPdf = pdfs[0];
        } else {
            const displayNames = pdfs.map((pdf, idx) => `${idx + 1}. ${pdf}`);
            selectedPdf = await tp.system.suggester(displayNames, pdfs, false, "PDF für Fußnote auswählen:");
            if (!selectedPdf) {
                // User pressed Esc / cancelled
                return;
            }
        }
    }

    // 5. Prompt for page number
    let pageInput = null;
    if (tp && tp.system && typeof tp.system.prompt === "function") {
        const promptLabel = pdfs.length === 1
            ? `Seite in ${selectedPdf}:`
            : `Seite in ${selectedPdf}:`;
        pageInput = await tp.system.prompt(promptLabel, "", false);
        if (pageInput === null || pageInput === undefined) {
            // User pressed Esc / cancelled
            return;
        }
    } else if (options.page) {
        pageInput = String(options.page);
    }

    const cleanPage = cleanPageInput(pageInput);
    if (!cleanPage) {
        showNotice("ℹ️ Keine Seitenzahl eingegeben. Fußnote abgebrochen.");
        return;
    }

    // 6. Determine next available footnote index
    const nextNum = getNextFootnoteNumber(content);
    const footnoteRef = `[^${nextNum}]`;
    const footnoteDef = `[^${nextNum}]: [[${selectedPdf}#page=${cleanPage}]]`;

    // 7. Insert footnote reference at cursor and definition at document end
    if (activeEditor) {
        const cursor = activeEditor.getCursor();

        // Insert reference at cursor
        activeEditor.replaceRange(footnoteRef, cursor);

        // Calculate cursor position immediately after [^N]
        const newCursorPos = {
            line: cursor.line,
            ch: cursor.ch + footnoteRef.length,
        };

        // Determine correct spacing at document end
        const lastLineNum = activeEditor.lastLine();
        const lastLineContent = activeEditor.getLine(lastLineNum);
        let prefix = "\n\n";

        if (lastLineContent.trim() === "") {
            // Document already ends with a blank line
            prefix = "\n";
        }

        const appendPosition = {
            line: lastLineNum,
            ch: lastLineContent.length,
        };

        // Append definition at end of file
        activeEditor.replaceRange(`${prefix}${footnoteDef}\n`, appendPosition);

        // Keep cursor right after the footnote reference so user can keep typing immediately
        activeEditor.setCursor(newCursorPos);
    } else if (activeFile) {
        // Vault file fallback if no editor was active
        let newContent = content;
        if (!newContent.endsWith("\n")) {
            newContent += "\n";
        }
        if (!newContent.endsWith("\n\n")) {
            newContent += "\n";
        }
        newContent += `${footnoteDef}\n`;
        await app.vault.modify(activeFile, newContent);
    }

    showNotice(`✅ Fußnote [^${nextNum}] zu '${selectedPdf}#page=${cleanPage}' eingefügt!`);
}

module.exports = insertPdfFootnote;
module.exports.extractPdfsFromQuellen = extractPdfsFromQuellen;
module.exports.getNextFootnoteNumber = getNextFootnoteNumber;
module.exports.cleanPageInput = cleanPageInput;
module.exports.triggerNormalFootnoteFallback = triggerNormalFootnoteFallback;
