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
 * Extracts all unique sources (PDFs, web/Markdown links, internal wikilinks, and plain-text references)
 * from the '# Quellen' / '# Sources' section of a note, including both bullet points and existing
 * footnote definitions below them.
 *
 * @param {string} content - Full text of the Markdown note.
 * @returns {Array<{ type: "pdf"|"link"|"wikilink"|"text", key: string, label: string, raw: string, pdfName?: string }>}
 */
function extractSourcesFromQuellen(content) {
    if (!content || typeof content !== "string") {
        return [];
    }

    const quellenHeadingRegex = /^(#{1,6})\s+(?:Quellen|Sources)\b/gmi;
    const sources = [];
    const seenKeys = new Set();
    let match;

    const addSource = (src) => {
        if (!src || !src.key || seenKeys.has(src.key)) return;
        seenKeys.add(src.key);
        sources.push(src);
    };

    const wikilinkPdfRegex = /(?:\\\[|\[){2}([^\]\r\n|#]+?\.pdf)(?:#[^\]\r\n|]+)?(?:\|[^\]\r\n]*)?(?:\\\]|\]){2}/gi;
    const plainPdfRegex = /(?:^|\s*[-*]\s+|\s+|:\s*)([^\s\[\]\(\)<>"'#|*?:]+\.pdf)(?!\s*\]\])(?!\s*\\\]\\\])/gi;
    const mdLinkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi;
    const bareUrlRegex = /(https?:\/\/[^\s<>)\]]+)/gi;
    const genericWikilinkRegex = /\[\[([^\]\r\n]+)\]\]/g;

    while ((match = quellenHeadingRegex.exec(content)) !== null) {
        const headingLevel = match[1].length;
        const startIndex = match.index + match[0].length;
        const remainingText = content.slice(startIndex);

        const sectionEndRegex = new RegExp(`^#{1,${headingLevel}}\\s+`, "m");
        const endMatch = sectionEndRegex.exec(remainingText);
        const quellenSectionText = endMatch ? remainingText.slice(0, endMatch.index) : remainingText;

        const lines = quellenSectionText.split(/\r?\n/);
        let inFence = false;

        for (const rawLine of lines) {
            if (/^\s*(```|~~~)/.test(rawLine)) {
                inFence = !inFence;
                continue;
            }
            if (inFence) continue;
            if (/^\s*#{1,6}\s+/.test(rawLine)) continue;
            if (/^\s*[-*_]{3,}\s*$/.test(rawLine)) continue;

            // Strip bullet markers (-, *, +, 1.) or footnote prefix ([^1]:)
            const cleaned = rawLine
                .replace(/^\s*\[\^[\w-]+\]:\s*/, "")
                .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
                .trim();

            if (!cleaned) continue;

            let matchedStructured = false;

            // 1. PDF Wikilinks
            wikilinkPdfRegex.lastIndex = 0;
            let wlPdf;
            while ((wlPdf = wikilinkPdfRegex.exec(cleaned)) !== null) {
                const pdfName = wlPdf[1].trim();
                if (pdfName) {
                    addSource({
                        type: "pdf",
                        key: `pdf:${pdfName.toLowerCase()}`,
                        label: pdfName,
                        raw: `[[${pdfName}]]`,
                        pdfName
                    });
                    matchedStructured = true;
                }
            }

            // 2. Unbracketed PDF filenames
            const withoutPdfWikilinks = cleaned.replace(wikilinkPdfRegex, " ");
            plainPdfRegex.lastIndex = 0;
            let plainPdf;
            while ((plainPdf = plainPdfRegex.exec(withoutPdfWikilinks)) !== null) {
                const pdfName = plainPdf[1].trim();
                if (pdfName) {
                    addSource({
                        type: "pdf",
                        key: `pdf:${pdfName.toLowerCase()}`,
                        label: pdfName,
                        raw: `[[${pdfName}]]`,
                        pdfName
                    });
                    matchedStructured = true;
                }
            }

            if (matchedStructured) continue;

            // 3. Markdown links [Title](https://...)
            mdLinkRegex.lastIndex = 0;
            let mdLink;
            while ((mdLink = mdLinkRegex.exec(cleaned)) !== null) {
                const title = mdLink[1].trim();
                const url = mdLink[2].trim();
                addSource({
                    type: "link",
                    key: `url:${url.toLowerCase()}`,
                    label: title ? `${title} (${url})` : url,
                    raw: `[${title}](${url})`
                });
                matchedStructured = true;
            }
            if (matchedStructured) continue;

            // 4. Bare URLs
            bareUrlRegex.lastIndex = 0;
            let urlMatch;
            while ((urlMatch = bareUrlRegex.exec(cleaned)) !== null) {
                const url = urlMatch[1].replace(/[.,;]+$/, "").trim();
                addSource({
                    type: "link",
                    key: `url:${url.toLowerCase()}`,
                    label: url,
                    raw: url
                });
                matchedStructured = true;
            }
            if (matchedStructured) continue;

            // 5. Internal Obsidian Wikilinks (non-PDF notes)
            genericWikilinkRegex.lastIndex = 0;
            let wlMatch;
            while ((wlMatch = genericWikilinkRegex.exec(cleaned)) !== null) {
                const inner = wlMatch[1].trim();
                const [targetWithAnchor, aliasPart] = inner.split("|");
                const targetBase = targetWithAnchor.split("#")[0].trim();
                const alias = (aliasPart || "").trim();
                if (targetBase) {
                    addSource({
                        type: "wikilink",
                        key: `wl:${targetBase.toLowerCase()}`,
                        label: alias ? `${alias} (${targetBase})` : targetBase,
                        raw: `[[${inner}]]`
                    });
                    matchedStructured = true;
                }
            }
            if (matchedStructured) continue;

            // 6. General plain-text source (e.g. textbook, lecture, citation)
            // Strip trailing page suffix like ", S. 12" or "(S. 12)" for clean base citation & deduplication
            const baseText = cleaned
                .replace(/(?:,\s*|\s*\()(?:S\.|Seite|p\.|pp\.)\s*[0-9a-zA-Z\-–]+\)?\s*$/i, "")
                .trim();
            if (baseText) {
                addSource({
                    type: "text",
                    key: `txt:${baseText.toLowerCase()}`,
                    label: baseText,
                    raw: baseText
                });
            }
        }
    }

    return sources;
}

/**
 * Extracts a list of unique PDF file names referenced in the '# Quellen' / '# Sources' section
 * of a note, including both bullet points and existing footnote definitions below them.
 *
 * @param {string} content - Full text of the Markdown note.
 * @returns {string[]} List of unique PDF filenames (e.g. ['lecture-notes.pdf']).
 */
function extractPdfsFromQuellen(content) {
    return extractSourcesFromQuellen(content)
        .filter(s => s.type === "pdf" && s.pdfName)
        .map(s => s.pdfName);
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

    // 3. Extract ALL sources (PDFs, links, notes, plain text) from '# Quellen' / '# Sources' (including existing footnotes)
    const sources = extractSourcesFromQuellen(content);

    if (sources.length === 0) {
        await triggerNormalFootnoteFallback(app, activeEditor, activeFile, content);
        return;
    }

    // 4. Select target source:
    //    If exactly 1 source is found, skip suggester entirely!
    let selectedSource = null;
    if (sources.length === 1) {
        selectedSource = sources[0];
    } else {
        if (!tp || !tp.system || typeof tp.system.suggester !== "function") {
            selectedSource = sources[0];
        } else {
            const displayNames = sources.map((src, idx) => `${idx + 1}. ${src.label}`);
            selectedSource = await tp.system.suggester(displayNames, sources, false, "Quelle für Fußnote auswählen:");
            if (!selectedSource) {
                // User pressed Esc / cancelled
                return;
            }
        }
    }

    // 5. Prompt for page number (for PDFs) or optional page/note (for all other sources)
    let extraInput = null;
    if (tp && tp.system && typeof tp.system.prompt === "function") {
        const promptLabel = selectedSource.type === "pdf"
            ? `Seite in ${selectedSource.pdfName} (leer für ohne Seite):`
            : `Seite / Zusatz für "${selectedSource.label}" (optional, Enter zum Überspringen):`;
        extraInput = await tp.system.prompt(promptLabel, "", false);
        if (extraInput === null || extraInput === undefined) {
            // User pressed Esc / cancelled
            return;
        }
    } else if (options.page) {
        extraInput = String(options.page);
    }

    // 6. Determine next available footnote index & format definition
    const nextNum = getNextFootnoteNumber(content);
    const footnoteRef = `[^${nextNum}]`;
    const trimmedExtra = String(extraInput || "").trim();
    let footnoteBody;

    if (selectedSource.type === "pdf") {
        const cleanPage = cleanPageInput(trimmedExtra);
        footnoteBody = cleanPage
            ? `[[${selectedSource.pdfName}#page=${cleanPage}]]`
            : `[[${selectedSource.pdfName}]]`;
    } else if (trimmedExtra) {
        const cleanPage = cleanPageInput(trimmedExtra);
        if (cleanPage && /^[0-9]+(?:\s*[-–]\s*[0-9]+)?$/.test(cleanPage)) {
            footnoteBody = `${selectedSource.raw}, S. ${cleanPage}`;
        } else {
            footnoteBody = `${selectedSource.raw} (${trimmedExtra})`;
        }
    } else {
        footnoteBody = selectedSource.raw;
    }

    const footnoteDef = `[^${nextNum}]: ${footnoteBody}`;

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

    showNotice(`Fußnote [^${nextNum}] zu '${footnoteBody}' eingefügt.`);
}

module.exports = insertPdfFootnote;
module.exports.extractSourcesFromQuellen = extractSourcesFromQuellen;
module.exports.extractPdfsFromQuellen = extractPdfsFromQuellen;
module.exports.getNextFootnoteNumber = getNextFootnoteNumber;
module.exports.cleanPageInput = cleanPageInput;
module.exports.triggerNormalFootnoteFallback = triggerNormalFootnoteFallback;
