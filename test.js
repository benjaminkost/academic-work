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
        constructor() { this._controls = {}; }
        setName(n) { this.name = n; return this; }
        setDesc(d) { this.desc = d; return this; }
        setHeading() { return this; }
        addText(cb) {
            const inputEl = { type: "text", value: "", trigger() {}, addEventListener() {} };
            const ctrl = {
                inputEl,
                setPlaceholder(p) { inputEl.placeholder = p; return this; },
                setValue(v) { inputEl.value = v; return this; },
                onChange(fn) { this._onChange = fn; return this; }
            };
            this._controls.text = ctrl;
            cb(ctrl);
            return this;
        }
        addToggle(cb) {
            const ctrl = { setValue() { return this; }, onChange(fn) { this._onChange = fn; return this; } };
            this._controls.toggle = ctrl;
            cb(ctrl);
            return this;
        }
        addDropdown(cb) {
            const opts = {};
            const ctrl = {
                options: opts,
                addOption(k, v) { opts[k] = v; return this; },
                setValue(v) { this.value = v; return this; },
                onChange(fn) { this._onChange = fn; return this; }
            };
            this._controls.dropdown = ctrl;
            cb(ctrl);
            return this;
        }
        addButton(cb) {
            const ctrl = {
                setButtonText(t) { this.text = t; return this; },
                onClick(fn) { this._onClick = fn; return this; }
            };
            this._controls.button = ctrl;
            cb(ctrl);
            return this;
        }
    },
    Modal: class Modal {
        constructor(app) { this.app = app; this.contentEl = { empty() {}, createEl() { return { style: {}, createEl: () => ({ style: {}, addEventListener() {} }), addEventListener() {} }; } }; }
        open() { if (this.onOpen) this.onOpen(); }
        close() { if (this.onClose) this.onClose(); }
    },
    FuzzySuggestModal: class FuzzySuggestModal {
        constructor(app) { this.app = app; }
        setPlaceholder() {}
        open() { if (this.onOpen) this.onOpen(); }
        close() { if (this.onClose) this.onClose(); }
        onClose() {}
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
assert.strictEqual(manifest.version, "2.2.0");
assert.strictEqual(pkg.version, manifest.version);
assert.strictEqual(lock.version, manifest.version);
assert.strictEqual(manifest.isDesktopOnly, false);
assert.strictEqual(versions[manifest.version], manifest.minAppVersion);

// Verify zero hardcoded local machine paths & zero getAllLoadedFiles in bundled main.js
const mainJsContent = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
for (const forbidden of [
    "/Users/",
    "C:\\Users\\",
    "iCloud~md~obsidian",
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

    // Verify all 13 commands are registered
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
        "copy-notes-containing-metadata",
        "create-pdf-from-topics",
        "replace-up-link",
        "find-difficult-exercises"
    ]);

    // Verify all command names are localized to English
    for (const cmd of plugin._commands) {
        assert(
            !/[äöüßÄÖÜ]|\b(erstellen|öffnen|einfügen|verschieben|ersetzen|filtern|kopieren|Notizen|Aufgaben|Übersicht)\b/i.test(cmd.name),
            `Command name still contains German text: ${cmd.name}`
        );
    }

    // Verify vault search was cleanly split out
    assert.strictEqual(AcademicWorkPlugin.cores.searchVault, undefined, "cores.searchVault must be removed");
    assert.strictEqual(plugin.settings.searchIndexFolder, undefined, "searchIndexFolder setting must be removed");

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

    // 3b. TemplateInputSuggest filters and selects templates
    let chosenTpl = null;
    const fakeTplInput = { value: "", trigger() {} };
    const tplSuggest = new AcademicWorkPlugin.TemplateInputSuggest(
        folderMockApp,
        fakeTplInput,
        [
            { label: "-- Ohne Template (leere Notiz) --", path: "__NONE__" },
            { label: "Definition", path: "Templates/Definition.md" },
            { label: "Aufgaben-Blatt", path: "Templates/Aufgaben-Blatt.md" }
        ],
        (p) => { chosenTpl = p; }
    );
    assert.strictEqual(tplSuggest.getSuggestions("aufg").length, 1);
    tplSuggest.selectSuggestion({ label: "Aufgaben-Blatt", path: "Templates/Aufgaben-Blatt.md" });
    assert.strictEqual(fakeTplInput.value, "Aufgaben-Blatt");
    assert.strictEqual(chosenTpl, "Templates/Aufgaben-Blatt.md");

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
    assert(compiledPdfMd.includes("## Summary"));
    assert(compiledPdfMd.includes("- [[#1. Elektrostatik|1. Elektrostatik]] ([[Vektoranalysis]])"));
    assert(compiledPdfMd.includes("  - [[#1.1 Gaußscher Satz|1.1 Gaußscher Satz]]"));
    assert(compiledPdfMd.includes("[^1]: [[BuchA.pdf#page=10]]"));
    assert(compiledPdfMd.includes("[^2]: [[BuchB.pdf#page=22]]"));

    // 8. Numbered titles
    const titles = cores.createNumberedNotesWithTemplate.generateNumberedTitles("Aufgabe {0n}", 1, 3);
    assert.deepStrictEqual(titles, ["Aufgabe 01", "Aufgabe 02", "Aufgabe 03"]);

    // 9. Difficult Exercises Finder (#aufgaben / #schwer)
    const exNote1 = {
        path: "Uebung 4.md",
        basename: "Uebung 4",
        content: [
            "---",
            "tags:",
            "  - aufgaben",
            "  - analysis3",
            "up:",
            "  - \"[[Kurs Analysis]]\"",
            "---",
            "# Referenz",
            "### H 4.2",
            "c) #schwer #ausgelassen",
            "- [[202610261709 - Periodisches Faltungsprodukt|Periodisches Faltungsprodukt]]",
            "### H 4.3 #schwer",
            "- [[Sinus]]"
        ].join("\n")
    };
    const exNote2 = {
        path: "Altklausur 2023.md",
        basename: "Altklausur 2023",
        content: [
            "---",
            "tags:",
            "  - aufgaben",
            "  - physik",
            "  - schwer",
            "up:",
            "  - \"[[Kurs Physik]]\"",
            "---",
            "Gesamte Klausur war schwer."
        ].join("\n")
    };
    const exCreatedFiles = new Map();
    const exMockApp = {
        vault: {
            getMarkdownFiles: () => [exNote1, exNote2],
            cachedRead: async (f) => f.content,
            read: async (f) => f.content,
            getAbstractFileByPath: (p) => exCreatedFiles.get(p) || null,
            create: async (p, content) => {
                const f = { path: p, content };
                exCreatedFiles.set(p, f);
                return f;
            }
        },
        metadataCache: { getFileCache: () => ({}) },
        workspace: { getLeaf: () => ({ openFile: async () => {} }) }
    };

    const exIndex = await cores.findDifficultExercises.buildExerciseVaultIndex(exMockApp, { exerciseNoteTag: "aufgaben" });
    assert.strictEqual(exIndex.notes.length, 2);

    // Unfiltered: finds 3 marked items across 2 notes (H 4.2 – c), H 4.3, (Gesamte Notiz))
    const exAll = cores.findDifficultExercises.collectFilteredDifficultExercises(exIndex, { difficultTaskTag: "schwer" });
    assert.strictEqual(exAll.matchedNotesCount, 2);
    assert.strictEqual(exAll.totalSubtasksCount, 3);

    // Note-level link filter: [[Periodisches Faltungsprodukt]] matches Uebung 4 (both sub-tasks)
    const exByLinkNoteLevel = cores.findDifficultExercises.collectFilteredDifficultExercises(exIndex, {
        difficultTaskTag: "schwer",
        linkFilters: [{ value: "Periodisches Faltungsprodukt", negated: false }],
        filterLinksOnSubtaskLevel: false
    });
    assert.strictEqual(exByLinkNoteLevel.matchedNotesCount, 1);
    assert.strictEqual(exByLinkNoteLevel.totalSubtasksCount, 2);

    // Sub-task-level link filter: [[Periodisches Faltungsprodukt]] matches ONLY H 4.2 – c)
    const exByLinkSubtaskLevel = cores.findDifficultExercises.collectFilteredDifficultExercises(exIndex, {
        difficultTaskTag: "schwer",
        linkFilters: [{ value: "Periodisches Faltungsprodukt", negated: false }],
        filterLinksOnSubtaskLevel: true
    });
    assert.strictEqual(exByLinkSubtaskLevel.matchedNotesCount, 1);
    assert.strictEqual(exByLinkSubtaskLevel.totalSubtasksCount, 1);
    assert.strictEqual(exByLinkSubtaskLevel.matchedNotes[0].subtasks[0].label, "H 4.2 – c)");

    // Frontmatter link filter: [[Kurs Physik]] matches Altklausur 2023 -> (Gesamte Notiz)
    const exByFmLink = cores.findDifficultExercises.collectFilteredDifficultExercises(exIndex, {
        difficultTaskTag: "schwer",
        linkFilters: [{ value: "Kurs Physik", negated: false }]
    });
    assert.strictEqual(exByFmLink.matchedNotesCount, 1);
    assert.strictEqual(exByFmLink.matchedNotes[0].subtasks[0].label, "(Entire note)");

    // Sub-task-level tag filter (-ausgelassen excludes ONLY H 4.2 – c), keeping H 4.3!)
    const exWithoutAusgelassen = cores.findDifficultExercises.collectFilteredDifficultExercises(exIndex, {
        difficultTaskTag: "schwer",
        tagFilters: [{ value: "ausgelassen", negated: true }],
        onlyFrontmatterTags: false
    });
    assert.strictEqual(exWithoutAusgelassen.matchedNotesCount, 2);
    assert.strictEqual(exWithoutAusgelassen.totalSubtasksCount, 2);
    assert.deepStrictEqual(
        exWithoutAusgelassen.matchedNotes.find(n => n.noteBasename === "Uebung 4").subtasks.map(s => s.label),
        ["H 4.3"]
    );

    // Strictly Frontmatter-only tag filter (ausgelassen is NOT in frontmatter -> 0 matches)
    const exFmOnlyAusgelassen = cores.findDifficultExercises.collectFilteredDifficultExercises(exIndex, {
        difficultTaskTag: "schwer",
        tagFilters: [{ value: "ausgelassen", negated: false }],
        onlyFrontmatterTags: true
    });
    assert.strictEqual(exFmOnlyAusgelassen.matchedNotesCount, 0);

    // Strictly Frontmatter-only tag filter (analysis3 IS in frontmatter -> matches Uebung 4)
    const exFmOnlyAnalysis = cores.findDifficultExercises.collectFilteredDifficultExercises(exIndex, {
        difficultTaskTag: "schwer",
        tagFilters: [{ value: "analysis3", negated: false }],
        onlyFrontmatterTags: true
    });
    assert.strictEqual(exFmOnlyAnalysis.matchedNotesCount, 1);
    assert.strictEqual(exFmOnlyAnalysis.totalSubtasksCount, 2);

    // Uncommitted pending input tokens merge cleanly without requiring Enter/Hinzufügen
    const mergedPending = cores.findDifficultExercises.mergeCommittedAndPendingFilters(
        [{ value: "analysis3", negated: false }],
        "-ausgelassen",
        true
    );
    assert.deepStrictEqual(mergedPending, [
        { value: "analysis3", negated: false },
        { value: "ausgelassen", negated: true }
    ]);

    // Markdown output format verification
    const exMd = cores.findDifficultExercises.formatDifficultExercisesMarkdown(exAll.matchedNotes, {
        filterSummary: "#aufgaben · #schwer"
    });
    assert(exMd.includes("## [[Uebung 4]]"));
    assert(exMd.includes("- [ ] [[Uebung 4#H 4.2|H 4.2 – c)]]"));
    assert(exMd.includes("- [ ] [[Uebung 4|H 4.3]]"));
    assert(exMd.includes("## [[Altklausur 2023]]"));
    assert(exMd.includes("- [ ] [[Altklausur 2023|(Entire note)]]"));

    // End-to-end note creation
    const exRun = await cores.findDifficultExercises(
        { app: exMockApp },
        {
            exerciseNoteTag: "aufgaben",
            difficultTaskTag: "schwer",
            skipPrompt: true,
            createNote: true,
            noteTitle: "Klausur-Wiederholung",
            useTimestamp: false
        }
    );
    assert(exRun.file && exCreatedFiles.has("Klausur-Wiederholung.md"));

    // 9. Atomic note splitting with inline-closed multi-line math (\end{cases}$$),
    //    callout dataviewjs fences, PDF active-file fallback, and modal race safety
    const mathLectureContent = [
        "---",
        "tags:",
        "  - notiz",
        "---",
        "**Notizen**",
        "$$\\hat{f}(\\omega)=\\begin{cases}",
        "reell \\\\",
        "imaginaer",
        "\\end{cases}$$",
        "",
        "$$",
        "\\hat{f}_g(\\omega) = \\mathrm{Re}(\\hat{f}(\\omega))",
        "$$",
        "Vorbemerkung[^2].",
        "",
        "# Fouriertransformation",
        "## Gerade Funktionen",
        "Inhalt zu geraden Funktionen[^7].",
        "",
        "> [!info]- Simulation",
        "> ```dataviewjs",
        "> const link = \"[[Gerade Funktionen]]\";",
        "> ```",
        "",
        "![[Vorlesung.pdf#page=45]]",
        "",
        "# Quellen",
        "[^2]: [[Vorlesung.pdf#page=41]]",
        "[^7]: [[Vorlesung.pdf#page=42]]"
    ].join("\n");

    const splitVaultFiles = new Map();
    const lectureFileObj = {
        path: "202611200711 - Analysis VL.md",
        basename: "202611200711 - Analysis VL",
        extension: "md",
        content: mathLectureContent
    };
    const pdfActiveObj = {
        path: "Vorlesung.pdf",
        basename: "Vorlesung",
        extension: "pdf"
    };
    splitVaultFiles.set(lectureFileObj.path, lectureFileObj);

    let lectureModifyCalls = 0;
    const splitMockApp = {
        vault: {
            getAbstractFileByPath: (p) => splitVaultFiles.get(p) || null,
            getMarkdownFiles: () => Array.from(splitVaultFiles.values()).filter(f => f.extension === "md"),
            read: async (f) => f.content,
            modify: async (f, c) => {
                if (f.path === lectureFileObj.path) lectureModifyCalls++;
                f.content = c;
            },
            create: async (p, c) => {
                const f = { path: p, basename: p.replace(/\.md$/, ""), extension: "md", content: c };
                splitVaultFiles.set(p, f);
                return f;
            }
        },
        metadataCache: {
            getFirstLinkpathDest: () => null
        },
        workspace: {
            // Simulate focused PDF viewer while Markdown note is open in a workspace leaf
            getActiveFile: () => pdfActiveObj,
            getLeavesOfType: (type) => type === "markdown" ? [{ view: { file: lectureFileObj } }] : []
        }
    };

    assert.strictEqual(AcademicWorkPlugin.getActiveMarkdownFile(splitMockApp), lectureFileObj);

    const splitTp = AcademicWorkPlugin.createNativeTpAdapter(splitMockApp, plugin);
    splitTp.date = { now: () => "202612011600" };
    splitTp.system = {
        suggester: async (_labels, values) => values[0],
        prompt: async () => ""
    };

    await cores.createOverArchingNoteWithAtomicNotes(splitTp, {
        stopHeadings: ["Übungsaufgaben", "Quellen", "Referenz", "Unterthemen"]
    });

    assert(splitVaultFiles.has("202612011600 - Fouriertransformation.md"), "Top-level heading after \\end{cases}$$ must be split");
    assert(splitVaultFiles.has("202612011600 - Gerade Funktionen.md"), "Sub-heading must be split");
    assert.strictEqual(lectureModifyCalls, 1, "Overarching note must be modified only once");

    const gerNote = splitVaultFiles.get("202612011600 - Gerade Funktionen.md").content;
    assert(gerNote.includes("[^1]"), "Footnote [^7] in atomic note must renumber to [^1]");
    assert(gerNote.includes("[^1]: [[Vorlesung.pdf#page=42]]"), "Footnote definition must transfer and renumber to [^1]");
    assert(gerNote.includes('const link = "[[Gerade Funktionen]]";'), "Callout dataviewjs fence must protect inner links from rewriting");

    const updatedOverarching = lectureFileObj.content;
    assert(updatedOverarching.includes("Vorbemerkung[^1]."), "Footnote after \\end{cases}$$ in overarching preamble must renumber to [^1]");
    assert(updatedOverarching.includes("# Subtopics"), "Overarching note must contain # Subtopics");
    assert(!updatedOverarching.includes("![[Vorlesung.pdf#page=45]]"), "Transferred section with PDF embed must be removed cleanly");

    // 9b. chooseContentHeading distinguishes AFTER_METADATA vs Escape (null)
    const cancelSplit = await cores.createAtomicNotes.chooseContentHeading(
        { system: { suggester: async () => null } },
        {},
        "---\n---\n",
        "# Kernaussagen\n"
    );
    assert.strictEqual(cancelSplit.cancelled, true);

    const afterMetaSplit = await cores.createAtomicNotes.chooseContentHeading(
        { system: { suggester: async (_labels, values) => values[0] } },
        {},
        "---\n---\n",
        "# Kernaussagen\n"
    );
    assert.strictEqual(Boolean(afterMetaSplit.cancelled), false);
    assert.strictEqual(afterMetaSplit.templateEnd, "# Kernaussagen\n");

    // 9c. NativeFuzzySuggestModal resolves item even when close() runs >30ms before onChooseItem
    const modalSelectTest = new AcademicWorkPlugin.NativeFuzzySuggestModal(
        splitMockApp,
        ["Alpha", "Beta"],
        ["VAL_A", "VAL_B"],
        "Pick"
    );
    const selectPromise = modalSelectTest.openAndAwait();
    modalSelectTest.choseItem = true;
    modalSelectTest.close();
    await new Promise(r => setTimeout(r, 60));
    modalSelectTest.onChooseItem(modalSelectTest.getItems()[1]);
    assert.strictEqual(await selectPromise, "VAL_B");

    const modalEscTest = new AcademicWorkPlugin.NativeFuzzySuggestModal(
        splitMockApp,
        ["Alpha"],
        ["VAL_A"],
        "Pick"
    );
    const escPromise = modalEscTest.openAndAwait();
    modalEscTest.close();
    assert.strictEqual(await escPromise, null);

    // 10. Settings Tab renders without any AI settings & legacy AI keys are dropped
    const settingTab = plugin._settingTabs[0];
    settingTab.containerEl = { empty() {}, createEl() { return {}; } };
    settingTab.display();
    assert.strictEqual(cores.aiProviderClient, undefined, "AI client must be removed");
    for (const k of ["aiProvider", "aiTokens", "aiModels", "aiBaseUrls"]) {
        assert(!(k in plugin.settings), `Legacy AI setting must be removed: ${k}`);
    }
    assert(!/KI-Dienst|API-Token|generativelanguage/.test(mainJsContent), "No AI settings may remain in main.js");

    // 12. 3-Tier Template Engine (Templater -> Core Templates -> Standalone Fallback + Smart-Merge)
    const te = cores.templateEngine;
    assert(te && typeof te.renderTemplateContent === "function", "templateEngine core module must be exported");

    const inlineAliasesTemplate = [
        "---",
        '"created date": <% tp.date.now("DD.MM.YYYY HH:mm") %>',
        'aliases:<% (m => m ? `\\n  - ${JSON.stringify(m[1])}` : "")(tp.file.title.match(/^\\d{12} - (.+)$/)) %>',
        "up:",
        "---",
        "# Notizen",
        "## Quellen"
    ].join("\n");

    const fixedDate = new Date(2026, 11, 15, 14, 30, 0); // 15.12.2026 14:30

    // 12a. Tier 1: Templater mock executes inline aliases expression & Smart-Merge does NOT duplicate quoted alias
    const templaterMockApp = {
        plugins: {
            plugins: {
                "templater-obsidian": {
                    templater: {
                        parse_template: async (config, rawStr) => {
                            const title = config.target_file.basename;
                            const m = title.match(/^\d{12} - (.+)$/);
                            const aliasPart = m ? `\n  - ${JSON.stringify(m[1])}` : "";
                            return rawStr
                                .replace(/<% tp\.date\.now\("DD\.MM\.YYYY HH:mm"\) %>/g, "15.12.2026 14:30")
                                .replace(/aliases:<%[\s\S]*?%>/g, `aliases:${aliasPart}`);
                        }
                    }
                }
            }
        }
    };
    const tier1Res = await te.renderTemplateContent(
        templaterMockApp,
        { path: "Templates/Standard.md", basename: "Standard" },
        inlineAliasesTemplate,
        { fileName: "202612151430 - Quantenmechanik", rawTitle: "Quantenmechanik", now: fixedDate }
    );
    assert.strictEqual(tier1Res.engineUsed, "templater");
    assert.strictEqual(tier1Res.templaterFailed, false);
    assert(tier1Res.content.includes('aliases:\n  - "Quantenmechanik"'), "Tier 1 must preserve Templater-generated quoted alias");
    assert(!tier1Res.content.includes("<%"), "Tier 1 output must contain no unresolved Templater tags");

    // Smart-merge must recognize `"Quantenmechanik"` as identical to `Quantenmechanik` (no duplicate!)
    const tier1Merged = cores.createAtomicNotes.createUpperPartOfTemplate(
        tier1Res.content,
        ["202612011000 - Physik"],
        ["Quantenmechanik"]
    );
    const qmMatches = tier1Merged.match(/Quantenmechanik/g) || [];
    assert.strictEqual(qmMatches.length, 1, "Smart-merge must not duplicate an alias already rendered by Templater");
    assert(tier1Merged.includes('"created date": 15.12.2026 14:30'), "Smart-merge must preserve created date rendered by Templater");

    // 12b. Tier 2: Obsidian Core Templates plugin (Templater absent)
    const coreTplMockApp = {
        plugins: { plugins: {} },
        internalPlugins: {
            plugins: {
                templates: {
                    enabled: true,
                    instance: {
                        options: {
                            dateFormat: "DD.MM.YYYY",
                            timeFormat: "HH:mm"
                        }
                    }
                }
            }
        }
    };
    const coreTemplateStr = [
        "---",
        "created: {{date}} {{time}}",
        "year: {{date:YYYY}}",
        "aliases:",
        "  - {{title}}",
        "---",
        "# {{title}}"
    ].join("\n");
    const tier2Res = await te.renderTemplateContent(
        coreTplMockApp,
        { path: "Templates/Core.md", basename: "Core" },
        coreTemplateStr,
        { fileName: "Thermodynamik", rawTitle: "Thermodynamik", now: fixedDate }
    );
    assert.strictEqual(tier2Res.engineUsed, "core-templates");
    assert(tier2Res.content.includes("created: 15.12.2026 14:30"), "Tier 2 must use Core Templates dateFormat & timeFormat");
    assert(tier2Res.content.includes("year: 2026"), "Tier 2 must support custom {{date:FORMAT}}");
    assert(tier2Res.content.includes("# Thermodynamik"), "Tier 2 must resolve {{title}}");

    // 12c. Tier 3: Standalone Fallback (neither Templater nor Core Templates) -> valid YAML even with complex inline `<% ... %>`
    const emptyMockApp = { plugins: { plugins: {} }, internalPlugins: { plugins: {} } };
    const tier3Res = await te.renderTemplateContent(
        emptyMockApp,
        { path: "Templates/Standard.md", basename: "Standard" },
        inlineAliasesTemplate,
        { fileName: "202612151430 - Elektrodynamik: Felder", rawTitle: "Elektrodynamik: Felder", now: fixedDate }
    );
    assert.strictEqual(tier3Res.engineUsed, "fallback");
    assert(!tier3Res.content.includes("<%"), "Tier 3 YAML sanitizer must strip unresolved inline <% ... %> in frontmatter");
    assert(tier3Res.content.includes('"created date": 15.12.2026 14:30'), "Tier 3 must resolve tp.date.now");
    const tier3Merged = cores.createAtomicNotes.createUpperPartOfTemplate(
        tier3Res.content,
        ["202612011000 - Physik"],
        ["Elektrodynamik: Felder"]
    );
    assert(
        tier3Merged.includes('aliases:\n  - "Elektrodynamik: Felder"'),
        "Tier 3 + Smart-merge must YAML-quote aliases containing colons"
    );
    assert(!tier3Merged.includes("<%"), "Merged frontmatter must be 100% valid YAML without <% remnants");

    // 12d. Templater runtime error -> graceful fallback without throwing
    const brokenTemplaterApp = {
        plugins: {
            plugins: {
                "templater-obsidian": {
                    templater: {
                        parse_template: async () => {
                            throw new Error("Simulated Templater syntax error");
                        }
                    }
                }
            }
        }
    };
    const errFallbackRes = await te.renderTemplateContent(
        brokenTemplaterApp,
        { path: "Templates/Standard.md", basename: "Standard" },
        inlineAliasesTemplate,
        { fileName: "202612151430 - Optik", rawTitle: "Optik", now: fixedDate, silent: true }
    );
    assert.strictEqual(errFallbackRes.templaterFailed, true);
    assert.strictEqual(errFallbackRes.engineUsed, "fallback");
    assert(!errFallbackRes.content.includes("<%"), "Fallback after Templater error must still produce valid YAML");

    // 12e. End-to-end createAtomicNotes with inline `aliases:<% ... %>` template & body containing literal `<% code %>`
    const atomicFiles = new Map();
    const atomicTplFile = { path: "Templates/Standard.md", basename: "Standard", name: "Standard.md", extension: "md" };
    const atomicSourceFile = { path: "Vorlesung.md", basename: "Vorlesung", name: "Vorlesung.md", extension: "md" };
    atomicFiles.set(atomicTplFile.path, { ...atomicTplFile, content: inlineAliasesTemplate });
    atomicFiles.set(atomicSourceFile.path, {
        ...atomicSourceFile,
        content: [
            "# Wellenoptik",
            "Hier ist ein Codebeispiel mit `<% literal_ejs_tag %>` im Body, das niemals ausgeführt werden darf."
        ].join("\n")
    });
    const atomicMockApp = {
        plugins: { plugins: {} },
        internalPlugins: { plugins: {} },
        vault: {
            getAbstractFileByPath: (p) => atomicFiles.get(p) || null,
            getMarkdownFiles: () => Array.from(atomicFiles.values()),
            read: async (f) => (atomicFiles.get(f.path) || f).content || "",
            create: async (p, content) => {
                const entry = { path: p, basename: p.replace(/\.md$/, "").split("/").pop(), content };
                atomicFiles.set(p, entry);
                return entry;
            },
            modify: async (f, content) => {
                const entry = atomicFiles.get(f.path) || f;
                entry.content = content;
                atomicFiles.set(f.path, entry);
            }
        },
        metadataCache: { getFileCache: () => ({}) },
        workspace: { getActiveFile: () => atomicSourceFile }
    };
    await cores.createAtomicNotes(
        { app: atomicMockApp, date: { now: () => "202612151430" } },
        {
            sourceFile: atomicSourceFile.path,
            templateFile: atomicTplFile.path,
            existingTags: ["202612011000 - Physik"],
            askContentHeading: false,
            skipPrompt: true
        }
    );
    const createdAtomic = atomicFiles.get("202612151430 - Wellenoptik.md");
    assert(createdAtomic, "Atomic note '202612151430 - Wellenoptik.md' must be created");
    assert(createdAtomic.content.includes("aliases:\n  - Wellenoptik"), "Atomic note must have clean YAML alias");
    assert(
        createdAtomic.content.includes("`<% literal_ejs_tag %>`"),
        "Literal <% ... %> inside note body must never be executed or stripped"
    );
    const atomicFmOnly = createdAtomic.content.match(/^---\n([\s\S]*?)\n---/)[1];
    assert(!atomicFmOnly.includes("<%"), "Atomic note frontmatter must contain zero unresolved <% tags");

    // 13. Topic Book (createPdfFromTopics): Note-only, Depth, Deduplication, Direct `requires` Chapter, End-only `Quellen`
    const bookFiles = new Map();
    const addBookFile = (basename, content, fm = {}, folder = "Unterordner") => {
        const path = folder ? `${folder}/${basename}.md` : `${basename}.md`;
        const f = { path, basename, name: `${basename}.md`, extension: "md", parent: { path: folder }, stat: { ctime: bookFiles.size + 1 }, content, fm };
        bookFiles.set(f.path, f);
        return f;
    };
    const fLinAlg = addBookFile("Lineare Algebra", "---\n---\nMatrizen und Vektoren.");
    const fVektor = addBookFile("Vektoranalysis", "---\nrequires:\n  - \"[[Lineare Algebra]]\"\n---\nNabla-Operator[^1].\n\n# Quellen\n- [[Standardwerk.pdf]]\n[^1]: [[VektorBuch.pdf#page=5]]", { requires: ["[[Lineare Algebra]]"] });
    const fShared = addBookFile("Maxwell-Gleichungen", "---\nup:\n  - \"[[Kapitel A]]\"\n  - \"[[Kapitel B]]\"\n---\nEINMALIGER_MAXWELL_TEXT[^1].\n\n## Quellen\n- [[Standardwerk.pdf]]\n- [[MaxwellSkript.pdf]]\n[^1]: [[MaxwellSkript.pdf#page=12]]", { up: ["[[Kapitel A]]", "[[Kapitel B]]"] });
    const fDeepChild = addBookFile("Tiefes Detail", "---\nup:\n  - \"[[Maxwell-Gleichungen]]\"\n---\nTIEFE_3_INHALT.", { up: ["[[Maxwell-Gleichungen]]"] });
    const fKapA = addBookFile("Kapitel A", "---\nrequires:\n  - \"[[Vektoranalysis]]\"\n  - \"[[Kapitel B]]\"\n---\nEinleitung A.", { requires: ["[[Vektoranalysis]]", "[[Kapitel B]]"] });
    const fKapB = addBookFile("Kapitel B", "---\n---\nEinleitung B.\n\n## Übungsaufgaben\nAufgabe 1\n### Teilaufgabe a\nLösung a\n\n## Fazit\nWichtiges Fazit.");

    let pdfExportCalled = false;
    const bookMockApp = {
        vault: {
            getMarkdownFiles: () => Array.from(bookFiles.values()),
            cachedRead: async (f) => (bookFiles.get(f.path) || f).content || "",
            read: async (f) => (bookFiles.get(f.path) || f).content || "",
            getAbstractFileByPath: (p) => bookFiles.get(p) || null,
            create: async (p, content) => {
                const entry = { path: p, basename: p.replace(/\.md$/, ""), content };
                bookFiles.set(p, entry);
                return entry;
            },
            modify: async (f, content) => {
                const entry = bookFiles.get(f.path) || f;
                entry.content = content;
                bookFiles.set(f.path, entry);
            }
        },
        metadataCache: { getFileCache: (f) => ({ frontmatter: f.fm || {} }) },
        workspace: { getLeaf: () => ({ openFile: async () => {} }) },
        commands: {
            executeCommandById: (id) => {
                if (id.includes("export-pdf")) pdfExportCalled = true;
                return true;
            }
        }
    };

    const bookRes = await cores.createPdfFromTopics(
        { app: bookMockApp, date: { now: () => "202612161600" } },
        {
            oberthemenNotes: [fKapA, fKapB],
            maxDepth: 2,
            excludedHeadings: "Übungsaufgaben, Referenz",
            skipPrompt: true,
            skipSummaryPrompt: true,
            fileName: "Test-Buch"
        }
    );

    assert.strictEqual(pdfExportCalled, false, "createPdfFromTopics must NOT trigger PDF export dialog anymore");
    assert.strictEqual(bookRes.filePath, "Test-Buch.md", "Generated book note must be placed in the Vault root folder by default");
    const bookMd = bookRes.compiledContent;
    assert(bookMd.includes("  - topic-book"), "Frontmatter must use 'topic-book' tag instead of 'export/pdf'");
    assert(!bookMd.includes("export/pdf"), "Frontmatter must not contain 'export/pdf'");
    assert(!bookMd.includes("<span id="), "Generated book note must not emit non-clickable HTML <span id> tags");

    // Chapter 1 = Foundations & Prerequisites (direct requires only: Vektoranalysis included, transitive Lineare Algebra excluded, Kapitel B already in main tree -> not duplicated!)
    assert(bookMd.includes("- [[#1. Foundations & Prerequisites|1. Foundations & Prerequisites]]"), "TOC must use native clickable Obsidian heading wikilinks");
    assert(bookMd.includes("# 1. Foundations & Prerequisites"), "Direct requires must form Chapter 1 before main chapters");
    assert(bookMd.includes("## 1.1 Vektoranalysis"), "External direct requires note must be rendered under Chapter 1");
    assert(!bookMd.includes("Matrizen und Vektoren."), "Transitive depth-2 requires (Lineare Algebra) must NOT be included");
    assert(bookMd.includes("# 2. Kapitel A"), "Main chapters must start at 2. when requires chapter is present");
    assert(bookMd.includes("# 3. Kapitel B"), "Second main chapter must be 3.");

    // Zero redundancies: Maxwell-Gleichungen rendered once, cross-referenced on second branch
    const maxwellOccurrences = (bookMd.match(/EINMALIGER_MAXWELL_TEXT/g) || []).length;
    assert.strictEqual(maxwellOccurrences, 1, "Shared note with multiple up: parents must only be rendered once");
    assert(bookMd.includes("→ *See section [[#2.1 Maxwell-Gleichungen|2.1 Maxwell-Gleichungen]].*"), "Second occurrence must be a clickable native Obsidian heading wikilink");

    // Depth limit = 2: level-3 child (Tiefes Detail) must be excluded
    assert(!bookMd.includes("TIEFE_3_INHALT"), "maxDepth: 2 must exclude level-3 descendants");

    // Sources only at the very end, deduplicated, with renumbered footnotes
    const quellenMatches = bookMd.match(/^#+\s+Sources\b/gm) || [];
    assert.strictEqual(quellenMatches.length, 1, "There must be exactly ONE '# Sources' section at the very end");
    const quellenIdx = bookMd.indexOf("# Sources");
    assert(quellenIdx > bookMd.indexOf("# 3. Kapitel B"), "'# Sources' must appear after the last chapter");
    assert(bookMd.includes("- [[#Sources|Sources]]"), "TOC must contain clickable native wikilink to '# Sources'");
    const stdWerkCount = (bookMd.slice(quellenIdx).match(/Standardwerk\.pdf/g) || []).length;
    assert.strictEqual(stdWerkCount, 1, "Identical sources across notes must be deduplicated in '# Sources'");
    assert(bookMd.slice(quellenIdx).includes("[^1]: [[VektorBuch.pdf#page=5]]"), "Renumbered footnote 1 must be in '# Sources'");
    assert(bookMd.slice(quellenIdx).includes("[^2]: [[MaxwellSkript.pdf#page=12]]"), "Renumbered footnote 2 must be in '# Sources'");

    // Excluded headings setting: 'Übungsaufgaben' + nested 'Teilaufgabe a' stripped, subsequent 'Fazit' kept!
    assert(!bookMd.includes("Übungsaufgaben"), "Excluded heading 'Übungsaufgaben' must be stripped from Topic Book");
    assert(!bookMd.includes("Lösung a"), "Nested sub-section under excluded heading must also be stripped");
    assert(bookMd.includes("Wichtiges Fazit."), "Subsequent heading of equal level ('Fazit') must be preserved");

    // 14. Copy / Export Referenced or Tagged Notes + Attachments (copyNotesContainingMetadata)
    const expFiles = new Map();
    const expFolders = new Set();
    const addExpMd = (path, content, fm = {}) => {
        const name = path.split("/").pop();
        const basename = name.replace(/\.md$/, "");
        const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
        const f = { path, name, basename, extension: "md", parent: { path: parentPath }, content, fm };
        expFiles.set(path, f);
        return f;
    };
    const addExpBin = (path, binaryData) => {
        const name = path.split("/").pop();
        const basename = name.replace(/\.[^.]+$/, "");
        const ext = name.split(".").pop();
        const f = { path, name, basename, extension: ext, binaryData };
        expFiles.set(path, f);
        return f;
    };

    const expRoot = addExpMd("Notes/Elektrodynamik.md", "---\ntags:\n  - physik\n---\nHauptnotiz ![[feld.png]]", { tags: ["physik"] });
    const expChild = addExpMd("Notes/Maxwell.md", "---\nup:\n  - \"[[Elektrodynamik]]\"\ntags:\n  - physik/em\n---\nKind-Notiz mit ![[skript.pdf#page=4]] und ![Grafik](assets/diagramm.jpg)", { up: ["[[Elektrodynamik]]"], tags: ["physik/em"] });
    const expGrandChild = addExpMd("Notes/Induktion.md", "---\nup:\n  - \"[[Maxwell]]\"\n---\nEnkel-Notiz mit ![[feld.png]]", { up: ["[[Maxwell]]"] });
    addExpMd("Notes/Unrelated.md", "---\ntags:\n  - biologie\n---\nAnderes Fach.", { tags: ["biologie"] });
    addExpBin("assets/feld.png", new Uint8Array([1, 2, 3]));
    addExpBin("assets/skript.pdf", new Uint8Array([4, 5, 6]));
    addExpBin("assets/diagramm.jpg", new Uint8Array([7, 8, 9]));

    const expMockApp = {
        vault: {
            getMarkdownFiles: () => Array.from(expFiles.values()).filter(f => f.extension === "md"),
            getFiles: () => Array.from(expFiles.values()),
            getAbstractFileByPath: (p) => expFiles.get(p) || (expFolders.has(p) ? { path: p, children: [] } : null),
            createFolder: async (p) => { expFolders.add(p); },
            cachedRead: async (f) => (expFiles.get(f.path) || f).content || "",
            read: async (f) => (expFiles.get(f.path) || f).content || "",
            readBinary: async (f) => (expFiles.get(f.path) || f).binaryData,
            create: async (p, content) => addExpMd(p, content),
            modify: async (f, content) => { f.content = content; expFiles.set(f.path, f); },
            createBinary: async (p, data) => addExpBin(p, data),
            modifyBinary: async (f, data) => { f.binaryData = data; expFiles.set(f.path, f); }
        },
        metadataCache: {
            getFileCache: (f) => ({ frontmatter: f.fm || {} }),
            getFirstLinkpathDest: (link) => {
                const clean = link.split("/").pop();
                return Array.from(expFiles.values()).find(f => f.path === link || f.name === clean) || null;
            }
        }
    };

    // 14a. Recursive copy (target note + children + grandchildren + deduplicated attachments)
    const expRecRes = await cores.copyNotesContainingMetadata(
        { app: expMockApp },
        { filterType: "note", targetFile: expRoot, recursive: true, sourceFolder: null, skipPrompt: true }
    );
    assert.strictEqual(expRecRes.copiedCount, 3, "Recursive copy must export target note + child + grandchild");
    assert.strictEqual(expRecRes.attachmentsCopiedCount, 3, "Must copy 3 deduplicated attachments (feld.png, skript.pdf, diagramm.jpg)");
    assert.strictEqual(expRecRes.targetFolderPath, "Export/Elektrodynamik");
    assert(expFiles.has("Export/Elektrodynamik/Elektrodynamik.md"));
    assert(expFiles.has("Export/Elektrodynamik/Maxwell.md"));
    assert(expFiles.has("Export/Elektrodynamik/Induktion.md"));
    assert(!expFiles.has("Export/Elektrodynamik/Unrelated.md"));
    assert(expFiles.has("Export/Elektrodynamik/attachments/feld.png"));
    assert(expFiles.has("Export/Elektrodynamik/attachments/skript.pdf"));
    assert(expFiles.has("Export/Elektrodynamik/attachments/diagramm.jpg"));
    // Originals must remain untouched!
    assert(expFiles.has("Notes/Elektrodynamik.md") && expFiles.has("Notes/Maxwell.md") && expFiles.has("Notes/Induktion.md"));

    // 14b. Re-running recursive copy overwrites cleanly and ignores files already inside Export/Elektrodynamik
    expChild.content = "---\nup:\n  - \"[[Elektrodynamik]]\"\ntags:\n  - physik/em\n---\nAKTUALISIERTER_INHALT ![[skript.pdf#page=4]]";
    const expRerunRes = await cores.copyNotesContainingMetadata(
        { app: expMockApp },
        { filterType: "note", targetFile: expRoot, recursive: true, sourceFolder: null, skipPrompt: true }
    );
    assert.strictEqual(expRerunRes.copiedCount, 3, "Re-run must overwrite existing 3 notes without duplicating files inside Export/");
    assert(expFiles.get("Export/Elektrodynamik/Maxwell.md").content.includes("AKTUALISIERTER_INHALT"), "Re-run must overwrite exported note with updated content");

    // 14c. Direct-only note copy (without target note, without grandchild)
    const expDirectRes = await cores.copyNotesContainingMetadata(
        { app: expMockApp },
        { filterType: "note", targetFile: expRoot, recursive: false, targetFolder: "Export/Direkt", sourceFolder: "Notes", skipPrompt: true }
    );
    assert.strictEqual(expDirectRes.copiedCount, 1, "Direct-only copy must export only direct child (Maxwell.md)");
    assert(expFiles.has("Export/Direkt/Maxwell.md") && !expFiles.has("Export/Direkt/Induktion.md") && !expFiles.has("Export/Direkt/Elektrodynamik.md"));

    // 14d. Tag-based copy (matches physik + nested physik/em)
    const expTagRes = await cores.copyNotesContainingMetadata(
        { app: expMockApp },
        { filterType: "tag", targetTag: "physik", sourceFolder: "Notes", skipPrompt: true }
    );
    assert.strictEqual(expTagRes.copiedCount, 2, "Tag copy must match #physik and nested #physik/em");
    assert.strictEqual(expTagRes.targetFolderPath, "Export/physik");

    // 15. Configurable Frontmatter Fields (structured-graph schema)
    assert.deepStrictEqual(plugin.settings.upFields, ["up", "parent", "parents"]);
    assert.deepStrictEqual(plugin.settings.downFields, ["down", "child", "childs"]);
    assert.deepStrictEqual(plugin.settings.siblingFields, ["sibling", "siblings"]);
    assert.deepStrictEqual(plugin.settings.requiresFields, ["requires"]);
    assert.strictEqual(plugin.settings.labelField, "aliases");

    // Verify SettingTab renders without error
    const settingsContainer = { empty() {}, createEl() { return { style: {} }; } };
    plugin._settingTabs[0].containerEl = settingsContainer;
    plugin._settingTabs[0].display();

    // 15a. Custom upFieldName & labelField in addUpToFrontmatter / createUpperPartOfTemplate
    const customUpResult = cores.createAtomicNotes.addUpToFrontmatter("---\n---\nBody", ["ParentNote"], "oberthema");
    assert(customUpResult.includes('oberthema:\n  - "[[ParentNote]]"'), "addUpToFrontmatter must write custom up key");
    const customUpper = cores.createAtomicNotes.createUpperPartOfTemplate(
        "---\n---\n",
        ["ParentNote"],
        ["Custom Title"],
        false,
        { upFields: ["oberthema"], labelField: "display_name" }
    );
    assert(customUpper.includes('oberthema:\n  - "[[ParentNote]]"'), "createUpperPartOfTemplate must use custom upFields[0]");
    assert(customUpper.includes("display_name:\n  - Custom Title"), "createUpperPartOfTemplate must use custom labelField");

    // 15b. Custom upFields in findQuestionCallouts.buildQuestionVaultIndex
    const fmCalloutFiles = [
        { path: "Notes/Child.md", basename: "Child", parent: { path: "Notes" }, stat: { ctime: Date.now() } }
    ];
    const fmCalloutApp = {
        vault: { getMarkdownFiles: () => fmCalloutFiles },
        metadataCache: {
            getFileCache: () => ({ frontmatter: { oberthema: ["[[RootTopic]]"] } })
        }
    };
    const customIdx = cores.findQuestionCallouts.buildQuestionVaultIndex(fmCalloutApp, { upFields: ["oberthema"] });
    assert(customIdx.byPath.get("Notes/Child.md").upRaw.includes("RootTopic"), "buildQuestionVaultIndex must read custom upFields");

    // 15c. Custom upFields in replaceUpLink
    const oldP = { path: "Notes/OldParent.md", basename: "OldParent", name: "OldParent.md" };
    const newP = { path: "Notes/NewParent.md", basename: "NewParent", name: "NewParent.md" };
    const childFm = { oberthema: ["[[OldParent]]"] };
    const childF = { path: "Notes/Child.md", basename: "Child", name: "Child.md" };
    const replaceMockApp = {
        vault: {
            getMarkdownFiles: () => [oldP, newP, childF]
        },
        metadataCache: {
            getFileCache: (f) => (f.path === childF.path ? { frontmatter: childFm } : { frontmatter: {} }),
            getFirstLinkpathDest: (t) => (t === "OldParent" ? oldP : (t === "NewParent" ? newP : null))
        },
        fileManager: {
            processFrontMatter: async (f, fn) => {
                if (f.path === childF.path) fn(childFm);
            }
        },
        workspace: { getActiveFile: () => oldP }
    };
    const replRes = await cores.replaceUpLink(
        { app: replaceMockApp },
        { oldUpNote: oldP, newUpNote: newP, selectAllMatches: true, upFields: ["oberthema"], silent: true }
    );
    assert.strictEqual(replRes.modifiedFilesCount, 1, "replaceUpLink must update custom upFields");
    assert.deepStrictEqual(childFm.oberthema, ["[[NewParent]]"]);

    // 15d. Custom requiresFields & upFields in createPdfFromTopics
    const fmBookFiles = new Map();
    const mkFmBook = (bn, content, fm = {}) => {
        const f = { path: `Book/${bn}.md`, basename: bn, name: `${bn}.md`, extension: "md", parent: { path: "Book" }, stat: { ctime: fmBookFiles.size + 1 }, content, fm };
        fmBookFiles.set(f.path, f);
        return f;
    };
    const fmRoot = mkFmBook("Root", "---\n---\nROOT_TEXT", { voraussetzung: ["[[Basis]]"] });
    mkFmBook("Basis", "---\n---\nBASIS_CUSTOM_TEXT");
    mkFmBook("Unter", "---\n---\nUNTER_CUSTOM_TEXT", { oberthema: ["[[Root]]"] });
    const fmBookApp = {
        vault: {
            getMarkdownFiles: () => Array.from(fmBookFiles.values()),
            cachedRead: async (f) => f.content,
            read: async (f) => f.content,
            getAbstractFileByPath: (p) => fmBookFiles.get(p) || null,
            create: async (p, content) => {
                const e = { path: p, basename: p.replace(/\.md$/, ""), content };
                fmBookFiles.set(p, e);
                return e;
            },
            modify: async (f, content) => { f.content = content; }
        },
        metadataCache: { getFileCache: (f) => ({ frontmatter: f.fm || {} }) },
        workspace: { getLeaf: () => ({ openFile: async () => {} }) }
    };
    const fmBookRes = await cores.createPdfFromTopics(
        { app: fmBookApp, date: { now: () => "202612250100" } },
        {
            oberthemenNotes: [fmRoot],
            maxDepth: 2,
            upFields: ["oberthema"],
            requiresFields: ["voraussetzung"],
            skipSummaryPrompt: true,
            fileName: "Custom-Book",
            skipPrompt: true
        }
    );
    const fmBookContent = fmBookRes.compiledContent;
    assert(fmBookContent.includes("BASIS_CUSTOM_TEXT"), "createPdfFromTopics must follow custom requiresFields");
    assert(fmBookContent.includes("UNTER_CUSTOM_TEXT"), "createPdfFromTopics must follow custom upFields");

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
