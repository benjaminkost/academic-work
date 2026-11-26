"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

// Mock "obsidian" module before requiring main.js
const mockObsidian = {
    Plugin: class Plugin {
        constructor(app, manifest) {
            this.app = app;
            this.manifest = manifest;
            this._commands = [];
            this._views = new Map();
            this._settingTabs = [];
            this._ribbons = [];
        }
        addCommand(cmd) { this._commands.push(cmd); return cmd; }
        registerView(type, creator) { this._views.set(type, creator); }
        addSettingTab(tab) { this._settingTabs.push(tab); }
        addRibbonIcon(icon, title, cb) { this._ribbons.push({ icon, title, cb }); }
        async loadData() { return {}; }
        async saveData() {}
    },
    PluginSettingTab: class PluginSettingTab {
        constructor(app, plugin) { this.app = app; this.plugin = plugin; }
    },
    Setting: class Setting {
        constructor() {}
        setName() { return this; }
        setDesc() { return this; }
        addText(cb) { cb({ setPlaceholder() { return this; }, setValue() { return this; }, onChange() { return this; } }); return this; }
        addToggle(cb) { cb({ setValue() { return this; }, onChange() { return this; } }); return this; }
    },
    Modal: class Modal {
        constructor(app) { this.app = app; this.contentEl = { empty() {}, createEl() { return { style: {}, createEl: () => ({ style: {}, addEventListener() {} }), addEventListener() {} }; } }; }
        open() { if (this.onOpen) this.onOpen(); }
        close() { if (this.onClose) this.onClose(); }
    },
    FuzzySuggestModal: class FuzzySuggestModal {
        constructor(app) { this.app = app; }
        setPlaceholder() {}
        open() {}
        close() {}
    },
    AbstractInputSuggest: class AbstractInputSuggest {
        constructor(app, inputEl) { this.app = app; this.inputEl = inputEl; }
        close() {}
    },
    ItemView: class ItemView {
        constructor(leaf) { this.leaf = leaf; this.app = leaf?.app; this.containerEl = leaf?.view?.containerEl; }
    },
    Notice: function Notice() {}
};

const origLoad = Module._load;
Module._load = function(request, parent, isMain) {
    if (request === "obsidian") return mockObsidian;
    return origLoad(request, parent, isMain);
};

// Verify manifest.json & versions.json
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "manifest.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(__dirname, "versions.json"), "utf8"));
assert.strictEqual(manifest.id, "academic-work");
assert.strictEqual(manifest.name, "Academic Work");
assert.strictEqual(manifest.isDesktopOnly, false);
assert.strictEqual(versions[manifest.version], manifest.minAppVersion);

// Load bundled main.js
const AcademicWorkPlugin = require("./main.js");
assert.strictEqual(typeof AcademicWorkPlugin, "function");

(async () => {
    const mockApp = {
        vault: {
            getMarkdownFiles: () => [],
            getAllLoadedFiles: () => [],
            getAbstractFileByPath: () => null
        },
        metadataCache: { getFileCache: () => ({}) },
        workspace: { detachLeavesOfType() {} }
    };

    const plugin = new AcademicWorkPlugin(mockApp, manifest);
    await plugin.onload();

    // Verify all 7 commands are registered
    const cmdIds = plugin._commands.map(c => c.id);
    assert.deepStrictEqual(cmdIds, [
        "find-question-callouts",
        "open-question-callouts-sidebar",
        "insert-pdf-footnote",
        "create-atomic-notes",
        "create-overarching-atomic-notes",
        "bulk-create-notes-with-template",
        "create-numbered-notes-with-template"
    ]);

    // Verify sidebar ItemView & Settings tab registered
    assert(plugin._views.has("academic-work-questions-view"), "Sidebar view must be registered");
    assert.strictEqual(plugin._settingTabs.length, 1, "SettingTab must be registered");

    // Verify core functions work through the bundle
    const { cores } = AcademicWorkPlugin;
    const qs = cores.findQuestionCallouts.extractQuestionCallouts("> [!question]- Test?\n> Contents\n\n> [!question]- Echte Frage?\n> Echte Antwort");
    assert.strictEqual(qs.length, 2);
    assert.strictEqual(qs[0].hasAnswer, false);
    assert.strictEqual(qs[1].hasAnswer, true);

    const pdfs = cores.insertPdfFootnote.extractPdfsFromQuellen("# Sources\n- [[A.pdf]]\n\n[^1]: [[B.pdf#page=3]]");
    assert.deepStrictEqual(pdfs, ["A.pdf", "B.pdf"]);

    // Verify ONLY links (Markdown/bare URLs) and wikilinks WITH a file extension are extracted
    const allSourcesNote = `# Thema
Text

# Quellen
- [[Skript.pdf]]
- [[Folien.pptx]]
- [[Vorlesung.mp4|VL Video]]
- [Wikipedia Gauß](https://de.wikipedia.org/wiki/Gauss)
- https://example.org/paper
- [[202604151104 - Raumladungsdichte|Raumladungsdichte]]
- [[Aufgabe 11.1]]
- Nur ein Freitext-Kommentar ohne Link

[^1]: [[Skript.pdf#page=12]]
[^2]: [[WeiteresBuch.epub]]
`;
    const allSources = cores.insertPdfFootnote.extractSourcesFromQuellen(allSourcesNote);
    assert.strictEqual(allSources.length, 6, "Expected 6 sources (only links + file-extension wikilinks)");
    assert.deepStrictEqual(
        allSources.map(s => ({ type: s.type, raw: s.raw })),
        [
            { type: "pdf", raw: "[[Skript.pdf]]" },
            { type: "file", raw: "[[Folien.pptx]]" },
            { type: "file", raw: "[[Vorlesung.mp4|VL Video]]" },
            { type: "link", raw: "[Wikipedia Gauß](https://de.wikipedia.org/wiki/Gauss)" },
            { type: "link", raw: "https://example.org/paper" },
            { type: "file", raw: "[[WeiteresBuch.epub]]" }
        ]
    );

    // Verify FolderInputSuggest filters and selects folders
    const folderMockApp = {
        vault: {
            getAllLoadedFiles: () => [
                { path: "/", children: [] },
                { path: "Templates", children: [] },
                { path: "Templates/Courses", children: [] },
                { path: "Notes", children: [] },
                { path: "Notes/file.md" }
            ]
        }
    };
    let chosenFolder = null;
    const fakeInput = { value: "", trigger() {} };
    const suggest = new AcademicWorkPlugin.FolderInputSuggest(folderMockApp, fakeInput, (f) => { chosenFolder = f; });
    assert.deepStrictEqual(suggest.getSuggestions("temp"), ["Templates", "Templates/Courses"]);
    suggest.selectSuggestion("Templates/Courses");
    assert.strictEqual(fakeInput.value, "Templates/Courses");
    assert.strictEqual(chosenFolder, "Templates/Courses");

    const titles = cores.createNumberedNotesWithTemplate.generateNumberedTitles("Aufgabe {0n}", 1, 3);
    assert.deepStrictEqual(titles, ["Aufgabe 01", "Aufgabe 02", "Aufgabe 03"]);

    plugin.onunload();
    console.log("ACADEMIC_WORK_PLUGIN_TESTS_PASSED", {
        id: manifest.id,
        name: manifest.name,
        commandsCount: cmdIds.length,
        viewRegistered: AcademicWorkPlugin.VIEW_TYPE_QUESTIONS
    });
})().catch(err => {
    console.error(err);
    process.exit(1);
});
