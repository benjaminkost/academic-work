/**
 * Core Module: replaceUpLink
 *
 * Interactive workflow to reassign the `up` frontmatter property across multiple notes:
 * 1. Prompts the user to select an existing source note ("old up note") via Suggester.
 * 2. Scans the vault for all notes that reference this note in their `up` frontmatter property.
 * 3. Displays an interactive Obsidian checkbox Modal to select which of those child notes should be updated.
 * 4. Prompts the user to select an existing target note ("new up note") via Suggester.
 * 5. Replaces the old `up` link with the new `up` link (`[[Name]]` or `[[YYYYMMDDHHMM - Title|Title]]`)
 *    in all selected notes while preserving any other `up` entries and avoiding duplicates.
 */

function parseUpEntries(rawUp) {
    if (rawUp === undefined || rawUp === null) return [];
    if (Array.isArray(rawUp)) {
        return rawUp
            .filter(item => item !== undefined && item !== null && String(item).trim() !== "")
            .map(item => String(item).trim());
    }

    const str = String(rawUp).trim();
    if (!str) return [];

    const items = [];
    let current = "";
    let inQuotes = false;
    let quoteChar = "";
    let bracketDepth = 0;

    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (!inQuotes && (ch === '"' || ch === "'")) {
            inQuotes = true;
            quoteChar = ch;
            current += ch;
        } else if (inQuotes && ch === quoteChar) {
            inQuotes = false;
            quoteChar = "";
            current += ch;
        } else if (!inQuotes && ch === "[" && str[i + 1] === "[") {
            bracketDepth++;
            current += "[[";
            i++;
        } else if (!inQuotes && ch === "]" && str[i + 1] === "]") {
            bracketDepth = Math.max(0, bracketDepth - 1);
            current += "]]";
            i++;
        } else if (!inQuotes && bracketDepth === 0 && ch === ",") {
            if (current.trim()) {
                items.push(current.trim());
            }
            current = "";
        } else {
            current += ch;
        }
    }

    if (current.trim()) {
        items.push(current.trim());
    }

    return items;
}

function extractCleanLinkTarget(rawEntry) {
    if (rawEntry === undefined || rawEntry === null) return "";
    let str = String(rawEntry).trim();
    str = str.replace(/^["']+|["']+$/g, "").trim();
    str = str.replace(/^\[\[/, "").replace(/\]\]$/, "").trim();
    if (str.includes("|")) {
        str = str.split("|")[0].trim();
    }
    if (str.includes("#")) {
        str = str.split("#")[0].trim();
    }
    return str;
}

function doesEntryMatchFile(rawEntry, targetFile, sourceFilePath = "", metadataCache = null) {
    if (!targetFile) return false;
    const cleanTarget = extractCleanLinkTarget(rawEntry);
    if (!cleanTarget) return false;

    const cleanWithoutMd = cleanTarget.replace(/\.md$/i, "");
    const targetBasename = targetFile.basename || "";
    const targetPath = targetFile.path || "";
    const targetPathWithoutMd = targetPath.replace(/\.md$/i, "");
    const targetName = targetFile.name || (targetBasename ? `${targetBasename}.md` : "");

    if (metadataCache && typeof metadataCache.getFirstLinkpathDest === "function") {
        const resolved = metadataCache.getFirstLinkpathDest(cleanTarget, sourceFilePath);
        if (resolved && targetPath) {
            return resolved.path === targetPath;
        }
    }

    if (
        cleanTarget === targetBasename ||
        cleanWithoutMd === targetBasename ||
        (targetPath && (cleanTarget === targetPath || cleanWithoutMd === targetPathWithoutMd)) ||
        (targetName && cleanTarget === targetName)
    ) {
        return true;
    }

    if (targetBasename && cleanWithoutMd.endsWith(`/${targetBasename}`)) {
        return true;
    }

    return false;
}

function formatUpWikilink(targetFile) {
    const basename = typeof targetFile === "string"
        ? targetFile.replace(/\.md$/i, "").trim()
        : (targetFile?.basename || "");
    if (!basename) return "";

    const prefixMatch = basename.match(/^(\d{8,14})(?:\s*-\s*|\s+)(.+)$/);
    if (prefixMatch && prefixMatch[2] && prefixMatch[2].trim()) {
        return `[[${basename}|${prefixMatch[2].trim()}]]`;
    }
    return `[[${basename}]]`;
}

function computeUpdatedUpList(rawUp, oldUpFile, newUpFile, sourceFilePath = "", metadataCache = null) {
    const entries = parseUpEntries(rawUp);
    const newWikilink = formatUpWikilink(newUpFile);
    const updatedUp = [];
    let changed = false;
    let replacedCount = 0;

    const alreadyHasNewTarget = (list) =>
        list.some(item => doesEntryMatchFile(item, newUpFile, sourceFilePath, metadataCache));

    const newAlreadyInOriginal = entries.some(
        (entry) =>
            !doesEntryMatchFile(entry, oldUpFile, sourceFilePath, metadataCache) &&
            doesEntryMatchFile(entry, newUpFile, sourceFilePath, metadataCache)
    );

    let insertedNew = newAlreadyInOriginal;

    for (const entry of entries) {
        if (doesEntryMatchFile(entry, oldUpFile, sourceFilePath, metadataCache)) {
            changed = true;
            replacedCount++;
            if (!insertedNew && !alreadyHasNewTarget(updatedUp)) {
                updatedUp.push(newWikilink);
                insertedNew = true;
            }
        } else {
            updatedUp.push(entry);
        }
    }

    return { updatedUp, changed, replacedCount };
}

function findNotesWithUpReference(allFiles, oldUpFile, metadataCache, upFields = ["up", "parent", "parents"]) {
    if (!Array.isArray(allFiles) || !oldUpFile) return [];
    const keys = (Array.isArray(upFields) && upFields.length > 0) ? upFields : ["up", "parent", "parents"];
    const matches = [];

    for (const file of allFiles) {
        if (file.path === oldUpFile.path) continue;
        const cache = metadataCache ? metadataCache.getFileCache(file) : null;
        const fm = cache?.frontmatter;
        if (!fm) continue;

        let hasMatch = false;
        for (const k of keys) {
            const rawUp = fm[k];
            if (rawUp === undefined || rawUp === null) continue;
            const entries = parseUpEntries(rawUp);
            if (entries.some(entry => doesEntryMatchFile(entry, oldUpFile, file.path, metadataCache))) {
                hasMatch = true;
                break;
            }
        }
        if (hasMatch) {
            matches.push(file);
        }
    }

    matches.sort((a, b) => a.basename.localeCompare(b.basename, "de"));
    return matches;
}

function openChildSelectionModal(obsidianApp, obsidianApi, oldUpFile, candidateFiles) {
    const ModalBase = obsidianApi?.Modal;
    if (!ModalBase) {
        return Promise.resolve(null);
    }

    return new Promise((resolve) => {
        let resolved = false;
        const safeResolve = (val) => {
            if (!resolved) {
                resolved = true;
                resolve(val);
            }
        };

        class UpChildSelectionModal extends ModalBase {
            constructor(appInstance) {
                super(appInstance);
                this.selectedPaths = new Set(candidateFiles.map(f => f.path));
                this.searchQuery = "";
                this.checkboxElements = new Map();
            }

            onOpen() {
                const { contentEl } = this;
                contentEl.empty();
                contentEl.style.maxWidth = "640px";

                const titleEl = contentEl.createEl("h2", {
                    text: `Notizen mit "up: ${oldUpFile.basename}" auswählen`
                });
                titleEl.style.marginTop = "0";
                titleEl.style.marginBottom = "6px";

                const subtitleEl = contentEl.createEl("p", {
                    text: `${candidateFiles.length} Notiz(en) gefunden. Wähle aus, bei welchen die "up"-Verlinkung ersetzt werden soll:`
                });
                subtitleEl.style.color = "var(--text-muted)";
                subtitleEl.style.marginTop = "0";
                subtitleEl.style.marginBottom = "12px";

                const toolbarEl = contentEl.createEl("div");
                toolbarEl.style.display = "flex";
                toolbarEl.style.gap = "8px";
                toolbarEl.style.alignItems = "center";
                toolbarEl.style.marginBottom = "10px";
                toolbarEl.style.flexWrap = "wrap";

                const searchInput = toolbarEl.createEl("input", {
                    type: "search",
                    placeholder: "Notizen filtern...",
                    cls: "academic-work-input"
                });
                searchInput.style.flex = "1";
                searchInput.style.minWidth = "180px";

                const selectAllBtn = toolbarEl.createEl("button", { text: "Alle anwählen", cls: "academic-work-btn" });
                const deselectAllBtn = toolbarEl.createEl("button", { text: "Alle abwählen", cls: "academic-work-btn" });

                const listEl = contentEl.createEl("div");
                listEl.style.maxHeight = "48vh";
                listEl.style.overflowY = "auto";
                listEl.style.border = "1px solid var(--background-modifier-border)";
                listEl.style.borderRadius = "var(--radius-m, 6px)";
                listEl.style.padding = "6px";
                listEl.style.marginBottom = "14px";

                const footerEl = contentEl.createEl("div");
                footerEl.style.display = "flex";
                footerEl.style.justifyContent = "space-between";
                footerEl.style.alignItems = "center";
                footerEl.style.gap = "8px";

                const countEl = footerEl.createEl("span");
                countEl.style.color = "var(--text-muted)";
                countEl.style.fontSize = "0.9em";

                const btnGroupEl = footerEl.createEl("div");
                btnGroupEl.style.display = "flex";
                btnGroupEl.style.gap = "8px";

                const cancelBtn = btnGroupEl.createEl("button", { text: "Abbrechen", cls: "academic-work-btn" });
                const confirmBtn = btnGroupEl.createEl("button", {
                    text: "Weiter",
                    cls: "academic-work-btn-primary"
                });

                const setTxt = (el, txt) => {
                    if (typeof el.setText === "function") el.setText(txt);
                    else el.textContent = txt;
                };

                const updateStatus = () => {
                    const count = this.selectedPaths.size;
                    setTxt(countEl, `${count} von ${candidateFiles.length} ausgewählt`);
                    setTxt(confirmBtn, `Weiter (${count})`);
                    confirmBtn.disabled = count === 0;
                };

                const renderList = () => {
                    if (typeof listEl.empty === "function") listEl.empty();
                    else listEl.innerHTML = "";
                    this.checkboxElements.clear();
                    const q = this.searchQuery.trim().toLowerCase();
                    const filtered = q
                        ? candidateFiles.filter(f =>
                            f.basename.toLowerCase().includes(q) ||
                            f.path.toLowerCase().includes(q)
                        )
                        : candidateFiles;

                    if (filtered.length === 0) {
                        const emptyEl = listEl.createEl("div", { text: "Keine passenden Notizen zum Filter." });
                        emptyEl.style.padding = "12px";
                        emptyEl.style.color = "var(--text-muted)";
                        emptyEl.style.textAlign = "center";
                        return;
                    }

                    for (const file of filtered) {
                        const rowEl = listEl.createEl("div");
                        rowEl.style.display = "flex";
                        rowEl.style.alignItems = "flex-start";
                        rowEl.style.gap = "10px";
                        rowEl.style.padding = "6px 8px";
                        rowEl.style.borderRadius = "6px";
                        rowEl.style.cursor = "pointer";

                        const checkbox = rowEl.createEl("input", { type: "checkbox" });
                        checkbox.checked = this.selectedPaths.has(file.path);
                        checkbox.style.marginTop = "3px";
                        checkbox.style.cursor = "pointer";
                        this.checkboxElements.set(file.path, checkbox);

                        const infoEl = rowEl.createEl("div");
                        infoEl.style.display = "flex";
                        infoEl.style.flexDirection = "column";
                        infoEl.style.flex = "1";

                        const nameSpan = infoEl.createEl("span", { text: file.basename });
                        nameSpan.style.fontWeight = "500";

                        const folderPath = file.parent?.path && file.parent.path !== "/"
                            ? file.parent.path
                            : "/";
                        const pathSpan = infoEl.createEl("span", { text: folderPath });
                        pathSpan.style.fontSize = "0.8em";
                        pathSpan.style.color = "var(--text-muted)";

                        const toggleSelection = (checked) => {
                            if (checked) {
                                this.selectedPaths.add(file.path);
                            } else {
                                this.selectedPaths.delete(file.path);
                            }
                            checkbox.checked = checked;
                            updateStatus();
                        };

                        checkbox.addEventListener("change", (ev) => {
                            ev.stopPropagation();
                            toggleSelection(checkbox.checked);
                        });

                        rowEl.addEventListener("click", (ev) => {
                            if (ev.target === checkbox) return;
                            toggleSelection(!this.selectedPaths.has(file.path));
                        });
                    }
                };

                searchInput.addEventListener("input", () => {
                    this.searchQuery = searchInput.value || "";
                    renderList();
                });

                selectAllBtn.addEventListener("click", () => {
                    const q = this.searchQuery.trim().toLowerCase();
                    for (const file of candidateFiles) {
                        if (!q || file.basename.toLowerCase().includes(q) || file.path.toLowerCase().includes(q)) {
                            this.selectedPaths.add(file.path);
                        }
                    }
                    renderList();
                    updateStatus();
                });

                deselectAllBtn.addEventListener("click", () => {
                    const q = this.searchQuery.trim().toLowerCase();
                    for (const file of candidateFiles) {
                        if (!q || file.basename.toLowerCase().includes(q) || file.path.toLowerCase().includes(q)) {
                            this.selectedPaths.delete(file.path);
                        }
                    }
                    renderList();
                    updateStatus();
                });

                cancelBtn.addEventListener("click", () => {
                    safeResolve(null);
                    this.close();
                });

                confirmBtn.addEventListener("click", () => {
                    const chosen = candidateFiles.filter(f => this.selectedPaths.has(f.path));
                    safeResolve(chosen);
                    this.close();
                });

                renderList();
                updateStatus();
            }

            onClose() {
                const { contentEl } = this;
                if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
                safeResolve(null);
            }
        }

        const modal = new UpChildSelectionModal(obsidianApp);
        modal.open();
    });
}

function resolveVaultFile(ref, allFiles, metadataCache) {
    if (!ref) return null;
    if (typeof ref === "object" && ref.path && ref.basename) {
        return ref;
    }

    const clean = extractCleanLinkTarget(ref);
    if (!clean) return null;

    if (metadataCache && typeof metadataCache.getFirstLinkpathDest === "function") {
        const dest = metadataCache.getFirstLinkpathDest(clean, "");
        if (dest) return dest;
    }

    const cleanWithoutMd = clean.replace(/\.md$/i, "");
    return allFiles.find(f =>
        f.path === clean ||
        f.path.replace(/\.md$/i, "") === cleanWithoutMd ||
        f.basename === cleanWithoutMd ||
        f.name === clean
    ) || null;
}

function showNotice(message, duration = 6000, silent = false) {
    if (silent) return;
    if (typeof Notice !== "undefined") {
        new Notice(message, duration);
    } else {
        console.log(`[Notice] ${message}`);
    }
}

function replaceUpLink(tp, options = {}) {
    const promise = (async () => {
        const obsidianApp = options.app || tp?.app || (typeof app !== "undefined" ? app : null) || (typeof window !== "undefined" ? window.app : null);
        if (!obsidianApp || !obsidianApp.vault) {
            showNotice("Fehler: Obsidian App/Vault nicht verfügbar.", 6000, options.silent);
            return { modifiedFilesCount: 0, selectedCount: 0, updatedFiles: [] };
        }

        const { vault, fileManager, metadataCache, workspace } = obsidianApp;
        const allFiles = vault.getMarkdownFiles();
        if (!allFiles || allFiles.length === 0) {
            showNotice("Keine Markdown-Notizen im Vault gefunden.", 6000, options.silent);
            return { modifiedFilesCount: 0, selectedCount: 0, updatedFiles: [] };
        }

        const sortedFiles = [...allFiles].sort((a, b) => a.basename.localeCompare(b.basename, "de"));
        const activeFile = workspace && typeof workspace.getActiveFile === "function"
            ? workspace.getActiveFile()
            : null;

        // 1. Select the existing "old up" note
        let oldUpFile = null;
        if (options.oldUpNote) {
            oldUpFile = resolveVaultFile(options.oldUpNote, sortedFiles, metadataCache);
        } else {
            const oldOptions = [];
            const oldValues = [];

            if (activeFile) {
                oldOptions.push(`Aktuelle Notiz: ${activeFile.basename}`);
                oldValues.push(activeFile);
            }

            for (const f of sortedFiles) {
                if (activeFile && f.path === activeFile.path) continue;
                oldOptions.push(f.basename);
                oldValues.push(f);
            }

            oldUpFile = await tp.system.suggester(
                oldOptions,
                oldValues,
                false,
                "Bisherige 'up'-Notiz auswählen (alte übergeordnete Notiz)"
            );
        }

        if (!oldUpFile) {
            showNotice("Abgebrochen: Keine Ausgangs-Notiz ausgewählt.", 4000, options.silent);
            return { modifiedFilesCount: 0, selectedCount: 0, updatedFiles: [] };
        }

        // 2. Find all notes referencing oldUpFile in any configured parent field
        const upFields = (Array.isArray(options.upFields) && options.upFields.length > 0)
            ? options.upFields
            : ["up", "parent", "parents"];
        const matchingFiles = findNotesWithUpReference(allFiles, oldUpFile, metadataCache, upFields);
        if (matchingFiles.length === 0) {
            showNotice(
                `Keine Notizen gefunden, die "${oldUpFile.basename}" als 'up' eingetragen haben.`,
                6000,
                options.silent
            );
            return { modifiedFilesCount: 0, selectedCount: 0, updatedFiles: [], oldUpFile: oldUpFile.basename };
        }

        // 3. Let the user pick which child notes to update (Checkbox Modal)
        let selectedChildFiles = null;

        if (Array.isArray(options.selectedNotes)) {
            selectedChildFiles = [];
            for (const ref of options.selectedNotes) {
                const resolved = resolveVaultFile(ref, matchingFiles, metadataCache);
                if (resolved && !selectedChildFiles.some(f => f.path === resolved.path)) {
                    selectedChildFiles.push(resolved);
                }
            }
        } else if (options.selectAllMatches) {
            selectedChildFiles = [...matchingFiles];
        } else {
            const obsidianApi = options.obsidianApi
                || tp?.obsidian
                || (typeof window !== "undefined" && window.require ? (() => {
                    try { return window.require("obsidian"); } catch (_) { return null; }
                })() : null);

            if (obsidianApi && obsidianApi.Modal) {
                selectedChildFiles = await openChildSelectionModal(
                    obsidianApp,
                    obsidianApi,
                    oldUpFile,
                    matchingFiles
                );
            } else {
                selectedChildFiles = [];
                const allOptionSentinel = "__ALL__";
                const doneSentinel = "__DONE__";
                while (true) {
                    const remaining = matchingFiles.filter(
                        f => !selectedChildFiles.some(s => s.path === f.path)
                    );
                    if (remaining.length === 0) break;

                    const sugOpts = [
                        `Fertig (${selectedChildFiles.length} gewählt)`,
                        ...(selectedChildFiles.length === 0 ? [`Alle ${matchingFiles.length} gefundenen Notizen auswählen`] : []),
                        ...remaining.map(f => f.basename)
                    ];
                    const sugVals = [
                        doneSentinel,
                        ...(selectedChildFiles.length === 0 ? [allOptionSentinel] : []),
                        ...remaining
                    ];

                    const choice = await tp.system.suggester(
                        sugOpts,
                        sugVals,
                        false,
                        `Betroffene Notizen auswählen (${selectedChildFiles.length}/${matchingFiles.length})`
                    );

                    if (choice === undefined || choice === null) {
                        selectedChildFiles = null;
                        break;
                    }
                    if (choice === doneSentinel) {
                        break;
                    }
                    if (choice === allOptionSentinel) {
                        selectedChildFiles = [...matchingFiles];
                        break;
                    }
                    selectedChildFiles.push(choice);
                }
            }
        }

        if (!selectedChildFiles || selectedChildFiles.length === 0) {
            showNotice("Abgebrochen: Keine Notizen zur Aktualisierung ausgewählt.", 4000, options.silent);
            return { modifiedFilesCount: 0, selectedCount: 0, updatedFiles: [] };
        }

        // 4. Select the new "up" target note via Suggester
        let newUpFile = null;
        if (options.newUpNote) {
            newUpFile = resolveVaultFile(options.newUpNote, sortedFiles, metadataCache);
        } else {
            const candidateTargets = sortedFiles.filter(f => f.path !== oldUpFile.path);
            newUpFile = await tp.system.suggester(
                candidateTargets.map(f => f.basename),
                candidateTargets,
                false,
                `Neue 'up'-Notiz wählen (ersetzt "${oldUpFile.basename}" in ${selectedChildFiles.length} Notiz(en))`
            );
        }

        if (!newUpFile) {
            showNotice("Abgebrochen: Keine neue 'up'-Notiz ausgewählt.", 4000, options.silent);
            return { modifiedFilesCount: 0, selectedCount: selectedChildFiles.length, updatedFiles: [] };
        }

        if (newUpFile.path === oldUpFile.path) {
            showNotice("Alte und neue 'up'-Notiz sind identisch. Keine Änderung nötig.", 5000, options.silent);
            return { modifiedFilesCount: 0, selectedCount: selectedChildFiles.length, updatedFiles: [] };
        }

        // 5. Update `up` frontmatter property across selected notes
        let modifiedFilesCount = 0;
        const updatedFiles = [];

        for (let i = 0; i < selectedChildFiles.length; i++) {
            const file = selectedChildFiles[i];
            let fileChanged = false;

            try {
                await fileManager.processFrontMatter(file, (frontmatter) => {
                    for (const key of upFields) {
                        if (frontmatter[key] === undefined || frontmatter[key] === null) continue;

                        const { updatedUp, changed } = computeUpdatedUpList(
                            frontmatter[key],
                            oldUpFile,
                            newUpFile,
                            file.path,
                            metadataCache
                        );

                        if (changed) {
                            frontmatter[key] = updatedUp;
                            fileChanged = true;
                        }
                    }
                });
            } catch (err) {
                console.error(`[replaceUpLink] Fehler beim Aktualisieren von "${file.path}":`, err);
            }

            if (fileChanged) {
                modifiedFilesCount++;
                updatedFiles.push(file.path);
            }

            if ((i + 1) % 10 === 0) {
                await new Promise(r => setTimeout(r, 10));
            }
        }

        const newWikilink = formatUpWikilink(newUpFile);
        showNotice(
            `"up"-Verlinkung in ${modifiedFilesCount} von ${selectedChildFiles.length} Notiz(en) ersetzt: "${oldUpFile.basename}" -> ${newWikilink}`,
            8000,
            options.silent
        );

        return {
            oldUpFile: oldUpFile.basename,
            newUpFile: newUpFile.basename,
            newWikilink,
            matchedCount: matchingFiles.length,
            selectedCount: selectedChildFiles.length,
            modifiedFilesCount,
            updatedFiles,
            toString() {
                return "";
            },
            valueOf() {
                return "";
            },
            [Symbol.toPrimitive]() {
                return "";
            },
            toJSON() {
                return "";
            }
        };
    })();

    promise.toString = () => "";
    promise.valueOf = () => "";
    if (typeof Symbol !== "undefined" && Symbol.toPrimitive) {
        promise[Symbol.toPrimitive] = () => "";
    }

    return promise;
}

module.exports = replaceUpLink;
module.exports.parseUpEntries = parseUpEntries;
module.exports.extractCleanLinkTarget = extractCleanLinkTarget;
module.exports.doesEntryMatchFile = doesEntryMatchFile;
module.exports.formatUpWikilink = formatUpWikilink;
module.exports.computeUpdatedUpList = computeUpdatedUpList;
module.exports.findNotesWithUpReference = findNotesWithUpReference;
module.exports.openChildSelectionModal = openChildSelectionModal;
module.exports.resolveVaultFile = resolveVaultFile;
