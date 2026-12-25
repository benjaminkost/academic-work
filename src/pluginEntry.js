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

const templateEngineMod = require("./cores/templateEngine.js");
const findQuestionCalloutsMod = require("./cores/findQuestionCallouts.js");
const insertPdfFootnoteMod = require("./cores/insertPdfFootnote.js");
const createAtomicNotesMod = require("./cores/createAtomicNotes.js");
const createOverArchingMod = require("./cores/createOverArchingNoteWithAtomicNotes.js");
const createNumberedNotesMod = require("./cores/createNumberedNotesWithTemplate.js");
const moveNotesContainingMetadataMod = require("./cores/moveNotesContainingMetadata.js");
const createPdfFromTopicsMod = require("./cores/createPdfFromTopics.js");
const replaceUpLinkMod = require("./cores/replaceUpLink.js");
const findDifficultExercisesMod = require("./cores/findDifficultExercises.js");

const VIEW_TYPE_QUESTIONS = "academic-work-questions-view";

const DEFAULT_SETTINGS = {
    templateFolder: "",
    defaultTargetFolder: "",
    upPropertyName: "up",
    upFields: ["up", "parent", "parents"],
    downFields: ["down", "child", "childs"],
    siblingFields: ["sibling", "siblings"],
    requiresFields: ["requires"],
    labelField: "aliases",
    sourcesHeadings: "Quellen, Sources",
    stopHeadings: "Übungsaufgaben, Quellen, Referenz, Unterthemen",
    topicBookExcludedHeadings: "",
    exerciseNoteTag: "aufgaben",
    difficultTaskTag: "schwer",
    defaultUseTimestamp: true,
    defaultConvertPdfLinksToFootnotes: true,
    showRibbonIcon: true
};

function parseCsvFields(value) {
    if (Array.isArray(value)) {
        return value.map(s => String(s || "").trim()).filter(Boolean);
    }
    return String(value || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
}

function getFrontmatterOptionsFromSettings(settings = DEFAULT_SETTINGS) {
    const upFields = parseCsvFields(settings?.upFields);
    const downFields = parseCsvFields(settings?.downFields);
    const siblingFields = parseCsvFields(settings?.siblingFields);
    const requiresFields = parseCsvFields(settings?.requiresFields);
    const resolvedUp = upFields.length > 0 ? upFields : [...DEFAULT_SETTINGS.upFields];
    const resolvedDown = downFields.length > 0 ? downFields : [...DEFAULT_SETTINGS.downFields];
    const resolvedSiblings = siblingFields.length > 0 ? siblingFields : [...DEFAULT_SETTINGS.siblingFields];
    const resolvedRequires = requiresFields.length > 0 ? requiresFields : [...DEFAULT_SETTINGS.requiresFields];
    const labelField = typeof settings?.labelField === "string"
        ? settings.labelField.trim()
        : DEFAULT_SETTINGS.labelField;
    return {
        upFields: resolvedUp,
        downFields: resolvedDown,
        siblingFields: resolvedSiblings,
        requiresFields: resolvedRequires,
        labelField,
        upPropertyName: resolvedUp[0] || "up"
    };
}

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

function getVaultFoldersList(app) {
    const folderSet = new Set();
    if (app?.vault && typeof app.vault.getAllFolders === "function") {
        for (const f of app.vault.getAllFolders(false)) {
            if (f && f.path && f.path !== "/") folderSet.add(f.path);
        }
        return Array.from(folderSet).sort((a, b) => a.localeCompare(b, "de"));
    }
    const root = app?.vault && typeof app.vault.getRoot === "function" ? app.vault.getRoot() : null;
    if (root && Array.isArray(root.children)) {
        const stack = [...root.children];
        while (stack.length > 0) {
            const item = stack.pop();
            if (item && Array.isArray(item.children)) {
                if (item.path && item.path !== "/") folderSet.add(item.path);
                for (const ch of item.children) stack.push(ch);
            }
        }
    }
    return Array.from(folderSet).sort((a, b) => a.localeCompare(b, "de"));
}

function getMarkdownFilesUnderFolder(app, folderPath) {
    const clean = String(folderPath || "").trim().replace(/^\/+|\/+$/g, "");
    if (!clean) return [];
    const folderObj = app?.vault?.getAbstractFileByPath ? app.vault.getAbstractFileByPath(clean) : null;
    if (folderObj && Array.isArray(folderObj.children)) {
        const out = [];
        const stack = [...folderObj.children];
        while (stack.length > 0) {
            const item = stack.pop();
            if (!item) continue;
            if (Array.isArray(item.children)) {
                for (const ch of item.children) stack.push(ch);
            } else if (item.extension === "md" || (item.path && item.path.endsWith(".md"))) {
                out.push(item);
            }
        }
        return out;
    }
    if (app?.vault && typeof app.vault.getMarkdownFiles === "function") {
        return app.vault.getMarkdownFiles().filter(f => f.path.startsWith(clean + "/"));
    }
    return [];
}

async function ensureFolderHierarchy(app, folderPath) {
    const clean = String(folderPath || "").trim().replace(/^\/+|\/+$/g, "");
    if (!clean || !app?.vault?.createFolder) return;
    const parts = clean.split("/");
    let cur = "";
    for (const part of parts) {
        cur = cur ? `${cur}/${part}` : part;
        if (!app.vault.getAbstractFileByPath(cur)) {
            await app.vault.createFolder(cur);
        }
    }
}

/**
 * Programmatic helper to batch-create blank notes without requiring a template
 * (replaces the standalone `bulk-note-creation` workflow).
 */
async function createBlankNotesBatch(app, tp, { namesInput, targetFolder = "", useTimestamp = true } = {}) {
    const names = (Array.isArray(namesInput) ? namesInput : String(namesInput || "").split(/,|\r?\n/))
        .map(n => String(n || "").replace(/[\\/:|#^\[\]*?"<>]/g, "").trim())
        .filter(Boolean);

    if (names.length === 0) {
        return { createdCount: 0, createdPaths: [] };
    }

    const cleanFolder = String(targetFolder || "").trim().replace(/^\/+|\/+$/g, "");
    if (cleanFolder) {
        await ensureFolderHierarchy(app, cleanFolder);
    }

    const tsPrefix = tp?.date?.now ? tp.date.now("YYYYMMDDHHmm") : "";
    const createdPaths = [];

    for (const cleanTitle of names) {
        const fileName = (useTimestamp && tsPrefix) ? `${tsPrefix} - ${cleanTitle}` : cleanTitle;
        const filePath = cleanFolder ? `${cleanFolder}/${fileName}.md` : `${fileName}.md`;
        if (!app.vault.getAbstractFileByPath(filePath)) {
            await app.vault.create(filePath, "");
            createdPaths.push(filePath);
        }
    }

    return {
        createdCount: createdPaths.length,
        createdPaths
    };
}

// ============================================================================
// 1. NATIVE OBSIDIAN PROMPT & FUZZY SUGGESTER MODALS (REPLACES tp.system)
// ============================================================================

class NativeFuzzySuggestModal extends FuzzySuggestModal {
    constructor(app, displayItems, values, placeholder, options = {}) {
        super(app);
        this.items = (displayItems || []).map((label, idx) => ({
            label: String(label),
            value: Array.isArray(values) ? values[idx] : label
        }));
        this.allowCustomInput = Boolean(options && options.allowCustomInput);
        this.customInputLabel = (options && typeof options.customInputLabel === "function")
            ? options.customInputLabel
            : null;
        this.resolved = false;
        this.choseItem = false;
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

    getSuggestions(query) {
        const base = typeof super.getSuggestions === "function" ? super.getSuggestions(query) : [];
        const trimmed = String(query || "").trim();
        if (!this.allowCustomInput || !trimmed) {
            return base;
        }
        const label = this.customInputLabel
            ? this.customInputLabel(trimmed)
            : `➕ „${trimmed}“ hinzufügen`;
        const customSuggestion = {
            item: {
                label,
                value: { __customInput: trimmed }
            },
            match: { score: 0, matches: [] }
        };
        if (base.length === 0 || /^(?:https?:\/\/|\[|\[\[)/i.test(trimmed)) {
            return [customSuggestion, ...base];
        }
        return [...base, customSuggestion];
    }

    selectSuggestion(value, evt) {
        this.choseItem = true;
        if (typeof super.selectSuggestion === "function") {
            super.selectSuggestion(value, evt);
        } else if (value && typeof value === "object" && "item" in value) {
            this.close();
            this.onChooseItem(value.item, evt);
        } else {
            this.close();
            this.onChooseItem(value, evt);
        }
    }

    onChooseItem(item) {
        this.choseItem = true;
        this.selectedItem = item;
        if (this.resolved) return;
        this.resolved = true;
        const chosenValue = item ? item.value : null;
        setTimeout(() => {
            if (this._resolve) {
                this._resolve(chosenValue);
            }
        }, 10);
    }

    onClose() {
        if (typeof super.onClose === "function") {
            super.onClose();
        }
        setTimeout(() => {
            if (!this.choseItem && !this.resolved && this._resolve) {
                this.resolved = true;
                this._resolve(null);
            }
        }, 50);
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
        this.submitted = false;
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
            this.submitted = true;
            this.resolved = true;
            const val = inputEl.value;
            this.close();
            setTimeout(() => {
                if (this._resolve) this._resolve(val);
            }, 10);
        };

        cancelBtn.addEventListener("click", () => {
            if (this.resolved) return;
            this.resolved = true;
            this.close();
            setTimeout(() => {
                if (this._resolve) this._resolve(null);
            }, 10);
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
        setTimeout(() => {
            if (!this.submitted && !this.resolved && this._resolve) {
                this.resolved = true;
                this._resolve(null);
            }
        }, 30);
    }

    openAndAwait() {
        return new Promise((resolve) => {
            this._resolve = resolve;
            this.open();
        });
    }
}

function isMarkdownFile(file) {
    if (!file) return false;
    if (typeof file.extension === "string") {
        return file.extension.toLowerCase() === "md";
    }
    if (typeof file.path === "string") {
        return /\.md$/i.test(file.path);
    }
    return true;
}

function getActiveMarkdownFile(app, plugin = null) {
    const active = app?.workspace?.getActiveFile ? app.workspace.getActiveFile() : null;
    if (active && isMarkdownFile(active)) {
        return active;
    }

    const mdLeaves = typeof app?.workspace?.getLeavesOfType === "function"
        ? app.workspace.getLeavesOfType("markdown")
        : [];

    if (plugin && plugin.lastActiveMarkdownPath) {
        for (const leaf of mdLeaves) {
            const lf = leaf?.view?.file;
            if (lf && lf.path === plugin.lastActiveMarkdownPath && isMarkdownFile(lf)) {
                return lf;
            }
        }
        const cached = app?.vault?.getAbstractFileByPath
            ? app.vault.getAbstractFileByPath(plugin.lastActiveMarkdownPath)
            : null;
        if (cached && isMarkdownFile(cached)) {
            return cached;
        }
    }

    for (const leaf of mdLeaves) {
        const lf = leaf?.view?.file;
        if (lf && isMarkdownFile(lf)) {
            return lf;
        }
    }

    return null;
}

/**
 * Builds a native `tp`-compatible adapter object powered purely by Obsidian's native API
 * (and automatically delegating `tp.file.create_new` to Templater if installed, with full standalone fallback).
 */
function createNativeTpAdapter(app, plugin) {
    const formatNow = (fmt = "YYYY-MM-DD") => templateEngineMod.formatDateWithPattern(fmt, new Date());

    const tp = {
        app,
        obsidian,
        config: {
            get target_file() {
                return getActiveMarkdownFile(app, plugin);
            }
        },
        date: {
            now: (fmt = "YYYY-MM-DD") => formatNow(fmt)
        },
        file: {
            create_new: async (tplFile, filename, openNew = false, folderObj = null) => {
                const rawTpl = tplFile ? await app.vault.read(tplFile) : "";
                const folderPath = typeof folderObj === "string"
                    ? folderObj
                    : (folderObj?.path && folderObj.path !== "/" ? folderObj.path : "");
                const rawTitle = filename.includes(" - ") ? filename.split(" - ").slice(1).join(" - ") : filename;

                const rendered = await templateEngineMod.renderTemplateContent(app, tplFile || null, rawTpl, {
                    fileName: filename,
                    rawTitle,
                    folderPath,
                    now: new Date()
                });
                const targetPath = folderPath ? `${folderPath}/${filename}.md` : `${filename}.md`;
                if (folderPath) {
                    await ensureFolderHierarchy(app, folderPath);
                }
                const created = await app.vault.create(targetPath, rendered.content);
                if (openNew && app.workspace?.getLeaf) {
                    const leaf = app.workspace.getLeaf(false);
                    if (leaf?.openFile) await leaf.openFile(created);
                }
                return created;
            }
        },
        system: {
            suggester: async (displayItems, values, _throwOnCancel = false, placeholder = "", options = {}) => {
                const modal = new NativeFuzzySuggestModal(app, displayItems, values, placeholder, options);
                return await modal.openAndAwait();
            },
            prompt: async (label, defaultValue = "", _throwOnCancel = false, multiline = false) => {
                const modal = new NativeTextPromptModal(app, label, defaultValue, multiline);
                return await modal.openAndAwait();
            }
        },
        user: {
            createAtomicNotes: (tpCtx, opts) => createAtomicNotesMod(tpCtx || tp, {
                templateFolder: resolveEffectiveTemplateFolder(app, (plugin?.settings || DEFAULT_SETTINGS).templateFolder),
                targetFolder: (plugin?.settings || DEFAULT_SETTINGS).defaultTargetFolder,
                ...getFrontmatterOptionsFromSettings(plugin?.settings || DEFAULT_SETTINGS),
                ...opts
            }),
            createOverArchingNoteWithAtomicNotes: (tpCtx, opts) => createOverArchingMod(tpCtx || tp, {
                templateFolder: resolveEffectiveTemplateFolder(app, (plugin?.settings || DEFAULT_SETTINGS).templateFolder),
                targetFolder: (plugin?.settings || DEFAULT_SETTINGS).defaultTargetFolder,
                ...getFrontmatterOptionsFromSettings(plugin?.settings || DEFAULT_SETTINGS),
                ...opts
            }),
            createNumberedNotesWithTemplate: (tpCtx, opts) => createNumberedNotesMod(tpCtx || tp, {
                templateFolder: resolveEffectiveTemplateFolder(app, (plugin?.settings || DEFAULT_SETTINGS).templateFolder),
                targetFolder: (plugin?.settings || DEFAULT_SETTINGS).defaultTargetFolder,
                ...getFrontmatterOptionsFromSettings(plugin?.settings || DEFAULT_SETTINGS),
                ...opts
            }),
            insertPdfFootnote: (tpCtx, opts) => insertPdfFootnoteMod(tpCtx || tp, opts),
            findQuestionCallouts: (tpCtx, opts) => findQuestionCalloutsMod(tpCtx || tp, {
                ...getFrontmatterOptionsFromSettings(plugin?.settings || DEFAULT_SETTINGS),
                ...opts
            }),
            moveNotesContainingMetadata: (tpCtx, opts) => moveNotesContainingMetadataMod(tpCtx || tp, opts),
            copyNotesContainingMetadata: (tpCtx, opts) => moveNotesContainingMetadataMod.copyNotesContainingMetadata(tpCtx || tp, opts),
            createPdfFromTopics: (tpCtx, opts) => createPdfFromTopicsMod(tpCtx || tp, {
                sourcesHeadings: (plugin?.settings || DEFAULT_SETTINGS).sourcesHeadings,
                excludedHeadings: (plugin?.settings || DEFAULT_SETTINGS).topicBookExcludedHeadings,
                ...getFrontmatterOptionsFromSettings(plugin?.settings || DEFAULT_SETTINGS),
                ...opts
            }),
            replaceUpLink: (tpCtx, opts) => replaceUpLinkMod(tpCtx || tp, {
                ...getFrontmatterOptionsFromSettings(plugin?.settings || DEFAULT_SETTINGS),
                ...opts
            }),
            findDifficultExercises: (tpCtx, opts) => findDifficultExercisesMod(tpCtx || tp, {
                exerciseNoteTag: (plugin?.settings || DEFAULT_SETTINGS).exerciseNoteTag,
                difficultTaskTag: (plugin?.settings || DEFAULT_SETTINGS).difficultTaskTag,
                templateFolder: resolveEffectiveTemplateFolder(app, (plugin?.settings || DEFAULT_SETTINGS).templateFolder),
                targetFolder: (plugin?.settings || DEFAULT_SETTINGS).defaultTargetFolder,
                useTimestamp: (plugin?.settings || DEFAULT_SETTINGS).defaultUseTimestamp,
                ...opts
            })
        }
    };

    return tp;
}

// ============================================================================
// 2. REGISTERED RIGHT-SIDEBAR ITEMVIEW FOR CALLOUTS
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
        return "Callouts";
    }

    getIcon() {
        return "help-circle";
    }

    async onOpen() {
        if (!this.currentPayload) {
            const tp = createNativeTpAdapter(this.app, this.plugin);
            const fmOpts = this.plugin.getFrontmatterOptions();
            const vaultIndex = findQuestionCalloutsMod.buildQuestionVaultIndex(this.app, {
                templateFolder: this.plugin.getEffectiveTemplateFolder(),
                ...fmOpts
            });
            const col = await findQuestionCalloutsMod.collectFilteredQuestions(this.app, vaultIndex, {
                status: "all"
            });
            this.currentPayload = {
                questions: col.questions,
                filterSummary: "Alle Callouts",
                onEditFilters: () => {
                    findQuestionCalloutsMod.openQuestionFilterModal(this.app, tp, vaultIndex, {});
                },
                onSaveNote: async (visibleQuestions) => {
                    if (!visibleQuestions || visibleQuestions.length === 0) return;
                    await findQuestionCalloutsMod.generateQuestionsNote(this.app, tp, visibleQuestions, {
                        targetFolder: this.plugin.settings.defaultTargetFolder,
                        noteTitle: "Callout-Sammlung",
                        useTimestamp: this.plugin.settings.defaultUseTimestamp,
                        groupBy: "note",
                        filterSummary: "Alle Callouts"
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
// 3. FOLDER INPUT SUGGESTER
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
        const folders = getVaultFoldersList(this.app);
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

class TemplateInputSuggest extends BaseInputSuggest {
    constructor(app, inputEl, templateItems, onSelectTemplate) {
        super(app, inputEl);
        this.app = app;
        this.inputEl = inputEl;
        this.templateItems = Array.isArray(templateItems) ? templateItems : [];
        this.onSelectTemplate = onSelectTemplate;
    }

    getSuggestions(query) {
        const q = String(query || "").trim().toLowerCase();
        return this.templateItems
            .filter(item => !q || item.label.toLowerCase().includes(q) || String(item.path || "").toLowerCase().includes(q))
            .slice(0, 60);
    }

    renderSuggestion(item, el) {
        if (el && typeof el.setText === "function") {
            el.setText(item.label);
        } else if (el) {
            el.textContent = item.label;
        }
    }

    selectSuggestion(item) {
        if (this.inputEl) {
            this.inputEl.value = item.path && item.path !== "__NONE__" ? item.label : "";
            if (typeof this.inputEl.trigger === "function") {
                this.inputEl.trigger("input");
            }
        }
        if (typeof this.onSelectTemplate === "function") {
            this.onSelectTemplate(item.path);
        }
        if (typeof this.close === "function") {
            this.close();
        }
    }
}

function attachTemplateSuggest(app, inputEl, templateItems, onSelectTemplate) {
    if (!inputEl || typeof AbstractInputSuggest !== "function") return null;
    try {
        return new TemplateInputSuggest(app, inputEl, templateItems, onSelectTemplate);
    } catch (_) {
        return null;
    }
}

// ============================================================================
// 4. QUICK BLANK NOTE CREATION MODAL (REPLACES bulk-note-creation)
// ============================================================================

class AcademicQuickBlankNotesModal extends Modal {
    constructor(app, plugin) {
        super(app);
        this.plugin = plugin;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        const tp = createNativeTpAdapter(this.app, this.plugin);
        let targetFolder = this.plugin.settings.defaultTargetFolder || "";
        let useTimestamp = this.plugin.settings.defaultUseTimestamp;
        let rawNames = "";

        const titleEl = contentEl.createEl("div", {
            text: "Schnelle Notizerstellung ohne Template"
        });
        titleEl.style.cssText = "font-size: 1.05em; font-weight: 600; margin-bottom: 12px; color: var(--text-normal);";

        const metaBox = contentEl.createEl("div", { cls: "academic-work-modal-section" });
        const folderLbl = metaBox.createEl("label", { text: "Zielordner (leer = Vault-Root):" });
        folderLbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 4px;";
        const folderInp = metaBox.createEl("input", { type: "text", cls: "academic-work-input" });
        folderInp.placeholder = "z. B. Notes";
        folderInp.value = targetFolder;
        folderInp.addEventListener("input", () => { targetFolder = folderInp.value.trim(); });
        attachFolderSuggest(this.app, folderInp, (folder) => { targetFolder = folder; });

        const tsLabel = metaBox.createEl("label");
        tsLabel.style.cssText = "display: inline-flex; align-items: center; gap: 6px; margin-top: 8px; font-size: 0.84em; color: var(--text-muted); cursor: pointer;";
        const tsCb = tsLabel.createEl("input", { type: "checkbox" });
        tsCb.checked = useTimestamp;
        tsCb.addEventListener("change", () => { useTimestamp = tsCb.checked; });
        tsLabel.createSpan({ text: "Zeitstempel-Präfix (YYYYMMDDHHmm - ...)" });

        const namesBox = contentEl.createEl("div", { cls: "academic-work-modal-section" });
        const namesLbl = namesBox.createEl("label", {
            text: "Notiznamen (ein Name pro Zeile oder kommagetrennt):"
        });
        namesLbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 6px;";
        const ta = namesBox.createEl("textarea", { cls: "academic-work-textarea" });
        ta.placeholder = "Thema 1\nThema 2\nThema 3";
        ta.addEventListener("input", () => { rawNames = ta.value; });

        const submit = async () => {
            const res = await createBlankNotesBatch(this.app, tp, {
                namesInput: rawNames,
                targetFolder,
                useTimestamp
            });
            if (res.createdCount === 0) {
                new Notice("Bitte mindestens einen neuen Notiznamen eingeben.");
                return;
            }
            this.close();
            const destInfo = targetFolder ? ` im Ordner "${targetFolder}"` : "";
            new Notice(`${res.createdCount} Notiz(en)${destInfo} erstellt.`);
        };

        ta.addEventListener("keydown", (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                submit();
            }
        });

        const footer = contentEl.createEl("div");
        footer.style.cssText = "display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px;";

        const cancelBtn = footer.createEl("button", { text: "Abbrechen", cls: "academic-work-btn" });
        cancelBtn.addEventListener("click", () => this.close());

        const createBtn = footer.createEl("button", { text: "Notizen erstellen", cls: "academic-work-btn-primary" });
        createBtn.addEventListener("click", submit);

        setTimeout(() => {
            if (typeof ta.focus === "function") ta.focus();
        }, 10);
    }

    onClose() {
        this.contentEl.empty();
    }
}

// ============================================================================
// 5. UNIFIED BATCH NOTE CREATION MODAL (NAME LIST + NUMBERED SERIES)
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
        let templates = getMarkdownFilesUnderFolder(this.app, templateFolder);
        if (templates.length === 0 && this.app.vault.getMarkdownFiles) {
            templates = this.app.vault.getMarkdownFiles();
        }
        templates.sort((a, b) => a.path.localeCompare(b.path, "de"));

        const allNotes = [...(this.app.vault.getMarkdownFiles ? this.app.vault.getMarkdownFiles() : [])]
            .sort((a, b) => a.basename.localeCompare(b.basename, "de"));

        let selectedTemplatePath = templates[0]?.path || "__NONE__";
        let targetFolder = this.plugin.settings.defaultTargetFolder || "";
        let upNoteName = "";
        let useTimestamp = this.plugin.settings.defaultUseTimestamp;
        let addCodeTag = false;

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

        // Template Suggestor
        const tplCol = grid.createEl("div");
        const tplLbl = tplCol.createEl("label", { text: "Template:" });
        tplLbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 4px;";
        const tplItems = [
            { label: "-- Ohne Template (leere Notiz) --", path: "__NONE__" },
            ...templates.map(t => ({
                label: templateFolder && t.path.startsWith(templateFolder + "/")
                    ? t.path.slice(templateFolder.length + 1).replace(/\.md$/i, "")
                    : t.path.replace(/\.md$/i, ""),
                path: t.path
            }))
        ];
        const initialTpl = tplItems.find(it => it.path === selectedTemplatePath);
        const tplInp = tplCol.createEl("input", { type: "text", cls: "academic-work-input" });
        tplInp.placeholder = "Template suchen... (leer = leere Notiz)";
        tplInp.value = initialTpl && initialTpl.path !== "__NONE__" ? initialTpl.label : "";
        tplInp.addEventListener("input", () => {
            const q = tplInp.value.trim().toLowerCase();
            if (!q) {
                selectedTemplatePath = "__NONE__";
                return;
            }
            const found = tplItems.find(it => it.label.toLowerCase() === q || it.path.toLowerCase() === q);
            if (found) selectedTemplatePath = found.path;
        });
        attachTemplateSuggest(this.app, tplInp, tplItems, (pathVal) => {
            selectedTemplatePath = pathVal || "__NONE__";
        });

        // Target Folder
        const folderCol = grid.createEl("div");
        const folderLbl = folderCol.createEl("label", { text: "Zielordner (leer = Vault-Root):" });
        folderLbl.style.cssText = "font-size: 0.84em; font-weight: 600; display: block; margin-bottom: 4px;";
        const folderInp = folderCol.createEl("input", { type: "text", cls: "academic-work-input" });
        folderInp.placeholder = "z. B. Notes";
        folderInp.value = targetFolder;
        folderInp.addEventListener("input", () => { targetFolder = folderInp.value.trim(); });
        attachFolderSuggest(this.app, folderInp, (folder) => { targetFolder = folder; });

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
                    addTag: addCodeTag,
                    ...this.plugin.getFrontmatterOptions()
                });
                return;
            }

            const names = rawNamesList
                .replace(/\r?\n/g, ",")
                .split(",")
                .map(n => n.trim())
                .filter(Boolean);

            if (names.length === 0) {
                new Notice("Bitte mindestens einen Notiznamen eingeben.");
                return;
            }

            const isBlank = selectedTemplatePath === "__NONE__";
            let tplContent = "";
            if (!isBlank) {
                const tplFile = this.app.vault.getAbstractFileByPath(selectedTemplatePath);
                if (!tplFile) {
                    new Notice(`Template nicht gefunden: ${selectedTemplatePath}`);
                    return;
                }
                tplContent = await this.app.vault.read(tplFile);
            }

            const now = new Date();
            const tsPrefix = tp.date.now("YYYYMMDDHHmm");
            const cleanFolder = targetFolder.replace(/^\/+|\/+$/g, "");
            if (cleanFolder) {
                await ensureFolderHierarchy(this.app, cleanFolder);
            }

            let createdCount = 0;
            for (const rawName of names) {
                const cleanTitle = rawName.replace(/[\\/:|#^\[\]*?"<>]/g, "").trim();
                if (!cleanTitle) continue;
                const fileName = useTimestamp ? `${tsPrefix} - ${cleanTitle}` : cleanTitle;
                const filePath = cleanFolder ? `${cleanFolder}/${fileName}.md` : `${fileName}.md`;

                let finalContent = "";
                if (!isBlank) {
                    const rendered = await templateEngineMod.renderTemplateContent(this.app, tplFile, tplContent, {
                        fileName,
                        rawTitle: cleanTitle,
                        folderPath: cleanFolder,
                        now
                    });
                    finalContent = rendered.content;
                }

                if (upNoteName) {
                    const fmOpts = this.plugin.getFrontmatterOptions();
                    const primaryUpKey = fmOpts.upFields[0] || "up";
                    const escapedUpKey = primaryUpKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                    const aliasPart = upNoteName.includes(" - ") ? `|${upNoteName.split(" - ").slice(1).join(" - ")}` : "";
                    const upLine = `  - "[[${upNoteName}${aliasPart}]]"`;
                    const regexForUpSection = new RegExp(`^${escapedUpKey}:[ \\t]*(?:\\r?\\n((?:[ \\t]+-.*(?:\\r?\\n|$))*))?`, "m");
                    if (regexForUpSection.test(finalContent)) {
                        finalContent = finalContent.replace(regexForUpSection, (_m, existing) => {
                            const existingLines = (existing || "")
                                .split(/\r?\n/)
                                .filter(line => line.trim().length > 0 && !line.includes("<%"))
                                .map(line => line + "\n")
                                .join("");
                            return `${primaryUpKey}:\n${existingLines}${upLine}\n`;
                        });
                    } else if (/^---\r?\n[\s\S]*?\r?\n---/.test(finalContent)) {
                        finalContent = finalContent.replace(/\r?\n---/, `\n${primaryUpKey}:\n${upLine}\n---`);
                    } else if (isBlank) {
                        finalContent = `---\n${primaryUpKey}:\n${upLine}\n---\n`;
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
            new Notice(`${createdCount} Notizen erstellt.`);
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

// ============================================================================
// 6. PLUGIN SETTINGS TAB
// ============================================================================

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

        new Setting(containerEl)
            .setName("Ausgeschlossene Überschriften im Themenbuch")
            .setDesc("Kommagetrennte Liste von Überschriften, deren Abschnitte (inkl. Unterabschnitte) beim Erstellen einer Themen-Übersichtsnotiz (Buch-Ansicht) ausgelassen werden.")
            .addText(text => text
                .setPlaceholder("z. B. Übungsaufgaben, Referenz, Aufgaben")
                .setValue(this.plugin.settings.topicBookExcludedHeadings || "")
                .onChange(async (value) => {
                    this.plugin.settings.topicBookExcludedHeadings = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("Aufgaben-Notiz-Tag")
            .setDesc("Standard-Tag, mit dem Aufgaben-Notizen für die Auswertung schwerer Teilaufgaben identifiziert werden (Standard: aufgaben).")
            .addText(text => text
                .setPlaceholder("aufgaben")
                .setValue(this.plugin.settings.exerciseNoteTag)
                .onChange(async (value) => {
                    this.plugin.settings.exerciseNoteTag = value.trim().replace(/^#+/, "") || "aufgaben";
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("Markierungs-Tag für schwere Teilaufgaben")
            .setDesc("Standard-Tag innerhalb von Aufgaben-Notizen, nach dem gefiltert wird (Standard: schwer).")
            .addText(text => text
                .setPlaceholder("schwer")
                .setValue(this.plugin.settings.difficultTaskTag)
                .onChange(async (value) => {
                    this.plugin.settings.difficultTaskTag = value.trim().replace(/^#+/, "") || "schwer";
                    await this.plugin.saveSettings();
                }));

        // -------------------- Frontmatter-Felder --------------------
        const fmHeading = new Setting(containerEl).setName("Frontmatter-Felder");
        if (typeof fmHeading.setHeading === "function") fmHeading.setHeading();

        new Setting(containerEl)
            .setName("Eltern-Felder (up)")
            .setDesc("Kommagetrennte YAML-Keys für übergeordnete Notizen (der erste Key wird beim Erstellen neuer Notizen geschrieben).")
            .addText(text => text
                .setPlaceholder("up, parent, parents")
                .setValue((this.plugin.settings.upFields || DEFAULT_SETTINGS.upFields).join(", "))
                .onChange(async (value) => {
                    const parsed = parseCsvFields(value);
                    this.plugin.settings.upFields = parsed.length > 0 ? parsed : [...DEFAULT_SETTINGS.upFields];
                    this.plugin.settings.upPropertyName = this.plugin.settings.upFields[0] || "up";
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("Kind-Felder (down)")
            .setDesc("Kommagetrennte YAML-Keys für untergeordnete Notizen.")
            .addText(text => text
                .setPlaceholder("down, child, childs")
                .setValue((this.plugin.settings.downFields || DEFAULT_SETTINGS.downFields).join(", "))
                .onChange(async (value) => {
                    const parsed = parseCsvFields(value);
                    this.plugin.settings.downFields = parsed.length > 0 ? parsed : [...DEFAULT_SETTINGS.downFields];
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("Geschwister-Felder (siblings)")
            .setDesc("Kommagetrennte YAML-Keys für Geschwister-Notizen.")
            .addText(text => text
                .setPlaceholder("sibling, siblings")
                .setValue((this.plugin.settings.siblingFields || DEFAULT_SETTINGS.siblingFields).join(", "))
                .onChange(async (value) => {
                    const parsed = parseCsvFields(value);
                    this.plugin.settings.siblingFields = parsed.length > 0 ? parsed : [...DEFAULT_SETTINGS.siblingFields];
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("Voraussetzungs-Felder (requires)")
            .setDesc("Kommagetrennte YAML-Keys für vorausgesetzte Notizen (z. B. im Grundlagen-Kapitel des Themenbuchs).")
            .addText(text => text
                .setPlaceholder("requires")
                .setValue((this.plugin.settings.requiresFields || DEFAULT_SETTINGS.requiresFields).join(", "))
                .onChange(async (value) => {
                    const parsed = parseCsvFields(value);
                    this.plugin.settings.requiresFields = parsed.length > 0 ? parsed : [...DEFAULT_SETTINGS.requiresFields];
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("Label- / Alias-Feld")
            .setDesc("Frontmatter-Property für Anzeigenamen / Aliases (Standard: aliases).")
            .addText(text => text
                .setPlaceholder("aliases")
                .setValue(this.plugin.settings.labelField !== undefined ? this.plugin.settings.labelField : DEFAULT_SETTINGS.labelField)
                .onChange(async (value) => {
                    this.plugin.settings.labelField = value.trim();
                    await this.plugin.saveSettings();
                }));
    }
}

// ============================================================================
// 7. MAIN PLUGIN CLASS
// ============================================================================

class AcademicWorkPlugin extends Plugin {
    async onload() {
        await this.loadSettings();
        this.lastActiveMarkdownPath = null;

        const initialActive = this.app?.workspace?.getActiveFile ? this.app.workspace.getActiveFile() : null;
        if (initialActive && isMarkdownFile(initialActive)) {
            this.lastActiveMarkdownPath = initialActive.path;
        }
        if (typeof this.registerEvent === "function" && typeof this.app?.workspace?.on === "function") {
            this.registerEvent(
                this.app.workspace.on("file-open", (file) => {
                    if (file && isMarkdownFile(file)) {
                        this.lastActiveMarkdownPath = file.path;
                    }
                })
            );
            this.registerEvent(
                this.app.workspace.on("active-leaf-change", (leaf) => {
                    const file = leaf?.view?.file;
                    if (file && isMarkdownFile(file)) {
                        this.lastActiveMarkdownPath = file.path;
                    }
                })
            );
        }

        // Register Right-Sidebar Callouts View
        this.registerView(
            VIEW_TYPE_QUESTIONS,
            (leaf) => new AcademicQuestionCalloutsView(leaf, this)
        );

        // Optional Ribbon Icon for Callouts
        if (this.settings.showRibbonIcon && typeof this.addRibbonIcon === "function") {
            this.addRibbonIcon("help-circle", "Academic Work: Callouts suchen & filtern", () => {
                this.openQuestionCalloutsModal();
            });
        }

        // 1. Find & filter callouts (Modal -> Sidebar or Note)
        this.addCommand({
            id: "find-question-callouts",
            name: "Callouts suchen & filtern (Sidebar oder Note generieren)",
            callback: () => {
                this.openQuestionCalloutsModal();
            }
        });

        // 2. Directly open callouts in Right Sidebar
        this.addCommand({
            id: "open-question-callouts-sidebar",
            name: "Callouts direkt in der rechten Sidebar öffnen",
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
                    stopHeadings,
                    ...this.getFrontmatterOptions()
                });
            }
        });

        // 5. Keep Overarching Note & Split Sub-Notes
        this.addCommand({
            id: "create-overarching-atomic-notes",
            name: "Oberthema-Notiz behalten & Unter-Notizen abspalten",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                const stopHeadings = this.getStopHeadingsList();
                await createOverArchingMod(tp, {
                    templateFolder: this.getEffectiveTemplateFolder(),
                    targetFolder: this.settings.defaultTargetFolder,
                    stopHeadings,
                    ...this.getFrontmatterOptions()
                });
            }
        });

        // 6. Batch-Create Notes from Template (Name List)
        this.addCommand({
            id: "bulk-create-notes-with-template",
            name: "Batch-Erstellung mit Template (Namensliste)",
            callback: () => {
                new AcademicBatchCreateModal(this.app, this, "list").open();
            }
        });

        // 7. Batch-Create Notes from Template (Numbered Series)
        this.addCommand({
            id: "create-numbered-notes-with-template",
            name: "Batch-Erstellung mit Template (Nummerierte Notiz-Serie)",
            callback: () => {
                new AcademicBatchCreateModal(this.app, this, "numbered").open();
            }
        });

        // 8. Quick Blank Note Creation without Template (replaces bulk-note-creation)
        this.addCommand({
            id: "bulk-create-blank-notes",
            name: "Schnelle Notizerstellung ohne Template (Namensliste)",
            callback: () => {
                new AcademicQuickBlankNotesModal(this.app, this).open();
            }
        });

        // 9. Move Referenced or Tagged Notes to Folder (replaces move-all-referenced-notes-to-folder)
        this.addCommand({
            id: "move-notes-containing-metadata",
            name: "Referenzierende oder getaggte Notizen in Ordner verschieben",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                await moveNotesContainingMetadataMod(tp);
            }
        });

        // 9b. Copy Referenced or Tagged Notes to Export Folder (incl. optional recursion & attachments)
        this.addCommand({
            id: "copy-notes-containing-metadata",
            name: "Referenzierende oder getaggte Notizen kopieren (Export-Ordner)",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                await moveNotesContainingMetadataMod.copyNotesContainingMetadata(tp);
            }
        });

        // 10. Create Topic Book / Hierarchical Overview Note (id kept backward-compatible)
        this.addCommand({
            id: "create-pdf-from-topics",
            name: "Themen-Übersichtsnotiz (Buch-Ansicht) erstellen",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                await createPdfFromTopicsMod(tp, {
                    sourcesHeadings: this.settings.sourcesHeadings,
                    excludedHeadings: this.settings.topicBookExcludedHeadings,
                    ...this.getFrontmatterOptions()
                });
            }
        });

        // 11. Replace 'up' Link in Child Notes (replaces replace-up-link)
        this.addCommand({
            id: "replace-up-link",
            name: "'up'-Verlinkung in Kind-Notizen ersetzen",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                await replaceUpLinkMod(tp, {
                    ...this.getFrontmatterOptions()
                });
            }
        });

        // 12. Find Difficult Exercises across #aufgaben notes & generate summary note
        this.addCommand({
            id: "find-difficult-exercises",
            name: "Schwere Teilaufgaben (#aufgaben / #schwer) filtern & als Note generieren",
            callback: async () => {
                const tp = createNativeTpAdapter(this.app, this);
                await findDifficultExercisesMod(tp, {
                    exerciseNoteTag: this.settings.exerciseNoteTag,
                    difficultTaskTag: this.settings.difficultTaskTag,
                    templateFolder: this.getEffectiveTemplateFolder(),
                    targetFolder: this.settings.defaultTargetFolder,
                    useTimestamp: this.settings.defaultUseTimestamp
                });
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

    openPluginSettings() {
        if (this.app?.setting) {
            if (typeof this.app.setting.open === "function") {
                this.app.setting.open();
            }
            if (typeof this.app.setting.openTabById === "function" && this.manifest?.id) {
                this.app.setting.openTabById(this.manifest.id);
            }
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

    getFrontmatterOptions() {
        return getFrontmatterOptionsFromSettings(this.settings);
    }

    async openQuestionCalloutsModal() {
        const tp = createNativeTpAdapter(this.app, this);
        await findQuestionCalloutsMod(tp, {
            templateFolder: this.getEffectiveTemplateFolder(),
            targetFolder: this.settings.defaultTargetFolder,
            useTimestamp: this.settings.defaultUseTimestamp,
            ...this.getFrontmatterOptions()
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
        for (const legacyKey of ["aiProvider", "aiTokens", "aiModels", "aiBaseUrls", "searchIndexFolder"]) {
            delete this.settings[legacyKey];
        }
        const hasCustomUpFields = Array.isArray(loaded?.upFields) && loaded.upFields.length > 0;
        const upFields = parseCsvFields(this.settings.upFields);
        this.settings.upFields = upFields.length > 0 ? upFields : [...DEFAULT_SETTINGS.upFields];
        if (!hasCustomUpFields && typeof loaded?.upPropertyName === "string") {
            const legacyUp = loaded.upPropertyName.trim();
            if (legacyUp && legacyUp !== "up" && !this.settings.upFields.includes(legacyUp)) {
                this.settings.upFields = [legacyUp, ...this.settings.upFields];
            }
        }
        this.settings.upPropertyName = this.settings.upFields[0] || "up";
        const downFields = parseCsvFields(this.settings.downFields);
        this.settings.downFields = downFields.length > 0 ? downFields : [...DEFAULT_SETTINGS.downFields];
        const siblingFields = parseCsvFields(this.settings.siblingFields);
        this.settings.siblingFields = siblingFields.length > 0 ? siblingFields : [...DEFAULT_SETTINGS.siblingFields];
        const requiresFields = parseCsvFields(this.settings.requiresFields);
        this.settings.requiresFields = requiresFields.length > 0 ? requiresFields : [...DEFAULT_SETTINGS.requiresFields];
        this.settings.labelField = typeof this.settings.labelField === "string"
            ? this.settings.labelField.trim()
            : DEFAULT_SETTINGS.labelField;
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
module.exports.AcademicQuickBlankNotesModal = AcademicQuickBlankNotesModal;
module.exports.AcademicWorkSettingTab = AcademicWorkSettingTab;
module.exports.FolderInputSuggest = FolderInputSuggest;
module.exports.TemplateInputSuggest = TemplateInputSuggest;
module.exports.NativeFuzzySuggestModal = NativeFuzzySuggestModal;
module.exports.NativeTextPromptModal = NativeTextPromptModal;
module.exports.getActiveMarkdownFile = getActiveMarkdownFile;
module.exports.createNativeTpAdapter = createNativeTpAdapter;
module.exports.createBlankNotesBatch = createBlankNotesBatch;
module.exports.VIEW_TYPE_QUESTIONS = VIEW_TYPE_QUESTIONS;
module.exports.cores = {
    templateEngine: templateEngineMod,
    findQuestionCallouts: findQuestionCalloutsMod,
    insertPdfFootnote: insertPdfFootnoteMod,
    createAtomicNotes: createAtomicNotesMod,
    createOverArchingNoteWithAtomicNotes: createOverArchingMod,
    createNumberedNotesWithTemplate: createNumberedNotesMod,
    moveNotesContainingMetadata: moveNotesContainingMetadataMod,
    copyNotesContainingMetadata: moveNotesContainingMetadataMod.copyNotesContainingMetadata,
    createPdfFromTopics: createPdfFromTopicsMod,
    replaceUpLink: replaceUpLinkMod,
    findDifficultExercises: findDifficultExercisesMod
};

