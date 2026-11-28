/**
 * Core Module: moveNotesContainingMetadata
 *
 * Prompts the user to choose between filtering by Note reference or by Tag:
 *
 * 1) Note filter mode:
 *    - Prompts the user to select a target note via a suggester.
 *    - Scans the vault (or a chosen source folder) for notes referencing the target note in their frontmatter/metadata.
 *    - Moves matching notes into a folder named after the target note at vault root level (or a custom targetFolder).
 *
 * 2) Tag filter mode:
 *    - Prompts the user to select a tag found in frontmatter (or enter one manually).
 *    - Scans the vault (or a chosen source folder) for notes containing this tag in their YAML frontmatter (tags/tag).
 *    - Includes nested sub-tags (e.g. searching for 'uni' matches 'uni' and 'uni/mathe').
 *    - Moves matching notes into a folder named after the tag, preserving hierarchy (e.g. 'uni/mathe').
 *
 * Options:
 *   filterType: "note" | "tag"
 *   targetTag: string
 *   targetNote: string | TFile
 *   sourceFolder: string | null (null = entire vault)
 *   targetFolder: string
 */

function objectContainsText(obj, targetText) {
    if (!obj || !targetText) return false;
    if (typeof obj === "string") {
        return obj.includes(targetText);
    }
    if (Array.isArray(obj)) {
        return obj.some(item => objectContainsText(item, targetText));
    }
    if (typeof obj === "object") {
        return Object.values(obj).some(val => objectContainsText(val, targetText));
    }
    return false;
}

function containsNoteInMetadata(file, targetFile, fileContent, fileCache) {
    if (file.path === targetFile.path) {
        return false;
    }

    const targetBasename = targetFile.basename;
    const targetPath = targetFile.path;

    if (fileCache?.frontmatterLinks) {
        for (const linkObj of fileCache.frontmatterLinks) {
            const link = linkObj.link;
            if (
                link === targetBasename ||
                link === targetPath ||
                link === targetFile.name ||
                link.endsWith("/" + targetBasename)
            ) {
                return true;
            }
        }
    }

    if (fileCache?.frontmatter) {
        if (objectContainsText(fileCache.frontmatter, targetBasename)) {
            return true;
        }
    }

    if (fileContent) {
        const fmMatch = fileContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch) {
            const fmText = fmMatch[1];
            if (fmText.includes(targetBasename)) {
                return true;
            }
        }
    }

    return false;
}

function normalizeTag(tag) {
    if (!tag || typeof tag !== "string") return "";
    return tag.replace(/^#+/, "").replace(/[\[\]"']/g, "").trim();
}

function tagMatches(candidateTag, targetTag) {
    const candidate = normalizeTag(candidateTag).toLowerCase();
    const target = normalizeTag(targetTag).toLowerCase();
    if (!candidate || !target) return false;
    return candidate === target || candidate.startsWith(target + "/");
}

function getFrontmatterTags(fileCache, fileContent) {
    const tags = new Set();

    function addRaw(val) {
        if (!val) return;
        if (typeof val === "string") {
            val.split(/[\s,]+/).forEach(t => {
                const norm = normalizeTag(t);
                if (norm) tags.add(norm);
            });
        } else if (Array.isArray(val)) {
            val.forEach(item => addRaw(item));
        }
    }

    if (fileCache?.frontmatter) {
        if (fileCache.frontmatter.tags) addRaw(fileCache.frontmatter.tags);
        if (fileCache.frontmatter.tag) addRaw(fileCache.frontmatter.tag);
    }

    if (fileCache?.tags && fileCache?.frontmatterPosition) {
        const fmEndOffset = fileCache.frontmatterPosition.end?.offset ?? Infinity;
        for (const t of fileCache.tags) {
            if (t.position && t.position.end && t.position.end.offset <= fmEndOffset) {
                const norm = normalizeTag(t.tag);
                if (norm) tags.add(norm);
            }
        }
    }

    if (fileContent) {
        const fmMatch = fileContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch) {
            const fmText = fmMatch[1];
            const tagBlockMatch = fmText.match(/^(?:tags|tag):\s*(.*(?:\r?\n(?:\s+-\s+.*|\s+.*))*)/m);
            if (tagBlockMatch) {
                const lines = tagBlockMatch[0].split(/\r?\n/);
                for (const line of lines) {
                    const listMatch = line.match(/^\s*-\s*["']?#?([^"'#\s\],]+)["']?/);
                    if (listMatch) {
                        const norm = normalizeTag(listMatch[1]);
                        if (norm) tags.add(norm);
                    } else {
                        const inline = line.replace(/^(?:tags|tag):\s*/i, "").trim();
                        if (inline) {
                            const cleaned = inline.replace(/^\[|\]$/g, "");
                            cleaned.split(/[\s,]+/).forEach(t => {
                                const norm = normalizeTag(t);
                                if (norm) tags.add(norm);
                            });
                        }
                    }
                }
            }
        }
    }

    return Array.from(tags);
}

function containsTagInFrontmatter(file, targetTag, fileContent, fileCache) {
    const fmTags = getFrontmatterTags(fileCache, fileContent);
    return fmTags.some(tag => tagMatches(tag, targetTag));
}

function collectVaultFrontmatterTags(app) {
    const tagCounts = {};
    const allFiles = app.vault.getMarkdownFiles();

    for (const file of allFiles) {
        const cache = app.metadataCache.getFileCache(file);
        if (cache?.frontmatter) {
            const rawTags = cache.frontmatter.tags ?? cache.frontmatter.tag;
            if (rawTags) {
                const add = (t) => {
                    if (typeof t === "string") {
                        t.split(/[\s,]+/).forEach(single => {
                            const norm = normalizeTag(single);
                            if (norm) {
                                tagCounts[norm] = (tagCounts[norm] || 0) + 1;
                            }
                        });
                    } else if (Array.isArray(t)) {
                        t.forEach(add);
                    }
                };
                add(rawTags);
            }
        }
    }

    return tagCounts;
}

function collectFoldersFromTree(app) {
    const folderSet = new Set();
    if (typeof app.vault.getAllFolders === "function") {
        for (const f of app.vault.getAllFolders(false)) {
            if (f && f.path && f.path !== "/") {
                folderSet.add(f.path);
            }
        }
        return folderSet;
    }
    const root = typeof app.vault.getRoot === "function" ? app.vault.getRoot() : null;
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
    return folderSet;
}

function collectMarkdownFilesInFolder(app, folderPath) {
    const cleanSource = folderPath.replace(/^\/+|\/+$/g, "");
    const folderObj = app.vault.getAbstractFileByPath ? app.vault.getAbstractFileByPath(cleanSource) : null;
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
    return app.vault.getMarkdownFiles().filter(file => {
        const parent = file.parent ? file.parent.path : "";
        return parent === cleanSource || file.path.startsWith(`${cleanSource}/`);
    });
}

async function ensureFolderExists(app, folderPath) {
    if (!folderPath || folderPath === "/" || folderPath === ".") return;
    const cleanPath = folderPath.replace(/^\/+|\/+$/g, "");
    if (!cleanPath) return;

    const parts = cleanPath.split("/");
    let current = "";
    for (const part of parts) {
        current = current ? `${current}/${part}` : part;
        const dir = app.vault.getAbstractFileByPath(current);
        if (!dir) {
            await app.vault.createFolder(current);
        }
    }
}

function showNotice(msg) {
    if (typeof Notice !== "undefined") {
        new Notice(msg);
    } else if (typeof window !== "undefined" && window.Notice) {
        new window.Notice(msg);
    } else {
        console.log("[Notice]:", msg);
    }
}

async function moveNotesContainingMetadata(tp, options = {}) {
    const app = tp.app || (typeof window !== "undefined" ? window.app : null);
    if (!app || !app.vault) return { movedCount: 0, matchingCount: 0 };

    // 1. Determine filter mode: "note" or "tag"
    let filterType = options.filterType;
    if (!filterType) {
        if (options.targetNote || options.targetFile) {
            filterType = "note";
        } else if (options.targetTag) {
            filterType = "tag";
        }
    }

    if (!filterType && tp.system) {
        const filterChoices = [
            "Notiz (Notizen, die eine bestimmte Notiz referenzieren)",
            "Tag (Notizen mit einem bestimmten Tag im Frontmatter)"
        ];
        const filterValues = ["note", "tag"];

        const chosenFilter = await tp.system.suggester(
            filterChoices,
            filterValues,
            false,
            "Wonach möchtest du filtern?"
        );

        if (!chosenFilter) {
            showNotice("Abgebrochen: Kein Filter-Typ ausgewählt.");
            return { movedCount: 0, matchingCount: 0 };
        }
        filterType = chosenFilter;
    }

    if (!filterType) {
        filterType = "note";
    }

    let targetFile = null;
    let targetTag = "";
    let cleanFolderName = "";
    let targetFolderPath = "";

    // 2. Resolve target based on selected filter type
    if (filterType === "note") {
        if (options.targetFile) {
            targetFile = typeof options.targetFile === "string"
                ? app.vault.getAbstractFileByPath(options.targetFile)
                : options.targetFile;
        } else if (options.targetNote) {
            if (typeof options.targetNote === "string") {
                targetFile = app.vault.getAbstractFileByPath(options.targetNote) ||
                    app.vault.getMarkdownFiles().find(f => f.basename === options.targetNote || f.path === options.targetNote);
            } else {
                targetFile = options.targetNote;
            }
        }

        if (!targetFile && tp.system) {
            const activeFile = app.workspace?.getActiveFile ? app.workspace.getActiveFile() : null;
            const allFiles = app.vault.getMarkdownFiles();

            if (allFiles.length === 0) {
                showNotice("Keine Markdown-Dateien im Vault gefunden.");
                return { movedCount: 0, matchingCount: 0 };
            }

            const sortedFiles = allFiles.slice().sort((a, b) => {
                if (activeFile && a.path === activeFile.path) return -1;
                if (activeFile && b.path === activeFile.path) return 1;
                return a.basename.localeCompare(b.basename, "de", { sensitivity: "base" });
            });

            const displayNames = sortedFiles.map(f => {
                if (activeFile && f.path === activeFile.path) {
                    return `${f.basename} (Aktuelle Notiz)`;
                }
                return f.basename;
            });

            targetFile = await tp.system.suggester(
                displayNames,
                sortedFiles,
                false,
                "Wähle die Notiz aus, deren referenzierende Notizen verschoben werden sollen:"
            );
        }

        if (!targetFile) {
            showNotice("Abgebrochen: Keine Notiz ausgewählt.");
            return { movedCount: 0, matchingCount: 0 };
        }

        cleanFolderName = targetFile.basename.replace(/[\\/:|#^\[\]*?"<>]/g, "").trim();
        targetFolderPath = options.targetFolder
            ? options.targetFolder.replace(/^\/+|\/+$/g, "")
            : cleanFolderName;

    } else {
        if (options.targetTag) {
            targetTag = normalizeTag(options.targetTag);
        }

        if (!targetTag && tp.system) {
            const tagCounts = collectVaultFrontmatterTags(app);
            const distinctTags = Object.keys(tagCounts).sort((a, b) =>
                a.localeCompare(b, "de", { sensitivity: "base" })
            );

            const displayLabels = [
                "Anderen Tag manuell eingeben...",
                ...distinctTags.map(t => `#${t} (${tagCounts[t]} Notiz${tagCounts[t] === 1 ? "" : "en"})`)
            ];
            const displayValues = [
                "__CUSTOM__",
                ...distinctTags
            ];

            const chosen = await tp.system.suggester(
                displayLabels,
                displayValues,
                false,
                "Wähle einen Tag aus (aus Frontmatter-Metadaten):"
            );

            if (chosen === undefined || chosen === null) {
                showNotice("Abgebrochen: Kein Tag ausgewählt.");
                return { movedCount: 0, matchingCount: 0 };
            }

            if (chosen === "__CUSTOM__") {
                const entered = await tp.system.prompt("Welchen Tag möchtest du filtern? (ohne '#'):");
                if (!entered || !entered.trim()) {
                    showNotice("Abgebrochen: Kein Tag eingegeben.");
                    return { movedCount: 0, matchingCount: 0 };
                }
                targetTag = normalizeTag(entered);
            } else {
                targetTag = normalizeTag(chosen);
            }
        }

        if (!targetTag) {
            showNotice("Abgebrochen: Kein Tag angegeben.");
            return { movedCount: 0, matchingCount: 0 };
        }

        cleanFolderName = targetTag.replace(/[\\:|#^\[\]*?"<>]/g, "").trim().replace(/^\/+|\/+$/g, "");
        targetFolderPath = options.targetFolder
            ? options.targetFolder.replace(/^\/+|\/+$/g, "")
            : cleanFolderName;
    }

    // 3. Determine the source folder to search in
    let sourceFolder = options.sourceFolder !== undefined ? options.sourceFolder : undefined;

    if (sourceFolder === undefined && tp.system && options.askSourceFolder !== false) {
        const folderSet = collectFoldersFromTree(app);
        for (const file of app.vault.getMarkdownFiles()) {
            if (file.parent && file.parent.path && file.parent.path !== "/") {
                folderSet.add(file.parent.path);
            }
        }

        const sortedFolders = Array.from(folderSet).sort((a, b) =>
            a.localeCompare(b, "de", { sensitivity: "base" })
        );

        const folderLabels = [
            "(Gesamter Vault — Alle Ordner)",
            ...sortedFolders
        ];
        const folderValues = [
            null,
            ...sortedFolders
        ];

        const promptTitle = filterType === "note"
            ? "Aus welchem Ordner soll nach referenzierenden Notizen gesucht werden?"
            : `Aus welchem Ordner soll nach Notizen mit Tag #${targetTag} gesucht werden?`;

        const chosenFolder = await tp.system.suggester(
            folderLabels,
            folderValues,
            false,
            promptTitle
        );

        if (chosenFolder === undefined) {
            showNotice("Abgebrochen: Kein Suchordner ausgewählt.");
            return { movedCount: 0, matchingCount: 0 };
        }

        sourceFolder = chosenFolder;
    }

    // 4. Scan markdown files for matching criteria
    const allFiles = sourceFolder
        ? collectMarkdownFilesInFolder(app, sourceFolder)
        : app.vault.getMarkdownFiles();

    const matchingFiles = [];

    for (const file of allFiles) {
        if (filterType === "note" && targetFile && file.path === targetFile.path) {
            continue;
        }

        const cache = app.metadataCache.getFileCache(file);
        let content = "";
        try {
            content = typeof app.vault.cachedRead === "function"
                ? await app.vault.cachedRead(file)
                : await app.vault.read(file);
        } catch (err) {
            console.error(`Fehler beim Lesen der Datei '${file.path}':`, err);
        }

        const isMatch = filterType === "note"
            ? containsNoteInMetadata(file, targetFile, content, cache)
            : containsTagInFrontmatter(file, targetTag, content, cache);

        if (isMatch) {
            matchingFiles.push(file);
        }
    }

    // 5. Handle case where no notes match
    if (matchingFiles.length === 0) {
        const sourceInfo = sourceFolder ? ` im Ordner "${sourceFolder}"` : "";
        if (filterType === "note") {
            showNotice(`Keine Notizen${sourceInfo} gefunden, die "${targetFile.basename}" in ihren Metadaten enthalten.`);
        } else {
            showNotice(`Keine Notizen${sourceInfo} gefunden, die den Tag "#${targetTag}" im Frontmatter enthalten.`);
        }
        return { movedCount: 0, matchingCount: 0, targetFolderPath };
    }

    // 6. Ensure destination folder exists
    try {
        await ensureFolderExists(app, targetFolderPath);
    } catch (err) {
        console.error(`Fehler beim Erstellen des Ordners '${targetFolderPath}':`, err);
        showNotice(`Fehler beim Erstellen des Ordners "${targetFolderPath}": ${err.message}`);
        return { movedCount: 0, matchingCount: matchingFiles.length, targetFolderPath };
    }

    // 7. Move matching files to target folder
    let movedCount = 0;
    let alreadyInFolderCount = 0;
    let errorCount = 0;

    for (const file of matchingFiles) {
        const targetParent = file.parent ? file.parent.path : "";
        if (targetParent === targetFolderPath) {
            alreadyInFolderCount++;
            continue;
        }

        const newPath = `${targetFolderPath}/${file.name}`;
        let candidatePath = newPath;
        let counter = 1;
        const baseNameWithoutExt = file.basename;
        const ext = file.extension ? `.${file.extension}` : (file.name.endsWith(".md") ? ".md" : "");

        while (app.vault.getAbstractFileByPath(candidatePath) && candidatePath !== file.path) {
            candidatePath = `${targetFolderPath}/${baseNameWithoutExt} (${counter++})${ext}`;
        }

        try {
            await app.fileManager.renameFile(file, candidatePath);
            movedCount++;
        } catch (err) {
            console.error(`Fehler beim Verschieben von '${file.path}':`, err);
            errorCount++;
        }
    }

    // 8. User feedback
    const sourceInfo = sourceFolder ? ` aus "${sourceFolder}"` : "";
    if (movedCount > 0) {
        let msg = filterType === "note"
            ? `${movedCount} Notiz(en)${sourceInfo} in den Ordner "${targetFolderPath}" verschoben.`
            : `${movedCount} Notiz(en)${sourceInfo} mit Tag "#${targetTag}" in den Ordner "${targetFolderPath}" verschoben.`;

        if (alreadyInFolderCount > 0) {
            msg += ` (${alreadyInFolderCount} bereits im Ordner)`;
        }
        if (errorCount > 0) {
            msg += ` (${errorCount} Fehler)`;
        }
        showNotice(msg);
    } else if (alreadyInFolderCount > 0) {
        showNotice(`Alle ${alreadyInFolderCount} passenden Notizen befinden sich bereits im Ordner "${targetFolderPath}".`);
    } else if (errorCount > 0) {
        showNotice("Fehler beim Verschieben der Notizen.");
    }

    return {
        movedCount,
        alreadyInFolderCount,
        matchingCount: matchingFiles.length,
        targetFolderPath
    };
}

module.exports = moveNotesContainingMetadata;
module.exports.containsNoteInMetadata = containsNoteInMetadata;
module.exports.containsTagInFrontmatter = containsTagInFrontmatter;
module.exports.getFrontmatterTags = getFrontmatterTags;
module.exports.tagMatches = tagMatches;
module.exports.normalizeTag = normalizeTag;
module.exports.collectVaultFrontmatterTags = collectVaultFrontmatterTags;
