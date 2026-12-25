/**
 * Core Module: createPdfFromTopics (Topic Book / Hierarchical Overview Note)
 *
 * Compiles a book-like Markdown overview note from selected topic notes
 * (traversing downward via `up` / `down` metadata up to a configurable max depth):
 *  - Dedicated "Grundlagen & Voraussetzungen" chapter before the main part for direct `requires` (depth 1)
 *  - Zero redundant sections (each Atomic Note is rendered once; subsequent occurrences become cross-references)
 *  - Deduplicated "Quellen" & renumbered footnotes collected exclusively at the very end of the book
 *  - Creates a clean Obsidian Markdown note (no automatic PDF export)
 */

function cleanTitle(title) {
    if (!title) return "";
    const noHashes = title.replace(/^\s*#+\s*/, "");
    const withoutFootnotes = noHashes.replace(/\[\^[^\]]+\]/g, "").trim();
    const withoutLinks = withoutFootnotes.replace(/\[\[[^\]]+\]\]/g, "").trim();
    const substantiveOutside = withoutLinks.replace(/^(\d+[\.\-_)]?)+\s*/, "").replace(/^[-–—:]\s*/, "").trim();
    let textToClean = substantiveOutside ? withoutLinks : "";
    if (!textToClean) {
        const refMatch = withoutFootnotes.match(/\[\[(?:([^\]|#]+)\|)?([^\]#]+)\]\]/);
        textToClean = refMatch ? (refMatch[1] || refMatch[2]).trim() : withoutFootnotes;
    }
    const noStructureNumbers = textToClean.replace(/^(\d+[\.\-_)]?)+\s*/, "").trim();
    const safeTitle = noStructureNumbers.replace(/[\\/:|#^\[\]*?"<>]/g, "").trim();
    return safeTitle || withoutFootnotes.replace(/[\\/:|#^\[\]*?"<>]/g, "").trim() || "Untitled";
}

function deleteMetadataInString(fileStr) {
    if (!fileStr) return "";
    const normalized = fileStr.replace(/\r\n?/g, "\n");
    return normalized.replace(/^---\n[\s\S]*?\n---[ \t]*\n?/, "");
}

function stripUnterthemenSection(text) {
    if (!text) return "";
    return text.replace(
        /^\s*#+\s+Unterthemen\b[\s\S]*?(?:```\s*(?:\r?\n|$)|(?=^\s*#+\s|\Z))/m,
        ""
    ).trim();
}

const DEFAULT_SOURCES_HEADINGS = ["Quellen", "Sources", "Source", "Literatur", "Referenzen"];

function parseHeadingList(input, fallback = []) {
    if (!input) return fallback;
    if (Array.isArray(input)) {
        const cleaned = input.map(s => String(s || "").trim()).filter(Boolean);
        return cleaned.length > 0 ? cleaned : fallback;
    }
    const cleaned = String(input).split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : fallback;
}

function parseSourcesHeadings(input) {
    return parseHeadingList(input, DEFAULT_SOURCES_HEADINGS);
}

/**
 * Strips any heading sections (including their nested sub-sections) whose title matches
 * one of the user-configured `excludedHeadings` (case-insensitive).
 * Respects fenced code blocks.
 *
 * @param {string} text
 * @param {string|string[]} excludedHeadings
 * @returns {string}
 */
function stripExcludedHeadingSections(text, excludedHeadings) {
    if (!text) return "";
    const excludedList = parseHeadingList(excludedHeadings, []);
    if (excludedList.length === 0) return text;

    const excludedSet = new Set(excludedList.map(h => h.replace(/^#+\s*/, "").replace(/:+$/, "").trim().toLowerCase()));
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const keptLines = [];

    let inFence = false;
    let skipping = false;
    let skipLevel = 0;

    for (const line of lines) {
        if (/^\s*(```|~~~)/.test(line)) {
            inFence = !inFence;
            if (!skipping) keptLines.push(line);
            continue;
        }

        if (!inFence) {
            const headingMatch = line.match(/^\s*(#{1,6})\s+(.*)$/);
            if (headingMatch) {
                const level = headingMatch[1].length;
                const headingText = headingMatch[2].trim().replace(/:+$/, "").trim().toLowerCase();

                if (skipping && level <= skipLevel) {
                    skipping = false;
                }

                if (!skipping && excludedSet.has(headingText)) {
                    skipping = true;
                    skipLevel = level;
                    continue;
                }
            }
        }

        if (!skipping) {
            keptLines.push(line);
        }
    }

    return keptLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Strips `# Quellen` / `## Sources` sections and footnote definition lines (`[^id]: ...`)
 * from a note body so that all sources & footnotes can be collected once at the very end of the book.
 *
 * @param {string} text
 * @param {string[]} [sourcesHeadings]
 * @returns {{ body: string, generalSources: string[], footnoteDefs: string[] }}
 */
function extractAndStripSourcesAndFootnotes(text, sourcesHeadings = DEFAULT_SOURCES_HEADINGS) {
    if (!text) return { body: "", generalSources: [], footnoteDefs: [] };

    const headingSet = new Set(parseSourcesHeadings(sourcesHeadings).map(h => h.toLowerCase()));
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const bodyLines = [];
    const generalSources = [];
    const footnoteDefs = [];

    let inFence = false;
    let inSourcesSection = false;
    let sourcesHeadingLevel = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        if (/^\s*(```|~~~)/.test(line)) {
            inFence = !inFence;
            if (!inSourcesSection) {
                bodyLines.push(line);
            }
            continue;
        }

        if (!inFence) {
            const headingMatch = line.match(/^\s*(#{1,6})\s+(.*)$/);
            if (headingMatch) {
                const level = headingMatch[1].length;
                const headingText = headingMatch[2].trim().replace(/:+$/, "").trim().toLowerCase();

                if (inSourcesSection) {
                    if (level <= sourcesHeadingLevel) {
                        inSourcesSection = false;
                    }
                }

                if (!inSourcesSection && headingSet.has(headingText)) {
                    inSourcesSection = true;
                    sourcesHeadingLevel = level;
                    continue;
                }
            }

            // Capture footnote definitions (both inside Quellen sections and anywhere in body)
            if (/^\s*\[\^[a-zA-Z0-9_\-\.]+\]:/.test(line)) {
                let defBlock = line;
                while (i + 1 < lines.length && /^(?: {2,}|\t)\S/.test(lines[i + 1])) {
                    i++;
                    defBlock += "\n" + lines[i];
                }
                footnoteDefs.push(defBlock);
                continue;
            }
        }

        if (inSourcesSection) {
            const trimmed = line.trim();
            if (trimmed && !/^[-*_]{3,}$/.test(trimmed)) {
                generalSources.push(trimmed);
            }
        } else {
            bodyLines.push(line);
        }
    }

    const cleanedBody = bodyLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return { body: cleanedBody, generalSources, footnoteDefs };
}

function slugifyAnchor(str) {
    if (!str) return "";
    return str
        .toLowerCase()
        .replace(/[^\w\d\-_]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

function extractLinksFromValue(val) {
    const targets = [];

    function addRaw(v) {
        if (!v) return;
        if (Array.isArray(v)) {
            v.forEach(addRaw);
            return;
        }
        if (typeof v === "object") {
            const name = v.basename || v.name || v.path || "";
            if (name) addRaw(name);
            return;
        }
        const str = String(v).trim();
        if (!str || str === "[object Object]") return;

        const wikiMatches = [...str.matchAll(/\[\[([^\]]+)\]\]/g)];
        if (wikiMatches.length > 0) {
            for (const m of wikiMatches) {
                let link = m[1].trim();
                if (link.includes("|")) link = link.split("|")[0].trim();
                if (link.includes("#")) link = link.split("#")[0].trim();
                if (link && !targets.includes(link)) {
                    targets.push(link);
                }
            }
        } else {
            const parts = str.split(/[,;]+/).map(p => p.trim()).filter(Boolean);
            for (const p of parts) {
                let clean = p.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim();
                clean = clean.replace(/^[-*+]\s+/, "").trim();
                if (clean && !targets.includes(clean)) {
                    targets.push(clean);
                }
            }
        }
    }

    addRaw(val);
    return targets;
}

function extractLinksForKeys(frontmatter, keys, content = "") {
    const result = [];
    const lowerKeys = keys.map(k => k.toLowerCase());

    function addTargets(targets) {
        for (const t of targets) {
            if (t && !result.includes(t)) {
                result.push(t);
            }
        }
    }

    if (frontmatter && typeof frontmatter === "object") {
        for (const [propKey, propVal] of Object.entries(frontmatter)) {
            if (lowerKeys.includes(propKey.toLowerCase())) {
                addTargets(extractLinksFromValue(propVal));
            }
        }
    }

    if (content) {
        const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch) {
            const fmText = fmMatch[1];
            for (const k of keys) {
                const keyRegex = new RegExp("^" + k + ":[ \\t]*(.*(?:\\r?\\n[ \\t]+-.*)*)", "im");
                const m = fmText.match(keyRegex);
                if (m && m[1]) {
                    addTargets(extractLinksFromValue(m[1]));
                }
            }
        }

        const lines = content.replace(/\r\n?/g, "\n").split("\n");
        const keyPattern = keys.join("|");
        const bracketRegex = new RegExp("\\[(?:" + keyPattern + ")::\\s*(.+?)\\](?=[^\\]]*$)", "i");
        const lineRegex = new RegExp("^\\s*(?:" + keyPattern + ")::\\s*(.+)$", "i");
        const boldRegex = new RegExp("\\*\\*(?:" + keyPattern + "):\\*\\*\\s*(.+)$", "i");

        for (const line of lines) {
            const bMatch = line.match(bracketRegex);
            if (bMatch) {
                addTargets(extractLinksFromValue(bMatch[1]));
            } else {
                const lMatch = line.match(lineRegex);
                if (lMatch) {
                    addTargets(extractLinksFromValue(lMatch[1]));
                }
            }
            const boldMatch = line.match(boldRegex);
            if (boldMatch) {
                addTargets(extractLinksFromValue(boldMatch[1]));
            }
        }
    }

    return result;
}

function extractUpLinks(frontmatter, content = "", customKeys = null) {
    const keys = (Array.isArray(customKeys) && customKeys.length > 0)
        ? customKeys
        : ["up", "parent", "parents", "mytags"];
    return extractLinksForKeys(frontmatter, keys, content);
}

function extractDownLinks(frontmatter, content = "", customKeys = null) {
    const keys = (Array.isArray(customKeys) && customKeys.length > 0)
        ? customKeys
        : ["down", "child", "childs", "children", "subtopics", "unterthemen"];
    return extractLinksForKeys(frontmatter, keys, content);
}

function extractRequiresLinks(frontmatter, content = "", customKeys = null) {
    const keys = (Array.isArray(customKeys) && customKeys.length > 0)
        ? customKeys
        : [
            "requires",
            "required",
            "requirements",
            "required_notes",
            "required notes",
            "required Notes",
            "Required Notes",
            "prerequisites",
            "prerequisite",
            "voraussetzungen",
            "voraussetzung",
            "benoetigt"
        ];
    return extractLinksForKeys(frontmatter, keys, content);
}

function extractRequiredByLinks(frontmatter, content = "") {
    return extractLinksForKeys(frontmatter, [
        "required_by",
        "required by",
        "requiredBy",
        "Required By",
        "benoetigt_von",
        "benötigt_von"
    ], content);
}

function extractParentLinks(frontmatter, cache, content = "") {
    return extractUpLinks(frontmatter, content);
}

function extractRequiredNotes(frontmatter, content = "") {
    return extractRequiresLinks(frontmatter, content);
}

function isChildOf(parentLinks, targetFile) {
    if (!parentLinks || parentLinks.length === 0 || !targetFile) return false;
    const base = targetFile.basename || "";
    const path = targetFile.path || "";
    const name = targetFile.name || "";

    for (let link of parentLinks) {
        link = String(link).trim();
        if (link.startsWith("[[") && link.endsWith("]]")) {
            link = link.slice(2, -2).trim();
        }
        if (link.includes("|")) link = link.split("|")[0].trim();
        if (link.includes("#")) link = link.split("#")[0].trim();

        if (
            link === base ||
            link === path ||
            link === name ||
            link.endsWith("/" + base) ||
            link.endsWith("/" + name)
        ) {
            return true;
        }

        const cleanLink = cleanTitle(link);
        const cleanBase = cleanTitle(base);
        if (cleanLink && cleanBase && cleanLink === cleanBase) {
            return true;
        }
    }
    return false;
}

function relevelMarkdownHeadings(body, baseLevel) {
    if (!body) return "";
    const lines = body.replace(/\r\n?/g, "\n").split("\n");
    const result = [];
    let inFence = false;

    for (const line of lines) {
        if (/^\s*(```|~~~)/.test(line)) {
            inFence = !inFence;
            result.push(line);
            continue;
        }

        if (!inFence) {
            const headingMatch = line.match(/^(\s*)(#{1,6})(\s+.*)$/);
            if (headingMatch) {
                const originalLevel = headingMatch[2].length;
                const newLevel = Math.min(6, baseLevel + originalLevel);
                result.push(`${headingMatch[1]}${"#".repeat(newLevel)}${headingMatch[3]}`);
                continue;
            }
        }

        result.push(line);
    }

    return result.join("\n");
}

function prefixFootnotesInNote(text, prefix) {
    if (!text) return "";
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    let inFence = false;
    const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_]/g, "_");

    return lines.map(line => {
        if (/^\s*(```|~~~)/.test(line)) {
            inFence = !inFence;
            return line;
        }
        if (inFence) return line;

        const defMatch = line.match(/^(\s*\[\^)([a-zA-Z0-9_\-\.]+?)(\]:.*)$/);
        if (defMatch) {
            return `${defMatch[1]}${cleanPrefix}_${defMatch[2]}${defMatch[3]}`;
        }

        return line.replace(/\[\^([a-zA-Z0-9_\-\.]+?)\]/g, (m, id) => `[^${cleanPrefix}_${id}]`);
    }).join("\n");
}

function renumberFootnotesAcrossDocument(text) {
    if (!text) return "";
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const oldToNew = new Map();
    let nextIndex = 1;

    let inFence = false;
    for (const line of lines) {
        if (/^\s*(```|~~~)/.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        const refRegex = /\[\^([a-zA-Z0-9_\-\.]+?)\]/g;
        let match;
        while ((match = refRegex.exec(line)) !== null) {
            const oldId = match[1];
            if (!oldToNew.has(oldId)) {
                oldToNew.set(oldId, String(nextIndex++));
            }
        }
    }

    if (oldToNew.size === 0) return text;

    inFence = false;
    const replacedLines = lines.map(line => {
        if (/^\s*(```|~~~)/.test(line)) {
            inFence = !inFence;
            return line;
        }
        if (inFence) return line;

        const defMatch = line.match(/^(\s*\[\^)([a-zA-Z0-9_\-\.]+?)(\]:.*)$/);
        if (defMatch && oldToNew.has(defMatch[2])) {
            return `${defMatch[1]}${oldToNew.get(defMatch[2])}${defMatch[3]}`;
        }

        return line.replace(/\[\^([a-zA-Z0-9_\-\.]+?)\]/g, (m, id) => {
            if (oldToNew.has(id)) {
                return `[^${oldToNew.get(id)}]`;
            }
            return m;
        });
    });

    return replacedLines.join("\n");
}

function hasStructuredInputSections(content) {
    if (!content) return false;
    const hasSummary = /^\s*#+\s+(?:Zusammenfassung|Summary)\b/im.test(content);
    const hasOutline = /^\s*#+\s+(?:Gliederung|Inhaltsverzeichnis|Oberthemen|Themen)\b/im.test(content);
    return hasSummary && hasOutline;
}

function parseStructuredInputNote(content, app) {
    if (!content) return null;
    const lines = content.replace(/\r\n?/g, "\n").split("\n");

    let summaryHeadingIdx = -1;
    let summaryHeadingLevel = 1;
    let outlineHeadingIdx = -1;
    let outlineHeadingLevel = 1;

    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*(```|~~~)/.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;

        const mSummary = line.match(/^\s*(#{1,6})\s+(?:Zusammenfassung|Summary)\b/i);
        if (mSummary && summaryHeadingIdx === -1) {
            summaryHeadingIdx = i;
            summaryHeadingLevel = mSummary[1].length;
            continue;
        }

        const mOutline = line.match(/^\s*(#{1,6})\s+(?:Gliederung|Inhaltsverzeichnis|Oberthemen|Themen)\b/i);
        if (mOutline && outlineHeadingIdx === -1) {
            outlineHeadingIdx = i;
            outlineHeadingLevel = mOutline[1].length;
            continue;
        }
    }

    if (summaryHeadingIdx === -1 && outlineHeadingIdx === -1) {
        return null;
    }

    let summaryText = "";
    if (summaryHeadingIdx !== -1) {
        const summaryLines = [];
        inFence = false;
        for (let i = summaryHeadingIdx + 1; i < lines.length; i++) {
            const line = lines[i];
            if (/^\s*(```|~~~)/.test(line)) {
                inFence = !inFence;
                summaryLines.push(line);
                continue;
            }
            if (!inFence) {
                const mHead = line.match(/^\s*(#{1,6})\s+(.*)$/);
                if (mHead) {
                    const level = mHead[1].length;
                    const title = mHead[2].trim();
                    if (/^(?:Gliederung|Inhaltsverzeichnis|Oberthemen|Themen)\b/i.test(title)) {
                        break;
                    }
                    if (level <= summaryHeadingLevel) {
                        break;
                    }
                }
            }
            summaryLines.push(line);
        }
        summaryText = summaryLines.join("\n").trim();
    }

    const rawOutlineItems = [];
    if (outlineHeadingIdx !== -1) {
        inFence = false;
        for (let i = outlineHeadingIdx + 1; i < lines.length; i++) {
            const line = lines[i];
            if (/^\s*(```|~~~)/.test(line)) {
                inFence = !inFence;
                continue;
            }
            if (!inFence) {
                const mHead = line.match(/^\s*(#{1,6})\s+(.*)$/);
                if (mHead) {
                    const level = mHead[1].length;
                    const title = mHead[2].trim();
                    if (/^(?:Zusammenfassung|Summary)\b/i.test(title)) {
                        break;
                    }
                    if (level <= outlineHeadingLevel) {
                        break;
                    }
                }
            }

            if (line.trim().length === 0) continue;

            const indentMatch = line.match(/^(\s*)/);
            const indentStr = indentMatch ? indentMatch[1] : "";
            const indentLevel = Math.floor(indentStr.replace(/\t/g, "  ").length / 2);

            const wikiMatches = [...line.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)];
            if (wikiMatches.length > 0) {
                for (const wm of wikiMatches) {
                    const noteName = wm[1].trim();
                    if (noteName) {
                        rawOutlineItems.push({ name: noteName, indentLevel });
                    }
                }
            } else {
                const itemMatch = line.match(/^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+(.+)$/);
                const candidateName = itemMatch ? itemMatch[1].trim() : line.trim();
                const cleanCandidate = cleanTitle(candidateName);
                if (cleanCandidate && !cleanCandidate.startsWith("#")) {
                    rawOutlineItems.push({ name: cleanCandidate, indentLevel });
                }
            }
        }
    }

    const allFiles = app?.vault?.getMarkdownFiles ? app.vault.getMarkdownFiles() : [];
    const resolvedOberthemen = [];
    const resolvedItems = [];

    for (const item of rawOutlineItems) {
        let file = null;
        if (app?.metadataCache?.getFirstLinkpathDest) {
            file = app.metadataCache.getFirstLinkpathDest(item.name, "");
        }
        if (!file && allFiles.length > 0) {
            file = allFiles.find(f =>
                f.basename === item.name ||
                f.path === item.name ||
                f.name === item.name ||
                f.path.endsWith("/" + item.name) ||
                f.path.endsWith("/" + item.name + ".md")
            ) || null;
        }

        if (file) {
            if (!resolvedOberthemen.some(f => f.path === file.path)) {
                resolvedOberthemen.push(file);
            }
            resolvedItems.push({ file, indentLevel: item.indentLevel });
        }
    }

    return {
        summary: summaryText,
        oberthemenFiles: resolvedOberthemen,
        outlineItems: resolvedItems
    };
}

function buildExplicitParentToChildrenMap(outlineItems) {
    const explicitMap = new Map();
    if (!outlineItems || outlineItems.length === 0) return explicitMap;

    const stack = [];

    for (const item of outlineItems) {
        while (stack.length > 0 && stack[stack.length - 1].indentLevel >= item.indentLevel) {
            stack.pop();
        }

        if (stack.length > 0) {
            const parent = stack[stack.length - 1].file;
            if (!explicitMap.has(parent.path)) {
                explicitMap.set(parent.path, []);
            }
            const children = explicitMap.get(parent.path);
            if (!children.some(f => f.path === item.file.path)) {
                children.push(item.file);
            }
        }

        stack.push(item);
    }

    return explicitMap;
}

function getRootFilesFromOutline(outlineItems) {
    if (!outlineItems || outlineItems.length === 0) return [];
    let minIndent = Infinity;
    for (const it of outlineItems) {
        if (it.indentLevel < minIndent) minIndent = it.indentLevel;
    }
    const roots = [];
    for (const it of outlineItems) {
        if (it.indentLevel === minIndent && !roots.some(f => f.path === it.file.path)) {
            roots.push(it.file);
        }
    }
    return roots;
}

function renumberTree(roots, startIndex = 1) {
    function applyNumbering(node, numbering, level) {
        node.level = level;
        node.numbering = numbering.includes(".") ? numbering : `${numbering}.`;
        node.anchorId = slugifyAnchor(`sec-${numbering}-${node.title}`);
        if (Array.isArray(node.children)) {
            let childIdx = 1;
            for (const child of node.children) {
                applyNumbering(child, `${numbering}.${childIdx}`, level + 1);
                childIdx++;
            }
        }
    }

    let rootIdx = startIndex;
    for (const root of roots) {
        applyNumbering(root, `${rootIdx}`, 1);
        rootIdx++;
    }
}

async function buildTopicTree(oberthemenFiles, app, outlineItems = [], options = {}) {
    const allFiles = app.vault.getMarkdownFiles();
    const metadataCache = app.metadataCache;
    const maxDepth = (options.maxDepth !== undefined && options.maxDepth !== null && Number(options.maxDepth) > 0)
        ? Number(options.maxDepth)
        : Infinity;

    const fileDataMap = new Map();
    for (const file of allFiles) {
        const cache = metadataCache.getFileCache(file);
        const frontmatter = cache?.frontmatter || null;
        let fileContent = "";
        try {
            fileContent = typeof app.vault.cachedRead === "function"
                ? await app.vault.cachedRead(file)
                : await app.vault.read(file);
        } catch (_) {
            fileContent = "";
        }
        const upLinks = extractUpLinks(frontmatter, fileContent, options.upFields);
        const downLinks = extractDownLinks(frontmatter, fileContent, options.downFields);
        const requiresLinks = extractRequiresLinks(frontmatter, fileContent, options.requiresFields);
        const requiredByLinks = extractRequiredByLinks(frontmatter, fileContent);

        fileDataMap.set(file.path, {
            file,
            cache,
            frontmatter,
            content: fileContent,
            upLinks,
            downLinks,
            requiresLinks,
            requiredByLinks,
            requiredNotes: [...requiresLinks]
        });
    }

    for (const [aPath, aData] of fileDataMap.entries()) {
        if (aData.requiredByLinks && aData.requiredByLinks.length > 0) {
            for (const [bPath, bData] of fileDataMap.entries()) {
                if (aPath === bPath) continue;
                if (isChildOf(aData.requiredByLinks, bData.file)) {
                    const reqName = aData.file.basename;
                    if (!bData.requiredNotes.includes(reqName) && !bData.requiredNotes.includes(`[[${reqName}]]`)) {
                        bData.requiredNotes.push(reqName);
                    }
                }
            }
        }
    }

    const metadataParentToChildren = new Map();
    for (const [childPath, childData] of fileDataMap.entries()) {
        for (const [parentPath, parentData] of fileDataMap.entries()) {
            if (childPath === parentPath) continue;

            const childPointsUp = isChildOf(childData.upLinks, parentData.file);
            const parentPointsDown = isChildOf(parentData.downLinks, childData.file);

            if (childPointsUp || parentPointsDown) {
                if (!metadataParentToChildren.has(parentPath)) {
                    metadataParentToChildren.set(parentPath, []);
                }
                const children = metadataParentToChildren.get(parentPath);
                if (!children.some(f => f.path === childData.file.path)) {
                    children.push(childData.file);
                }
            }
        }
    }

    const explicitParentToChildren = buildExplicitParentToChildrenMap(outlineItems);

    // Global map of already-rendered primary nodes (file.path -> node) to eliminate redundancies across branches
    const seenPrimaryNodes = new Map();
    const primaryNodesInOrder = [];

    function buildNode(file, level, numbering, parentPathList = []) {
        if (parentPathList.includes(file.path)) {
            return null;
        }

        const data = fileDataMap.get(file.path);
        const rawTitle = file.basename;
        const cleanName = cleanTitle(rawTitle);
        const anchorId = slugifyAnchor(`sec-${numbering}-${cleanName}`);

        // If this note was already rendered in another branch, emit only a lightweight cross-reference node
        if (seenPrimaryNodes.has(file.path)) {
            return {
                file,
                title: cleanName,
                rawTitle,
                level,
                numbering: numbering.includes(".") ? numbering : `${numbering}.`,
                anchorId,
                isCrossReference: true,
                refTarget: seenPrimaryNodes.get(file.path),
                requiredNotes: [],
                content: "",
                children: []
            };
        }

        const node = {
            file,
            title: cleanName,
            rawTitle,
            level,
            numbering: numbering.includes(".") ? numbering : `${numbering}.`,
            anchorId,
            isCrossReference: false,
            requiredNotes: data?.requiredNotes || [],
            content: data?.content || "",
            children: []
        };

        seenPrimaryNodes.set(file.path, node);
        primaryNodesInOrder.push(node);

        // Stop descending once maxDepth is reached
        if (level >= maxDepth) {
            return node;
        }

        const explicitChildFiles = explicitParentToChildren.get(file.path) || [];
        const metaChildFiles = metadataParentToChildren.get(file.path) || [];

        const childFiles = [...explicitChildFiles];
        for (const mf of metaChildFiles) {
            if (!childFiles.some(f => f.path === mf.path)) {
                childFiles.push(mf);
            }
        }

        const content = data?.content || "";
        childFiles.sort((a, b) => {
            const isExplicitA = explicitChildFiles.some(f => f.path === a.path);
            const isExplicitB = explicitChildFiles.some(f => f.path === b.path);
            if (isExplicitA && isExplicitB) {
                return explicitChildFiles.indexOf(a) - explicitChildFiles.indexOf(b);
            }
            if (isExplicitA) return -1;
            if (isExplicitB) return 1;

            const idxA = content.indexOf(`[[${a.basename}`);
            const idxB = content.indexOf(`[[${b.basename}`);
            if (idxA !== -1 && idxB !== -1) return idxA - idxB;
            if (idxA !== -1) return -1;
            if (idxB !== -1) return 1;

            const timeA = a.stat?.ctime || 0;
            const timeB = b.stat?.ctime || 0;
            if (timeA !== timeB) return timeA - timeB;

            return a.basename.localeCompare(b.basename, "de", { sensitivity: "base" });
        });

        const currentPathList = [...parentPathList, file.path];
        let childIndex = 1;

        for (const childFile of childFiles) {
            if (currentPathList.includes(childFile.path)) continue;
            const childNumbering = `${numbering}.${childIndex}`;
            const childNode = buildNode(childFile, level + 1, childNumbering, currentPathList);
            if (childNode) {
                node.children.push(childNode);
                childIndex++;
            }
        }

        return node;
    }

    const roots = [];
    const rootFiles = (outlineItems && outlineItems.length > 0)
        ? getRootFilesFromOutline(outlineItems)
        : oberthemenFiles;

    const filesToProcess = (rootFiles && rootFiles.length > 0) ? rootFiles : oberthemenFiles;

    let rootIndex = 1;
    for (const rootFile of filesToProcess) {
        const rootNode = buildNode(rootFile, 1, `${rootIndex}`, []);
        if (rootNode) {
            roots.push(rootNode);
            rootIndex++;
        }
    }

    // Collect direct `requires` (depth 1 only) from all primary nodes that are NOT already in the main tree
    if (options.includeRequiresSection !== false) {
        const externalRequiresFiles = [];
        const seenReqPaths = new Set();

        const resolveReqToFile = (reqStr) => {
            if (!reqStr) return null;
            for (const [, fData] of fileDataMap.entries()) {
                if (isChildOf([reqStr], fData.file)) {
                    return fData.file;
                }
            }
            return null;
        };

        for (const primaryNode of primaryNodesInOrder) {
            for (const reqStr of (primaryNode.requiredNotes || [])) {
                const resolvedFile = resolveReqToFile(reqStr);
                if (!resolvedFile) continue;
                if (seenPrimaryNodes.has(resolvedFile.path)) continue;
                if (seenReqPaths.has(resolvedFile.path)) continue;
                seenReqPaths.add(resolvedFile.path);
                externalRequiresFiles.push(resolvedFile);
            }
        }

        if (externalRequiresFiles.length > 0) {
            const reqSectionTitle = options.requiresTitle || "Grundlagen & Voraussetzungen";
            const reqChildren = externalRequiresFiles.map((reqFile, idx) => {
                const reqData = fileDataMap.get(reqFile.path);
                const reqClean = cleanTitle(reqFile.basename);
                return {
                    file: reqFile,
                    title: reqClean,
                    rawTitle: reqFile.basename,
                    level: 2,
                    numbering: `1.${idx + 1}`,
                    anchorId: slugifyAnchor(`sec-1.${idx + 1}-${reqClean}`),
                    isCrossReference: false,
                    isRequiresItem: true,
                    requiredNotes: [],
                    content: reqData?.content || "",
                    children: []
                };
            });

            const requiresChapter = {
                file: null,
                title: reqSectionTitle,
                rawTitle: reqSectionTitle,
                level: 1,
                numbering: "1.",
                anchorId: slugifyAnchor(`sec-1-${reqSectionTitle}`),
                isVirtualSection: true,
                isRequiresSection: true,
                isCrossReference: false,
                requiredNotes: [],
                content: "",
                children: reqChildren
            };

            // Prepend requires chapter as Chapter 1 and renumber all main chapters starting at 2
            const fullTree = [requiresChapter, ...roots];
            renumberTree(fullTree, 1);
            return fullTree;
        }
    }

    return roots;
}

function formatInternalHeadingLink(headingText, displayLabel = null) {
    const cleanHeading = String(headingText || "")
        .replace(/[#|\[\]]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const label = String(displayLabel || cleanHeading).trim();
    return `[[#${cleanHeading}|${label}]]`;
}

function generateClickableGliederung(tree, options = {}) {
    const lines = [];

    function traverse(node, depth) {
        const indent = "  ".repeat(depth);

        if (node.isCrossReference && node.refTarget) {
            const targetLabel = `${node.refTarget.numbering} ${node.refTarget.title}`;
            const targetLink = formatInternalHeadingLink(targetLabel);
            lines.push(`${indent}- ${node.numbering} ${node.title} *(→ siehe ${targetLink})*`);
            return;
        }

        const label = `${node.numbering} ${node.title}`;
        const headingLink = formatInternalHeadingLink(label);

        let reqString = "";
        if (node.requiredNotes && node.requiredNotes.length > 0 && !options.hideInlineRequires) {
            const reqFormatted = node.requiredNotes
                .map(r => (r.startsWith("[[") ? r : `[[${r}]]`))
                .join(", ");
            reqString = ` (${reqFormatted})`;
        }

        lines.push(`${indent}- ${headingLink}${reqString}`);

        for (const child of (node.children || [])) {
            traverse(child, depth + 1);
        }
    }

    for (const root of tree) {
        traverse(root, 0);
    }

    if (options.includeSourcesEntry) {
        const srcTitle = options.sourcesTitle || "Quellen";
        lines.push(`- ${formatInternalHeadingLink(srcTitle)}`);
    }

    return lines.join("\n");
}

function compileDocument({ summary, tree, options = {} }) {
    const summaryTitle = options.summaryTitle || "Zusammenfassung";
    const tocTitle = options.tocTitle || "Gliederung";
    const sourcesTitle = options.sourcesTitle || "Quellen";
    const sourcesHeadings = parseSourcesHeadings(options.sourcesHeadings);
    const excludedHeadings = parseHeadingList(options.excludedHeadings, []);
    const nonVirtualRoots = tree.filter(r => !r.isVirtualSection);
    const titleRoots = nonVirtualRoots.length > 0 ? nonVirtualRoots : tree;
    const docTitle = options.docTitle || (titleRoots.length > 0 ? titleRoots.map(r => r.title).join(" & ") : "Themenübersicht");

    // Index all primary nodes in the book so `Voraussetzungen:` callouts can link directly to their chapter anchor
    const primaryNodeLookup = new Map();
    function indexPrimaryNodes(nodes) {
        for (const n of (nodes || [])) {
            if (!n.isCrossReference && !n.isVirtualSection) {
                const keys = [
                    n.rawTitle,
                    n.title,
                    n.file?.basename,
                    n.file?.path
                ].filter(Boolean);
                for (const k of keys) {
                    const low = String(k).trim().toLowerCase();
                    if (!primaryNodeLookup.has(low)) {
                        primaryNodeLookup.set(low, n);
                    }
                    const cleaned = cleanTitle(k).toLowerCase();
                    if (cleaned && !primaryNodeLookup.has(cleaned)) {
                        primaryNodeLookup.set(cleaned, n);
                    }
                }
            }
            indexPrimaryNodes(n.children);
        }
    }
    indexPrimaryNodes(tree);

    const hasRequiresChapter = tree.some(r => r.isRequiresSection);

    const chapterParts = [];
    const collectedGeneralSources = [];
    const seenGeneralSources = new Set();
    const collectedFootnoteDefs = [];

    function renderNodeContent(node) {
        const headingLevel = Math.min(6, Math.max(1, node.level));
        const headingPrefix = "#".repeat(headingLevel);

        const sectionHeading = `${headingPrefix} ${node.numbering} ${node.title}`;
        chapterParts.push(sectionHeading + "\n");

        if (node.isCrossReference && node.refTarget) {
            const targetLabel = `${node.refTarget.numbering} ${node.refTarget.title}`;
            chapterParts.push(`→ *Siehe Abschnitt ${formatInternalHeadingLink(targetLabel)}.*\n\n`);
            return;
        }

        if (node.requiredNotes && node.requiredNotes.length > 0) {
            const reqFormatted = node.requiredNotes.map(r => {
                const rawName = String(r).replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim();
                const targetNode = primaryNodeLookup.get(rawName.toLowerCase()) ||
                                   primaryNodeLookup.get(cleanTitle(rawName).toLowerCase());
                if (targetNode) {
                    const targetLabel = `${targetNode.numbering} ${targetNode.title}`;
                    return formatInternalHeadingLink(targetLabel);
                }
                return r.startsWith("[[") ? r : `[[${r}]]`;
            }).join(", ");
            chapterParts.push(`> [!note] Voraussetzungen: ${reqFormatted}\n`);
        }

        if (!node.isVirtualSection) {
            let body = deleteMetadataInString(node.content);
            body = stripUnterthemenSection(body);
            if (excludedHeadings.length > 0) {
                body = stripExcludedHeadingSections(body, excludedHeadings);
            }
            if (body.trim().length > 0) {
                body = prefixFootnotesInNote(body, node.anchorId);
                const extracted = extractAndStripSourcesAndFootnotes(body, sourcesHeadings);

                for (const srcLine of extracted.generalSources) {
                    const normKey = srcLine.toLowerCase();
                    if (!seenGeneralSources.has(normKey)) {
                        seenGeneralSources.add(normKey);
                        collectedGeneralSources.push(srcLine);
                    }
                }
                for (const fnDef of extracted.footnoteDefs) {
                    collectedFootnoteDefs.push(fnDef);
                }

                if (extracted.body.length > 0) {
                    const releveled = relevelMarkdownHeadings(extracted.body, headingLevel);
                    chapterParts.push(releveled + "\n");
                }
            }
        }

        chapterParts.push("\n");

        for (const child of (node.children || [])) {
            renderNodeContent(child);
        }
    }

    for (const root of tree) {
        renderNodeContent(root);
    }

    const hasEndSources = collectedGeneralSources.length > 0 || collectedFootnoteDefs.length > 0;

    const parts = [];
    parts.push("---");
    parts.push(`title: "${docTitle.replace(/"/g, '\\"')}"`);
    parts.push(`date: "${new Date().toISOString().slice(0, 10)}"`);
    parts.push("tags:\n  - themenbuch");
    parts.push("---\n");

    parts.push(`# ${docTitle}\n`);

    if (summary && summary.trim().length > 0) {
        parts.push(`## ${summaryTitle}\n`);
        parts.push(summary.trim() + "\n");
        parts.push("\n---\n");
    }

    parts.push(`## ${tocTitle}\n`);
    const gliederung = generateClickableGliederung(tree, {
        hideInlineRequires: hasRequiresChapter,
        includeSourcesEntry: hasEndSources,
        sourcesTitle
    });
    parts.push(gliederung + "\n");
    parts.push("\n---\n");

    parts.push(chapterParts.join("\n"));

    if (hasEndSources) {
        parts.push("---\n");
        parts.push(`# ${sourcesTitle}\n`);
        if (collectedGeneralSources.length > 0) {
            parts.push(collectedGeneralSources.join("\n") + "\n");
        }
        if (collectedFootnoteDefs.length > 0) {
            parts.push(collectedFootnoteDefs.join("\n") + "\n");
        }
    }

    const fullText = parts.join("\n");
    return renumberFootnotesAcrossDocument(fullText);
}

function notify(msg) {
    if (typeof Notice !== "undefined") {
        new Notice(msg);
    }
}

function createPdfFromTopics(tp, options = {}) {
    const promise = (async () => {
        const app = tp.app || (typeof window !== "undefined" ? window.app : null);
        if (!app || !app.vault) return "";

        const allNotes = app.vault.getMarkdownFiles().sort((a, b) =>
            a.basename.localeCompare(b.basename, "de", { sensitivity: "base" })
        );
        const activeFile = tp.config?.target_file ?? (app.workspace?.getActiveFile ? app.workspace.getActiveFile() : null);

        let summaryText = "";
        let selectedOberthemen = [];
        let outlineItems = [];
        let inputNoteFile = null;

        if (options.inputNote || options.sourceFile) {
            const candidate = options.inputNote || options.sourceFile;
            inputNoteFile = typeof candidate === "string"
                ? app.vault.getAbstractFileByPath(candidate) || allNotes.find(f => f.basename === candidate)
                : candidate;
            if (inputNoteFile) {
                const content = await app.vault.read(inputNoteFile);
                const parsed = parseStructuredInputNote(content, app);
                if (parsed) {
                    summaryText = parsed.summary;
                    selectedOberthemen = parsed.oberthemenFiles;
                    outlineItems = parsed.outlineItems;
                }
            }
        }

        if (!inputNoteFile && activeFile) {
            try {
                const activeContent = await app.vault.read(activeFile);
                if (hasStructuredInputSections(activeContent)) {
                    let useActive = true;
                    if (!options.skipPrompt && tp.system) {
                        const confirmChoices = [
                            `Aktive Notiz '${activeFile.basename}' als Eingabe verwenden [Standard]`,
                            "Andere Notizen manuell auswählen...",
                            "Vorgang abbrechen"
                        ];
                        const confirmValues = ["USE_ACTIVE", "MANUAL", "CANCEL"];
                        const chosen = await tp.system.suggester(
                            confirmChoices,
                            confirmValues,
                            false,
                            `Eingabe-Struktur (# Zusammenfassung & # Gliederung) in '${activeFile.basename}' erkannt:`
                        );

                        if (chosen === "CANCEL" || chosen === undefined || chosen === null) {
                            notify("Abgebrochen: Vorgang abgebrochen.");
                            return "";
                        }
                        useActive = (chosen === "USE_ACTIVE");
                    }

                    if (useActive) {
                        const parsed = parseStructuredInputNote(activeContent, app);
                        if (parsed) {
                            summaryText = parsed.summary;
                            selectedOberthemen = parsed.oberthemenFiles;
                            outlineItems = parsed.outlineItems;
                            inputNoteFile = activeFile;
                        }
                    }
                }
            } catch (_) {}
        }

        // 1. Summary input
        if (!summaryText && typeof options.summary === "string") {
            summaryText = options.summary;
        } else if (!summaryText && options.summary && typeof options.summary === "object") {
            summaryText = await app.vault.read(options.summary);
        }

        if (!summaryText && selectedOberthemen.length === 0 && !options.skipSummaryPrompt && tp.system) {
            const summaryChoices = [
                "Notiz mit '# Zusammenfassung' & '# Gliederung' laden...",
                "Zusammenfassung aus bestehender Notiz laden...",
                "Zusammenfassung manuell eingeben...",
                activeFile ? `Aktive Notiz als Zusammenfassung: ${activeFile.basename}` : null,
                "Ohne Zusammenfassung fortfahren",
                "Vorgang abbrechen"
            ].filter(Boolean);

            const summaryValues = [
                "INPUT_NOTE",
                "NOTE",
                "INPUT",
                activeFile ? "ACTIVE" : null,
                "SKIP",
                "CANCEL"
            ].filter(Boolean);

            const chosenSummaryMode = await tp.system.suggester(
                summaryChoices,
                summaryValues,
                false,
                "Wie möchtest du die Eingaben bereitstellen?"
            );

            if (chosenSummaryMode === "CANCEL" || chosenSummaryMode === undefined || chosenSummaryMode === null) {
                notify("Abgebrochen: Vorgang abgebrochen.");
                return "";
            }

            if (chosenSummaryMode === "INPUT_NOTE") {
                const noteChoices = allNotes.map(n => n.basename);
                const chosenNote = await tp.system.suggester(
                    noteChoices,
                    allNotes,
                    false,
                    "Wähle die Notiz aus, die '# Zusammenfassung' und '# Gliederung' enthält:"
                );
                if (!chosenNote) {
                    notify("Abgebrochen: Keine Notiz gewählt.");
                    return "";
                }
                const content = await app.vault.read(chosenNote);
                const parsed = parseStructuredInputNote(content, app);
                if (parsed) {
                    summaryText = parsed.summary;
                    selectedOberthemen = parsed.oberthemenFiles;
                    outlineItems = parsed.outlineItems;
                    inputNoteFile = chosenNote;
                } else {
                    notify("Keine Abschnitte '# Zusammenfassung' oder '# Gliederung' in dieser Notiz gefunden.");
                }
            } else if (chosenSummaryMode === "NOTE") {
                const noteChoices = allNotes.map(n => n.basename);
                const chosenNote = await tp.system.suggester(
                    noteChoices,
                    allNotes,
                    false,
                    "Wähle die Notiz aus, die als Zusammenfassung dienen soll:"
                );
                if (!chosenNote) {
                    notify("Abgebrochen: Keine Zusammenfassungs-Notiz gewählt.");
                    return "";
                }
                const rawContent = await app.vault.read(chosenNote);
                summaryText = deleteMetadataInString(rawContent);
            } else if (chosenSummaryMode === "INPUT") {
                const inputPrompt = await tp.system.prompt("Gib hier die Zusammenfassung ein (oder füge sie ein):", "", false, true);
                if (inputPrompt === undefined || inputPrompt === null) {
                    notify("Abgebrochen: Keine Eingabe erfolgt.");
                    return "";
                }
                summaryText = inputPrompt;
            } else if (chosenSummaryMode === "ACTIVE" && activeFile) {
                const rawContent = await app.vault.read(activeFile);
                summaryText = deleteMetadataInString(rawContent);
            }
        }

        // 2. Overarching topic notes
        if (selectedOberthemen.length === 0 && Array.isArray(options.oberthemenNotes) && options.oberthemenNotes.length > 0) {
            for (const item of options.oberthemenNotes) {
                if (typeof item === "string") {
                    const found = app.vault.getAbstractFileByPath(item) ||
                                  allNotes.find(f => f.basename === item);
                    if (found) selectedOberthemen.push(found);
                } else if (item && item.path) {
                    selectedOberthemen.push(item);
                }
            }
        }

        if (selectedOberthemen.length === 0 && tp.system) {
            while (true) {
                const isFirst = selectedOberthemen.length === 0;
                const choices = [];
                const values = [];

                if (!isFirst) {
                    choices.push(`Auswahl abschließen (${selectedOberthemen.length} Oberthema/Oberthemen gewählt)`);
                    values.push("__DONE__");
                }

                if (activeFile && !selectedOberthemen.some(f => f.path === activeFile.path)) {
                    choices.push(`Aktive Notiz hinzufügen: ${activeFile.basename}`);
                    values.push(activeFile);
                }

                choices.push("Vorgang abbrechen");
                values.push("__CANCEL__");

                for (const note of allNotes) {
                    if (!selectedOberthemen.some(sel => sel.path === note.path)) {
                        choices.push(note.basename);
                        values.push(note);
                    }
                }

                const promptMsg = isFirst
                    ? "Wähle das 1. Oberthema (Oberthemen-Notiz):"
                    : "Oberthema hinzugefügt. Weiteres Oberthema wählen oder abschließen:";

                const chosen = await tp.system.suggester(choices, values, false, promptMsg);

                if (chosen === "__CANCEL__" || chosen === undefined || chosen === null) {
                    if (isFirst) {
                        notify("Abgebrochen: Keine Oberthemen-Notiz ausgewählt.");
                        return "";
                    }
                    break;
                }

                if (chosen === "__DONE__") {
                    break;
                }

                selectedOberthemen.push(chosen);
            }
        }

        if (selectedOberthemen.length === 0) {
            notify("Keine Oberthemen ausgewählt. Vorgang beendet.");
            return "";
        }

        // 2b. Configurable maximum depth (direction is always downward)
        let maxDepth = (options.maxDepth !== undefined && options.maxDepth !== null)
            ? Number(options.maxDepth)
            : Infinity;

        if (options.maxDepth === undefined && !options.skipPrompt && tp.system) {
            const depthChoices = [
                "Unbegrenzt (alle Ebenen) [Standard]",
                "Tiefe 1 (nur gewählte Notizen)",
                "Tiefe 2 (gewählte Notizen + direkte Unterthemen)",
                "Tiefe 3",
                "Tiefe 4",
                "Tiefe 5",
                "Eigene Tiefe eingeben...",
                "Vorgang abbrechen"
            ];
            const depthValues = [Infinity, 1, 2, 3, 4, 5, "CUSTOM", "CANCEL"];
            const chosenDepth = await tp.system.suggester(
                depthChoices,
                depthValues,
                false,
                "Wie tief soll die Hierarchie nach unten traversiert werden?"
            );
            if (chosenDepth === "CANCEL" || chosenDepth === undefined || chosenDepth === null) {
                notify("Abgebrochen: Vorgang abgebrochen.");
                return "";
            }
            if (chosenDepth === "CUSTOM") {
                const customInput = await tp.system.prompt("Maximale Tiefe (Zahl >= 1, leer = unbegrenzt):", "");
                if (customInput === null) {
                    notify("Abgebrochen: Vorgang abgebrochen.");
                    return "";
                }
                const parsedDepth = parseInt(String(customInput).trim(), 10);
                maxDepth = (!Number.isNaN(parsedDepth) && parsedDepth >= 1) ? parsedDepth : Infinity;
            } else {
                maxDepth = chosenDepth;
            }
        }

        notify(`Erstelle Themen-Übersichtsnotiz für ${selectedOberthemen.length} Oberthema/Oberthemen...`);

        // 3. Build deduplicated hierarchy (incl. external direct `requires` chapter) & compile book note
        const topicTree = await buildTopicTree(selectedOberthemen, app, outlineItems, {
            maxDepth,
            includeRequiresSection: options.includeRequiresSection !== false,
            requiresTitle: options.requiresTitle,
            upFields: options.upFields,
            downFields: options.downFields,
            requiresFields: options.requiresFields
        });

        const docTitle = options.docTitle || (inputNoteFile ? cleanTitle(inputNoteFile.basename) : undefined);
        const compiledDoc = compileDocument({
            summary: summaryText,
            tree: topicTree,
            options: { ...options, docTitle }
        });

        const referenceFile = inputNoteFile || selectedOberthemen[0];
        // Default to Vault root folder ("") unless an explicit targetFolder is provided
        let targetFolder = typeof options.targetFolder === "string" ? options.targetFolder : "";
        if (targetFolder === "/") targetFolder = "";
        targetFolder = targetFolder.replace(/^\/+|\/+$/g, "");

        if (targetFolder && !app.vault.getAbstractFileByPath(targetFolder) && typeof app.vault.createFolder === "function") {
            await app.vault.createFolder(targetFolder);
        }

        const timestamp = (typeof window !== "undefined" && window.moment)
            ? window.moment().format("YYYYMMDDHHmm")
            : (tp.date ? tp.date.now("YYYYMMDDHHmm") : "");

        const baseTitle = cleanTitle(referenceFile.basename);
        let outFileName = options.fileName || `Themenbuch - ${baseTitle}`;
        if (timestamp && !options.fileName) {
            outFileName += ` (${timestamp})`;
        }
        const outFilePath = targetFolder ? `${targetFolder}/${outFileName}.md` : `${outFileName}.md`;

        let createdFile = null;
        try {
            const existing = app.vault.getAbstractFileByPath(outFilePath);
            if (existing) {
                await app.vault.modify(existing, compiledDoc);
                createdFile = existing;
            } else {
                createdFile = await app.vault.create(outFilePath, compiledDoc);
            }
        } catch (err) {
            console.error("Fehler beim Erstellen der Themen-Übersichtsnotiz:", err);
            notify(`Fehler beim Erstellen der Datei: ${err.message}`);
            return "";
        }

        // 4. Open generated Markdown note (no PDF export dialog)
        if (createdFile && app.workspace?.getLeaf) {
            const leaf = app.workspace.getLeaf(false);
            if (leaf && typeof leaf.openFile === "function") {
                await leaf.openFile(createdFile);
            }
        }
        notify(`Themen-Übersichtsnotiz '${outFileName}.md' erstellt.`);

        return {
            createdFile,
            filePath: outFilePath,
            tree: topicTree,
            compiledContent: compiledDoc,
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

module.exports = createPdfFromTopics;
module.exports.cleanTitle = cleanTitle;
module.exports.deleteMetadataInString = deleteMetadataInString;
module.exports.stripUnterthemenSection = stripUnterthemenSection;
module.exports.slugifyAnchor = slugifyAnchor;
module.exports.extractRequiredNotes = extractRequiredNotes;
module.exports.extractParentLinks = extractParentLinks;
module.exports.isChildOf = isChildOf;
module.exports.relevelMarkdownHeadings = relevelMarkdownHeadings;
module.exports.prefixFootnotesInNote = prefixFootnotesInNote;
module.exports.renumberFootnotesAcrossDocument = renumberFootnotesAcrossDocument;
module.exports.hasStructuredInputSections = hasStructuredInputSections;
module.exports.parseStructuredInputNote = parseStructuredInputNote;
module.exports.buildExplicitParentToChildrenMap = buildExplicitParentToChildrenMap;
module.exports.getRootFilesFromOutline = getRootFilesFromOutline;
module.exports.buildTopicTree = buildTopicTree;
module.exports.generateClickableGliederung = generateClickableGliederung;
module.exports.compileDocument = compileDocument;
module.exports.extractUpLinks = extractUpLinks;
module.exports.extractDownLinks = extractDownLinks;
module.exports.extractRequiresLinks = extractRequiresLinks;
module.exports.extractRequiredByLinks = extractRequiredByLinks;
module.exports.extractAndStripSourcesAndFootnotes = extractAndStripSourcesAndFootnotes;
module.exports.stripExcludedHeadingSections = stripExcludedHeadingSections;
module.exports.renumberTree = renumberTree;
