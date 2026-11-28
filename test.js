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

// Verify manifest.json, package.json, package-lock.json & versions.json
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "manifest.json"), "utf8"));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(__dirname, "package-lock.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(__dirname, "versions.json"), "utf8"));
assert.strictEqual(manifest.id, "academic-work");
assert.strictEqual(manifest.name, "Academic Work");
assert.strictEqual(manifest.version, "1.2.0");
assert.strictEqual(pkg.version, manifest.version);
assert.strictEqual(lock.version, manifest.version);
assert.strictEqual(manifest.isDesktopOnly, false);
assert.strictEqual(versions[manifest.version], manifest.minAppVersion);

// Verify zero personal paths & zero getAllLoadedFiles in bundled main.js
const mainJsContent = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
for (const forbidden of [
    "Ben Kostka",
    "1 - Rough Notes",
    "5 - Templates and Scripts",
    "6 - Wiki",
    "getAllLoadedFiles"
]) {
    assert(!mainJsContent.includes(forbidden), `Forbidden token found in main.js: ${forbidden}`);
}

// Load bundled main.js
const AcademicWorkPlugin = require("./main.js");
assert.strictEqual(typeof AcademicWorkPlugin, "function");

(async () => {
    const mockApp = {
        vault: {
            getMarkdownFiles: () => [],
            getAllFolders: () => [],
            getRoot: () => ({ path: "/", children: [] }),
            getAbstractFileByPath: () => null
        },
        metadataCache: { getFileCache: () => ({}) },
        workspace: { detachLeavesOfType() {} }
    };

    const plugin = new AcademicWorkPlugin(mockApp, manifest);
    await plugin.onload();

    // Verify all 11 commands are registered
    const cmdIds = plugin._commands.map(c => c.id);
    assert.deepStrictEqual(cmdIds, [
        "find-question-callouts",
        "open-question-callouts-sidebar",
        "insert-pdf-footnote",
        "create-atomic-notes",
        "create-overarching-atomic-notes",
        "bulk-create-notes-with-template",
        "create-numbered-notes-with-template",
        "bulk-create-blank-notes",
        "move-notes-containing-metadata",
        "create-pdf-from-topics",
        "replace-up-link"
    ]);

    // Verify sidebar ItemView & Settings tab registered
    assert(plugin._views.has("academic-work-questions-view"), "Sidebar view must be registered");
    assert.strictEqual(plugin._settingTabs.length, 1, "SettingTab must be registered");

    const { cores } = AcademicWorkPlugin;

    // 1. Universal Callout extraction & filtering (all callout types)
    const sampleNoteWithCallouts = [
        "> [!question]- Test?",
        "> Contents",
        "",
        "> [!question]- Echte Frage?",
        "> Echte Antwort",
        "",
        "> [!warning]+ Randbedingung beachten",
        "> Nur für stationäre Felder gültig.",
        "",
        "> [!note] Merksatz",
        "> Divergenzfreiheit.",
        "",
        "> [!todo]- Später ergänzen"
    ].join("\n");

    const allCallouts = cores.findQuestionCallouts.extractCallouts(sampleNoteWithCallouts);
    assert.strictEqual(allCallouts.length, 5);
    assert.deepStrictEqual(
        allCallouts.map(c => ({ type: c.calloutType, hasAnswer: c.hasAnswer })),
        [
            { type: "question", hasAnswer: false },
            { type: "question", hasAnswer: true },
            { type: "warning", hasAnswer: true },
            { type: "note", hasAnswer: true },
            { type: "todo", hasAnswer: false }
        ]
    );
    assert(allCallouts[2].rawCallout.startsWith("> [!warning]- Randbedingung beachten"));

    // Filter positive OR (question + warning)
    const qAndWarn = cores.findQuestionCallouts.extractCallouts(sampleNoteWithCallouts, {
        typeFilters: ["question", "warning"]
    });
    assert.strictEqual(qAndWarn.length, 3);

    // Filter negative exclusion (-todo)
    const withoutTodo = cores.findQuestionCallouts.extractCallouts(sampleNoteWithCallouts, {
        typeFilters: [{ value: "todo", negated: true }]
    });
    assert.strictEqual(withoutTodo.length, 4);

    // GroupBy "type" formatting
    const groupedByTypeMd = cores.findQuestionCallouts.formatQuestionsMarkdown(
        qAndWarn.map(c => ({ ...c, noteBasename: "202601011200 - Feldtheorie", noteTitle: "Feldtheorie" })),
        { groupBy: "type" }
    );
    assert(groupedByTypeMd.includes("## [!question]"));
    assert(groupedByTypeMd.includes("## [!warning]"));

    // 2. Footnotes extraction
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
    assert.strictEqual(allSources.length, 6);

    // 3. FolderInputSuggest via getAllFolders (no getAllLoadedFiles)
    const folderMockApp = {
        vault: {
            getAllFolders: () => [
                { path: "Templates" },
                { path: "Templates/Courses" },
                { path: "Notes" }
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

    // 4. Quick Blank Note Creation (bulk-create-blank-notes)
    const createdFilesMap = new Map();
    const createdFoldersSet = new Set();
    const blankVaultApp = {
        vault: {
            getAbstractFileByPath: (p) => createdFilesMap.get(p) || (createdFoldersSet.has(p) ? { path: p, children: [] } : null),
            createFolder: async (p) => { createdFoldersSet.add(p); },
            create: async (p, content) => {
                const f = { path: p, content };
                createdFilesMap.set(p, f);
                return f;
            }
        }
    };
    const blankRes = await AcademicWorkPlugin.createBlankNotesBatch(
        blankVaultApp,
        { date: { now: () => "202611282100" } },
        { namesInput: "Alpha, Beta\nGamma", targetFolder: "Inbox/Sub", useTimestamp: true }
    );
    assert.strictEqual(blankRes.createdCount, 3);
    assert(createdFoldersSet.has("Inbox"));
    assert(createdFoldersSet.has("Inbox/Sub"));
    assert(createdFilesMap.has("Inbox/Sub/202611282100 - Alpha.md"));
    assert(createdFilesMap.has("Inbox/Sub/202611282100 - Beta.md"));
    assert(createdFilesMap.has("Inbox/Sub/202611282100 - Gamma.md"));

    // 5. moveNotesContainingMetadata helpers
    assert.strictEqual(cores.moveNotesContainingMetadata.tagMatches("uni/physik", "uni"), true);
    assert.strictEqual(cores.moveNotesContainingMetadata.tagMatches("unicorn", "uni"), false);
    assert.strictEqual(
        cores.moveNotesContainingMetadata.containsNoteInMetadata(
            { path: "Child.md", basename: "Child" },
            { path: "Parent.md", basename: "Parent", name: "Parent.md" },
            "---\nup:\n  - \"[[Parent]]\"\n---\nBody",
            null
        ),
        true
    );

    // 6. replaceUpLink helper
    const upUpdate = cores.replaceUpLink.computeUpdatedUpList(
        ["[[202601011200 - Old Topic|Old Topic]]", "[[Other Topic]]"],
        { basename: "202601011200 - Old Topic", path: "202601011200 - Old Topic.md" },
        { basename: "202602021200 - New Topic", path: "202602021200 - New Topic.md" }
    );
    assert.strictEqual(upUpdate.changed, true);
    assert.deepStrictEqual(upUpdate.updatedUp, [
        "[[202602021200 - New Topic|New Topic]]",
        "[[Other Topic]]"
    ]);

    // 7. createPdfFromTopics compilation & footnote renumbering
    const sampleTree = [
        {
            title: "Elektrostatik",
            level: 1,
            numbering: "1.",
            anchorId: "sec-1-elektrostatik",
            requiredNotes: ["Vektoranalysis"],
            content: "---\ntitle: Elektrostatik\n---\nCoulomb-Gesetz[^1].\n\n[^1]: [[BuchA.pdf#page=10]]",
            children: [
                {
                    title: "Gaußscher Satz",
                    level: 2,
                    numbering: "1.1",
                    anchorId: "sec-1-1-gaussscher-satz",
                    requiredNotes: [],
                    content: "Flussintegral[^1].\n\n[^1]: [[BuchB.pdf#page=22]]",
                    children: []
                }
            ]
        }
    ];
    const compiledPdfMd = cores.createPdfFromTopics.compileDocument({
        summary: "Kurze Übersicht.",
        tree: sampleTree
    });
    assert(compiledPdfMd.includes("## Zusammenfassung"));
    assert(compiledPdfMd.includes("- [1. Elektrostatik](#sec-1-elektrostatik) ([[Vektoranalysis]])"));
    assert(compiledPdfMd.includes("  - [1.1 Gaußscher Satz](#sec-1-1-gaussscher-satz)"));
    assert(compiledPdfMd.includes("[^1]: [[BuchA.pdf#page=10]]"));
    assert(compiledPdfMd.includes("[^2]: [[BuchB.pdf#page=22]]"));

    // 8. Numbered titles
    const titles = cores.createNumberedNotesWithTemplate.generateNumberedTitles("Aufgabe {0n}", 1, 3);
    assert.deepStrictEqual(titles, ["Aufgabe 01", "Aufgabe 02", "Aufgabe 03"]);

    plugin.onunload();
    console.log("ACADEMIC_WORK_PLUGIN_TESTS_PASSED", {
        id: manifest.id,
        version: manifest.version,
        commandsCount: cmdIds.length,
        viewRegistered: AcademicWorkPlugin.VIEW_TYPE_QUESTIONS
    });
})().catch(err => {
    console.error(err);
    process.exit(1);
});
