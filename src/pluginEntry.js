"use strict";

const obsidian = require("obsidian");
const {
    Plugin,
    PluginSettingTab,
    Setting,
    Modal,
    FuzzySuggestModal,
    AbstractInputSuggest,
    ItemView,
    Notice
} = obsidian;

const findQuestionCalloutsMod = require("./cores/findQuestionCallouts.js");
const insertPdfFootnoteMod = require("./cores/insertPdfFootnote.js");
const createAtomicNotesMod = require("./cores/createAtomicNotes.js");
const createOverArchingMod = require("./cores/createOverArchingNoteWithAtomicNotes.js");
const createNumberedNotesMod = require("./cores/createNumberedNotesWithTemplate.js");

const VIEW_TYPE_QUESTIONS = "academic-work-questions-view";

const DEFAULT_SETTINGS = {
    templateFolder: "",
    defaultTargetFolder: "",
    upPropertyName: "up",
    sourcesHeadings: "Quellen, Sources",
    stopHeadings: "Übungsaufgaben, Quellen, Referenz, Unterthemen",
    defaultUseTimestamp: true,
    defaultConvertPdfLinksToFootnotes: true,
    showRibbonIcon: true
};

function resolveEffectiveTemplateFolder(app, configuredFolder = "") {
    const explicit = String(configuredFolder || "").trim().replace(/^\/+|\/+$/g, "");
    if (explicit) return explicit;
    const tpFolder = app?.plugins?.plugins?.["templater-obsidian"]?.settings?.templates_folder;
    if (tpFolder && typeof tpFolder === "string" && tpFolder.trim()) {
        return tpFolder.trim().replace(/^\/+|\/+$/g, "");
    }
    const coreFolder = app?.internalPlugins?.plugins?.templates?.instance?.options?.folder;
    if (coreFolder && typeof coreFolder === "string" && coreFolder.trim()) {
        return coreFolder.trim().replace(/^\/+|\/+$/g, "");
    }
    return "Templates";
}

// ============================================================================
// 1. NATIVE OBSIDIAN PROMPT & FUZZY SUGGESTER MODALS (REPLACES tp.system)
// ============================================================================

class NativeFuzzySuggestModal extends FuzzySuggestModal {
    constructor(app, displayItems, values, placeholder) {
        super(app);
        this.items = (displayItems || []).map((label, idx) => ({
            label: String(label),
            value: Array.isArray(values) ? values[idx] : label
        }));
        this.resolved = false;
        this.selectedItem = null;
        if (placeholder) {
            this.setPlaceholder(placeholder);
        }
    }

    getItems() {
        return this.items;
    }

    getItemText(item) {
        return item.label;
    }

    onChooseItem(item) {
        this.selectedItem = item;
        this.resolved = true;
        if (this._resolve) {
            this._resolve(item.value);
        }
    }

    onClose() {
        super.onClose();
        setTimeout(() => {
            if (!this.resolved && this._resolve) {
                this.resolved = true;
                this._resolve(null);
            }
        }, 20);
    }

    openAndAwait() {
        return new Promise((resolve) => {
            this._resolve = resolve;
            this.open();
        });
    }
}

class NativeTextPromptModal extends Modal {
    constructor(app, label, defaultValue = "", multiline = false) {
        super(app);
        this.label = label || "Eingabe:";
        this.defaultValue = defaultValue || "";
        this.multiline = Boolean(multiline);
        this.resolved = false;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        const titleEl = contentEl.createEl("div", {
            text: this.label
        });
        titleEl.style.cssText = "font-weight: 600; font-size: 0.96em; margin-bottom: 10px; color: var(--text-normal);";

        const inputEl = this.multiline
            ? contentEl.createEl("textarea", { cls: "academic-work-textarea" })
            : contentEl.createEl("input", { type: "text", cls: "academic-work-input" });
        inputEl.value = this.defaultValue;

        const footer = contentEl.createEl("div");
        footer.style.cssText = "display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px;";

        const cancelBtn = footer.createEl("button", { text: "Abbrechen", cls: "academic-work-btn" });
        const okBtn = footer.createEl("button", { text: "OK", cls: "academic-work-btn-primary" });

        const submit = () => {
            if (this.resolved) return;
            this.resolved = true;
            const val = inputEl.value;
            this.close();
            if (this._resolve) this._resolve(val);
        };

        cancelBtn.addEventListener("click", () => {
            if (this.resolved) return;
            this.resolved = true;
            this.close();
            if (this._resolve) this._resolve(null);
        });
        okBtn.addEventListener("click", submit);

        if (!this.multiline) {
            inputEl.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    submit();
                }
            });
        }

        setTimeout(() => {
            if (typeof inputEl.focus === "function") inputEl.focus();
            if (typeof inputEl.select === "function") inputEl.select();
        }, 10);
    }

    onClose() {
        this.contentEl.empty();
        if (!this.resolved && this._resolve) {
            this.resolved = true;
            this._resolve(null);
        }
    }

    openAndAwait() {
        return new Promise((resolve) => {
            this._resolve = resolve;
            this.open();
        });
    }
}

/**
 * Builds a native `tp`-compatible adapter object powered purely by Obsidian's native API
 * (and automatically delegating `tp.file.create_new` to Templater if installed, with full standalone fallback).
 */
function createNativeTpAdapter(app, plugin) {
    const formatNow = (fmt = "YYYY-MM-DD") => {
        if (typeof window !== "undefined" && typeof window.moment === "function") {
            return window.moment().format(fmt);
        }
        return findQuestionCalloutsMod.resolveTemplaterPlaceholders(`<% tp.date.now("${fmt}") %>`, {
            fileName: "",
            rawTitle: "",
            now: new Date()
        });
    };

    const tp = {
        app,
        obsidian,
        config: {
            get target_file() {
                return app.workspace.getActiveFile();
            }
        },
        date: {
            now: (fmt = "YYYY-MM-DD") => formatNow(fmt)
        },
        file: {
            create_new: async (tplFile, filename, openNew = false, folderObj = null) => {
                // Delegate to installed Templater plugin if available
                const templaterPlugin = app?.plugins?.plugins?.["templater-obsidian"];
                const tpInternal = templaterPlugin?.templater?.current_functions_object?.file;
                if (tpInternal && typeof tpInternal.create_new === "function") {
                    try {
                        return await tpInternal.create_new(tplFile, filename, openNew, folderObj);
                    } catch (_) {}
                }

                // Standalone fallback without requiring Templater plugin
                const rawTpl = tplFile ? await app.vault.read(tplFile) : "";
                const folderPath = typeof folderObj === "string"
                    ? folderObj
                    : (folderObj?.path && folderObj.path !== "/" ? folderObj.path : "");
                const resolved = findQuestionCalloutsMod.resolveTemplaterPlaceholders(rawTpl, {
                    fileName: filename,
                    rawTitle: filename.includes(" - ") ? filename.split(" - ").slice(1).join(" - ") : filename,
                    folder: folderPath,
                    now: new Date()
                });
                const targetPath = folderPath ? `${folderPath}/${filename}.md` : `${filename}.md`;
                if (folderPath && !app.vault.getAbstractFileByPath(folderPath)) {
                    await app.vault.createFolder(folderPath);
                }
                const created = await app.vault.create(targetPath, resolved);
                if (openNew && app.workspace?.getLeaf) {
                    const leaf = app.workspace.getLeaf(false);
                    if (leaf?.openFile) await leaf.openFile(created);
                }
                return created;
            }
        },
        system: {
            suggester: async (displayItems, values, _throwOnCancel = false, placeholder = "") => {
                const modal = new NativeFuzzySuggestModal(app, displayItems, values, placeholder);
                return await modal.openAndAwait();
            },
            prompt: async (label, defaultValue = "", _throwOnCancel = false, multiline = false) => {
                const modal = new NativeTextPromptModal(app, label, defaultValue, multiline);
                return await modal.openAndAwait();
            }
        },
        user: {
            createAtomicNotes: (tpCtx, opts) => createAtomicNotesMod(tpCtx || tp, {
                templateFolder: resolveEffectiveTemplateFolder(app, plugin.settings.templateFolder),
                targetFolder: plugin.settings.defaultTargetFolder,
                ...opts
            }),
            createOverArchingNoteWithAtomicNotes: (tpCtx, opts) => createOverArchingMod(tpCtx || tp, {
                templateFolder: resolveEffectiveTemplateFolder(app, plugin.settings.templateFolder),
                targetFolder: plugin.settings.defaultTargetFolder,
                ...opts
            }),
            createNumberedNotesWithTemplate: (tpCtx, opts) => createNumberedNotesMod(tpCtx || tp, {
                templateFolder: resolveEffectiveTemplateFolder(app, plugin.settings.templateFolder),
                targetFolder: plugin.settings.defaultTargetFolder,
                ...opts
            }),
            insertPdfFootnote: (tpCtx, opts) => insertPdfFootnoteMod(tpCtx || tp, opts),
            findQuestionCallouts: (tpCtx, opts) => findQuestionCalloutsMod(tpCtx || tp, opts)
        }
    };

    return tp;
}

// ============================================================================
// 2. REGISTERED RIGHT-SIDEBAR ITEMVIEW FOR [!question] CALLOUTS
// ============================================================================

class AcademicQuestionCalloutsView extends ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.currentPayload = null;
    }

    getViewType() {
        return VIEW_TYPE_QUESTIONS;
    }

    getDisplayText() {
        return "Fragen (!question)";
    }

    getIcon() {
        return "help-circle";
    }

    async onOpen() {
        if (!this.currentPayload) {
            const tp = createNativeTpAdapter(this.app, this.plugin);
            const vaultIndex = findQuestionCalloutsMod.buildQuestionVaultIndex(this.app);
            const col = await findQuestionCalloutsMod.collectFilteredQuestions(this.app, vaultIndex, {
                status: "all"
            });
            this.currentPayload = {
                questions: col.questions,
                filterSummary: "Alle Notizen",
                onEditFilters: () => {
                    findQuestionCalloutsMod.openQuestionFilterModal(this.app, tp, vaultIndex, {});
                },
                onSaveNote: async (visibleQuestions) => {
                    if (!visibleQuestions || visibleQuestions.length === 0) return;
                    await findQuestionCalloutsMod.generateQuestionsNote(this.app, tp, visibleQuestions, {
                        targetFolder: this.plugin.settings.defaultTargetFolder,
                        noteTitle: "Fragensammlung",
                        useTimestamp: this.plugin.settings.defaultUseTimestamp,
                        groupBy: "note",
                        filterSummary: "Alle Notizen"
                    });
                }
            };
        }
        await this.renderPayload(this.currentPayload);
    }

    async renderPayload(payload) {
        this.currentPayload = payload;
        const tp = createNativeTpAdapter(this.app, this.plugin);
        await findQuestionCalloutsMod.openQuestionsInRightSidebar(this.app, tp, payload);
    }

    async onClose() {
        if (this.containerEl) {
            this.containerEl.empty?.();
        }
    }
}

// ============================================================================
// 3. UNIFIED BATCH NOTE CREATION MODAL (NAME LIST + NUMBERED SERIES)
// ============================================================================

class AcademicBatchCreateModal extends Modal {
    constructor(app, plugin, initialMode = "list") {
        super(app);
        this.plugin = plugin;
        this.mode = initialMode; // "list" | "numbered"
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        const tp = createNativeTpAdapter(this.app, this.plugin);
        const templateFolder = resolveEffectiveTemplateFolder(this.app, this.plugin.settings.templateFolder);
        let templates = this.app.vault.getMarkdownFiles()
            .filter(f => templateFolder && f.path.startsWith(templateFolder + "/"));
        if (templates.length === 0) {
            templates = this.app.vault.getMarkdownFiles();
        }
        templates.sort((a, b) => a.path.localeCompare(b.path, "de"));

        const allNotes = [...this.app.vault.getMarkdownFiles()]
            .sort((a, b) => a.basename.localeCompare(b.basename, "de"));

        let selectedTemplatePath = templates[0]?.path || "";
        let targetFolder = this.plugin.settings.defaultTargetFolder || "";
        let upNoteName = "";
        let useTimestamp = this.plugin.settings.defaultUseTimestamp;
        let addCodeTag = false;

        // Mode-specific state
        let rawNamesList = "";
        let numberPattern = "Aufgabe {n}";
        let startNumStr = "1";
        let endNumStr = "5";

        const headerRow = contentEl.createEl("div");
        headerRow.style.cssText = "display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; gap: 10px; flex-wrap: wrap;";

        const titleEl = headerRow.createEl("div", { text: "Batch-Erstellung mit Template" });
        titleEl.style.cssText = "font-size: 1.05em; font-weight: 600; color: var(--text-normal);";

        const tabWrap = headerRow.createEl("div");
        tabWrap.style.cssText = "display: flex; gap: 6px;";

        const btnModeList = tabWrap.createEl("button", { text: "Namensliste", cls: "academic-work-btn" });
        const btnModeNum = tabWrap.createEl("button", { text: "Nummerierte Serie", cls: "academic-work-btn" });

        // Template & Metadata Card
        const metaBox = contentEl.createEl("div", { cls: "academic-work-modal-section" });
        const grid = metaBox.createEl("div", { cls: "academic-work-modal-grid-2" });

        // Template Select
        const tplCol = grid.createEl("div");
        const tplLbl = tplCol.createEl("label", { text: "Template:" });
        tplLbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 4px;";
        const tplSel = tplCol.createEl("select", { cls: "academic-work-select" });
        for (const t of templates) {
            const label = templateFolder && t.path.startsWith(templateFolder + "/")
                ? t.path.slice(templateFolder.length + 1).replace(/\.md$/i, "")
                : t.path.replace(/\.md$/i, "");
            const opt = tplSel.createEl("option", { text: label, value: t.path });
            if (t.path === selectedTemplatePath) opt.selected = true;
        }
        tplSel.addEventListener("change", () => { selectedTemplatePath = tplSel.value; });

        // Target Folder
        const folderCol = grid.createEl("div");
        const folderLbl = folderCol.createEl("label", { text: "Zielordner (leer = Vault-Root):" });
        folderLbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 4px;";
        const folderInp = folderCol.createEl("input", { type: "text", cls: "academic-work-input" });
        folderInp.placeholder = "z. B. Notes";
        folderInp.value = targetFolder;
        folderInp.addEventListener("input", () => { targetFolder = folderInp.value.trim(); });

        // Parent topic (up:)
        const upRow = metaBox.createEl("div");
        upRow.style.cssText = "margin-top: 8px;";
        const upLbl = upRow.createEl("label", { text: "Oberthema (up:) — optional:" });
        upLbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 4px;";
        const upInp = upRow.createEl("input", { type: "text", cls: "academic-work-input" });
        upInp.placeholder = "Name der übergeordneten Notiz (optional)...";
        upInp.setAttribute("list", "academic-work-up-notes-dl");
        upInp.addEventListener("input", () => { upNoteName = upInp.value.trim(); });

        const upDl = metaBox.createEl("datalist");
        upDl.id = "academic-work-up-notes-dl";
        for (const n of allNotes.slice(0, 300)) {
            const o = upDl.createEl("option");
            o.value = n.basename;
        }

        // Checkboxes
        const cbRow = metaBox.createEl("div");
        cbRow.style.cssText = "display: flex; gap: 16px; flex-wrap: wrap; margin-top: 8px; font-size: 0.84em; color: var(--text-muted);";

        const tsLabel = cbRow.createEl("label");
        tsLabel.style.cssText = "display: inline-flex; align-items: center; gap: 5px; cursor: pointer;";
        const tsCb = tsLabel.createEl("input", { type: "checkbox" });
        tsCb.checked = useTimestamp;
        tsCb.addEventListener("change", () => { useTimestamp = tsCb.checked; });
        tsLabel.createSpan({ text: "Zeitstempel-Präfix (YYYYMMDDHHmm - ...)" });

        const tagLabel = cbRow.createEl("label");
        tagLabel.style.cssText = "display: inline-flex; align-items: center; gap: 5px; cursor: pointer;";
        const tagCb = tagLabel.createEl("input", { type: "checkbox" });
        tagCb.checked = addCodeTag;
        tagCb.addEventListener("change", () => { addCodeTag = tagCb.checked; });
        tagLabel.createSpan({ text: "#addedByCode Tag hinzufügen" });

        // Dynamic Mode Container
        const modeBox = contentEl.createEl("div", { cls: "academic-work-modal-section" });

        const renderModeInputs = () => {
            const isList = this.mode === "list";
            btnModeList.className = isList ? "academic-work-btn-primary" : "academic-work-btn";
            btnModeNum.className = !isList ? "academic-work-btn-primary" : "academic-work-btn";
            modeBox.empty();

            if (isList) {
                const lbl = modeBox.createEl("label", {
                    text: "Notiznamen (ein Name pro Zeile oder kommagetrennt):"
                });
                lbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 6px;";
                const ta = modeBox.createEl("textarea", { cls: "academic-work-textarea" });
                ta.placeholder = "Thema 1\nThema 2\nThema 3";
                ta.value = rawNamesList;
                ta.addEventListener("input", () => { rawNamesList = ta.value; });
            } else {
                const lbl = modeBox.createEl("label", {
                    text: "Namensmuster (z. B. 'Aufgabe {n}', 'Übungsblatt {0n}', 'Name {fortlaufende Nummer}'):"
                });
                lbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 6px;";
                const patInp = modeBox.createEl("input", { type: "text", cls: "academic-work-input" });
                patInp.value = numberPattern;
                patInp.addEventListener("input", () => { numberPattern = patInp.value; });

                const numGrid = modeBox.createEl("div", { cls: "academic-work-modal-grid-2" });
                numGrid.style.marginTop = "8px";

                const sCol = numGrid.createEl("div");
                const sLbl = sCol.createEl("label", { text: "Startnummer:" });
                sLbl.style.cssText = "font-size: 0.82em; font-weight: 600; display: block; margin-bottom: 4px;";
                const sInp = sCol.createEl("input", { type: "text", cls: "academic-work-input" });
                sInp.value = startNumStr;
                sInp.addEventListener("input", () => { startNumStr = sInp.value; });

                const eCol = numGrid.createEl("div");
                const eLbl = eCol.createEl("label", { text: "Endnummer:" });
                eLbl.style.cssText = "font-size: 0.82em; font-weight: 600; display: block; margin-bottom: 4px;";
                const eInp = eCol.createEl("input", { type: "text", cls: "academic-work-input" });
                eInp.value = endNumStr;
                eInp.addEventListener("input", () => { endNumStr = eInp.value; });
            }
        };

        btnModeList.addEventListener("click", () => {
            this.mode = "list";
            useTimestamp = true;
            tsCb.checked = true;
            renderModeInputs();
        });
        btnModeNum.addEventListener("click", () => {
            this.mode = "numbered";
            useTimestamp = false;
            tsCb.checked = false;
            renderModeInputs();
        });

        renderModeInputs();

        // Footer
        const footer = contentEl.createEl("div");
        footer.style.cssText = "display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px;";

        const cancelBtn = footer.createEl("button", { text: "Abbrechen", cls: "academic-work-btn" });
        cancelBtn.addEventListener("click", () => this.close());

        const createBtn = footer.createEl("button", { text: "Notizen erstellen", cls: "academic-work-btn-primary" });
        createBtn.addEventListener("click", async () => {
            if (!selectedTemplatePath) {
                new Notice("Bitte ein Template auswählen.");
                return;
            }

            if (this.mode === "numbered") {
                this.close();
                await createNumberedNotesMod(tp, {
                    templateFile: selectedTemplatePath,
                    pattern: numberPattern,
                    startNum: startNumStr,
                    endNum: endNumStr,
                    upTopic: upNoteName || null,
                    targetFolder,
                    useTimestamp,
                    addTag: addCodeTag
                });
                return;
            }

            // Name List mode
            const names = rawNamesList
                .replace(/\r?\n/g, ",")
                .split(",")
                .map(n => n.trim())
                .filter(Boolean);

            if (names.length === 0) {
                new Notice("Bitte mindestens einen Notiznamen eingeben.");
                return;
            }

            const tplFile = this.app.vault.getAbstractFileByPath(selectedTemplatePath);
            if (!tplFile) {
                new Notice(`Template nicht gefunden: ${selectedTemplatePath}`);
                return;
            }
            const tplContent = await this.app.vault.read(tplFile);
            const now = new Date();
            const tsPrefix = tp.date.now("YYYYMMDDHHmm");
            const cleanFolder = targetFolder.replace(/^\/+|\/+$/g, "");
            if (cleanFolder && !this.app.vault.getAbstractFileByPath(cleanFolder)) {
                await this.app.vault.createFolder(cleanFolder);
            }

            let createdCount = 0;
            for (const rawName of names) {
                const cleanTitle = rawName.replace(/[\\/:|#^\[\]*?"<>]/g, "").trim();
                if (!cleanTitle) continue;
                const fileName = useTimestamp ? `${tsPrefix} - ${cleanTitle}` : cleanTitle;
                const filePath = cleanFolder ? `${cleanFolder}/${fileName}.md` : `${fileName}.md`;

                let finalContent = findQuestionCalloutsMod.resolveTemplaterPlaceholders(tplContent, {
                    fileName,
                    rawTitle: cleanTitle,
                    folder: cleanFolder,
                    now,
                    tp
                });

                if (upNoteName) {
                    const aliasPart = upNoteName.includes(" - ") ? `|${upNoteName.split(" - ").slice(1).join(" - ")}` : "";
                    const upLine = `  - "[[${upNoteName}${aliasPart}]]"`;
                    const regexForUpSection = /^up:[ \t]*(?:\r?\n((?:[ \t]+-.*(?:\r?\n|$))*))?/m;
                    if (regexForUpSection.test(finalContent)) {
                        finalContent = finalContent.replace(regexForUpSection, (_m, existing) => {
                            const existingLines = (existing || "")
                                .split(/\r?\n/)
                                .filter(line => line.trim().length > 0 && !line.includes("<%"))
                                .map(line => line + "\n")
                                .join("");
                            return `up:\n${existingLines}${upLine}\n`;
                        });
                    } else if (/^---\r?\n[\s\S]*?\r?\n---/.test(finalContent)) {
                        finalContent = finalContent.replace(/\r?\n---/, `\nup:\n${upLine}\n---`);
                    }
                }

                if (addCodeTag) {
                    finalContent = createNumberedNotesMod.addTagToFrontmatter(finalContent, "addedByCode");
                }

                const existingFile = this.app.vault.getAbstractFileByPath(filePath);
                if (existingFile) {
                    await this.app.vault.modify(existingFile, finalContent);
                } else {
                    await this.app.vault.create(filePath, finalContent);
                }
                createdCount++;
            }

            this.close();
            new Notice(`${createdCount} Notizen erfolgreich erstellt.`);
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

// ============================================================================
// 4. FOLDER INPUT SUGGESTER & PLUGIN SETTINGS TAB
// ============================================================================

const BaseInputSuggest = typeof AbstractInputSuggest === "function" ? AbstractInputSuggest : class {};

class FolderInputSuggest extends BaseInputSuggest {
    constructor(app, inputEl, onSelectFolder) {
        super(app, inputEl);
        this.app = app;
        this.inputEl = inputEl;
        this.onSelectFolder = onSelectFolder;
    }

    getSuggestions(query) {
        const q = String(query || "").trim().toLowerCase();
        const loaded = (this.app?.vault && typeof this.app.vault.getAllLoadedFiles === "function")
            ? this.app.vault.getAllLoadedFiles()
            : [];
        const folders = loaded
            .filter(f => f && Array.isArray(f.children))
            .map(f => (f.path === "/" ? "" : f.path))
            .filter(p => p.length > 0)
            .sort((a, b) => a.localeCompare(b, "de"));
        return folders.filter(p => !q || p.toLowerCase().includes(q)).slice(0, 60);
    }

    renderSuggestion(folderPath, el) {
        if (el && typeof el.setText === "function") {
            el.setText(folderPath);
        } else if (el) {
            el.textContent = folderPath;
        }
    }

    selectSuggestion(folderPath) {
        if (this.inputEl) {
            this.inputEl.value = folderPath;
            if (typeof this.inputEl.trigger === "function") {
                this.inputEl.trigger("input");
            }
        }
        if (typeof this.onSelectFolder === "function") {
            this.onSelectFolder(folderPath);
        }
        if (typeof this.close === "function") {
            this.close();
        }
    }
}

function attachFolderSuggest(app, inputEl, onSelectFolder) {
    if (!inputEl || typeof AbstractInputSuggest !== "function") return null;
    try {
        return new FolderInputSuggest(app, inputEl, onSelectFolder);
    } catch (_) {
        return null;
    }
}

class AcademicWorkSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();

        containerEl.createEl("h2", { text: "Academic Work — Einstellungen" });

        new Setting(containerEl)
            .setName("Template-Ordner")
            .setDesc("Relativer Pfad im Vault zu deinen Notiz-Templates (leer = automatische Erkennung aus Templater/Obsidian).")
            .addText(text => {
                text
                    .setPlaceholder("Templates")
                    .setValue(this.plugin.settings.templateFolder)
                    .onChange(async (value) => {
                        this.plugin.settings.templateFolder = value.trim();
                        await this.plugin.saveSettings();
                    });
                attachFolderSuggest(this.app, text.inputEl, async (folder) => {
                    this.plugin.settings.templateFolder = folder;
                    await this.plugin.saveSettings();
                });
            });

        new Setting(containerEl)
            .setName("Standard-Zielordner für neue Notizen")
            .setDesc("Leer lassen für Vault-Root oder Ordnerpfad auswählen.")
            .addText(text => {
                text
                    .setPlaceholder("Leer = Vault-Root")
                    .setValue(this.plugin.settings.defaultTargetFolder)
                    .onChange(async (value) => {
                        this.plugin.settings.defaultTargetFolder = value.trim();
                        await this.plugin.saveSettings();
                    });
                attachFolderSuggest(this.app, text.inputEl, async (folder) => {
                    this.plugin.settings.defaultTargetFolder = folder;
                    await this.plugin.saveSettings();
                });
            });

        new Setting(containerEl)
            .setName("Zeitstempel-Präfix standardmäßig aktivieren")
            .setDesc("Fügt neuen Notizen standardmäßig YYYYMMDDHHmm - vor dem Namen hinzu.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.defaultUseTimestamp)
                .onChange(async (value) => {
                    this.plugin.settings.defaultUseTimestamp = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("Nicht-Themen-Überschriften beim Aufteilen ignorieren")
            .setDesc("Kommagetrennte Liste von Überschriften, die beim Aufteilen in atomare Notizen nicht als eigene Notiz ausgelagert werden.")
            .addText(text => text
                .setPlaceholder("Übungsaufgaben, Quellen, Referenz, Unterthemen")
                .setValue(this.plugin.settings.stopHeadings)
                .onChange(async (value) => {
                    this.plugin.settings.stopHeadings = value;
                    await this.plugin.saveSettings();
                }));
    }
}

// ============================================================================
// 5. MAIN PLUGIN CLASS
// ============================================================================

class AcademicWorkPlugin extends Plugin {
    async onload() {
        await this.loadSettings();

        // Register Right-Sidebar Question Callouts View
        this.registerView(
            VIEW_TYPE_QUESTIONS,
            (leaf) => new AcademicQuestionCalloutsView(leaf, this)
        );

        // Optional Ribbon Icon for Question Callouts
        if (this.settings.showRibbonIcon && typeof this.addRibbonIcon === "function") {
            this.addRibbonIcon("help-circle", "Academic Work: Fragen-Callouts (!question) suchen", () => {
                this.openQuestionCalloutsModal();
            });
        }

        // 1. Find [!question] callouts (Modal -> Sidebar or Note)
        this.addCommand({
            id: "find-question-callouts",
            name: "Fragen-Callouts (!question) suchen (Sidebar oder Note generieren)",
            callback: () => {
                this.openQuestionCalloutsModal();
            }
        });

        // 2. Directly open [!question] callouts in Right Sidebar
        this.addCommand({
            id: "open-question-callouts-sidebar",
            name: "Fragen-Callouts (!question) direkt in der rechten Sidebar öffnen",
            callback: async () => {
                await this.activateQuestionSidebarView();
            }
        });

        // 3. Insert source / PDF footnote (with standard footnote fallback)
        this.addCommand({
            id: "insert-pdf-footnote",
            name: "Quellen- / PDF-Fußnote einfügen (mit Standard-Fußnoten-Fallback)",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                await insertPdfFootnoteMod(tp);
            }
        });

        // 4. Split into Atomic Notes (standard)
        this.addCommand({
            id: "create-atomic-notes",
            name: "Atomare Notizen aus Überschriften erstellen",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                const stopHeadings = this.getStopHeadingsList();
                await createAtomicNotesMod(tp, {
                    templateFolder: this.getEffectiveTemplateFolder(),
                    targetFolder: this.settings.defaultTargetFolder,
                    stopHeadings
                });
            }
        });

        // 6. Keep Overarching Note & Split Sub-Notes
        this.addCommand({
            id: "create-overarching-atomic-notes",
            name: "Oberthema-Notiz behalten & Unter-Notizen abspalten",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                const stopHeadings = this.getStopHeadingsList();
                await createOverArchingMod(tp, {
                    templateFolder: this.getEffectiveTemplateFolder(),
                    targetFolder: this.settings.defaultTargetFolder,
                    stopHeadings
                });
            }
        });

        // 7. Batch-Create Notes from Template (Name List)
        this.addCommand({
            id: "bulk-create-notes-with-template",
            name: "Batch-Erstellung mit Template (Namensliste)",
            callback: () => {
                new AcademicBatchCreateModal(this.app, this, "list").open();
            }
        });

        // 8. Batch-Create Notes from Template (Numbered Series)
        this.addCommand({
            id: "create-numbered-notes-with-template",
            name: "Batch-Erstellung mit Template (Nummerierte Notiz-Serie)",
            callback: () => {
                new AcademicBatchCreateModal(this.app, this, "numbered").open();
            }
        });

        // Settings tab
        this.addSettingTab(new AcademicWorkSettingTab(this.app, this));
    }

    onunload() {
        if (this.app?.workspace?.detachLeavesOfType) {
            this.app.workspace.detachLeavesOfType(VIEW_TYPE_QUESTIONS);
        }
    }

    getStopHeadingsList() {
        return String(this.settings.stopHeadings || "")
            .split(",")
            .map(s => s.trim())
            .filter(Boolean);
    }

    getEffectiveTemplateFolder() {
        return resolveEffectiveTemplateFolder(this.app, this.settings.templateFolder);
    }

    async openQuestionCalloutsModal() {
        const tp = createNativeTpAdapter(this.app, this);
        await findQuestionCalloutsMod(tp, {
            templateFolder: this.getEffectiveTemplateFolder(),
            targetFolder: this.settings.defaultTargetFolder,
            useTimestamp: this.settings.defaultUseTimestamp
        });
    }

    async activateQuestionSidebarView(payload = null) {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType?.(VIEW_TYPE_QUESTIONS)?.[0] || null;
        if (!leaf && typeof workspace.getRightLeaf === "function") {
            leaf = workspace.getRightLeaf(false);
            if (leaf && typeof leaf.setViewState === "function") {
                await leaf.setViewState({ type: VIEW_TYPE_QUESTIONS, active: true });
            }
        }
        if (leaf) {
            workspace.revealLeaf?.(leaf);
            if (payload && leaf.view instanceof AcademicQuestionCalloutsView) {
                await leaf.view.renderPayload(payload);
            }
        }
        return leaf;
    }

    async loadSettings() {
        const loaded = (typeof this.loadData === "function") ? await this.loadData() : null;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded || {});
    }

    async saveSettings() {
        if (typeof this.saveData === "function") {
            await this.saveData(this.settings);
        }
    }
}

module.exports = AcademicWorkPlugin;
module.exports.AcademicWorkPlugin = AcademicWorkPlugin;
module.exports.AcademicQuestionCalloutsView = AcademicQuestionCalloutsView;
module.exports.AcademicBatchCreateModal = AcademicBatchCreateModal;
module.exports.AcademicWorkSettingTab = AcademicWorkSettingTab;
module.exports.FolderInputSuggest = FolderInputSuggest;
module.exports.createNativeTpAdapter = createNativeTpAdapter;
module.exports.VIEW_TYPE_QUESTIONS = VIEW_TYPE_QUESTIONS;
module.exports.cores = {
    findQuestionCallouts: findQuestionCalloutsMod,
    insertPdfFootnote: insertPdfFootnoteMod,
    createAtomicNotes: createAtomicNotesMod,
    createOverArchingNoteWithAtomicNotes: createOverArchingMod,
    createNumberedNotesWithTemplate: createNumberedNotesMod
};
