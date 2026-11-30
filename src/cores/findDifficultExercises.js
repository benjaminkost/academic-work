/**
 * Core Module: findDifficultExercises
 *
 * Scans all notes tagged with a configurable exercise note tag (default: `#aufgaben`)
 * for sub-tasks/headings/notes marked with a configurable marker tag (default: `#schwer`).
 *
 * Supports user-defined filtering by:
 *  - Referenced links (in YAML frontmatter AND note body, optionally scoped to sub-task level)
 *  - Tags (AND-combined, supports `-tag` negation)
 *  - On-the-fly overrides of the exercise note tag & marker tag in the filter modal
 *
 * Generates a structured review note referencing each matching exercise note and listing
 * all marked sub-tasks as checkable checkboxes (`- [ ] [[Note#Heading|Heading – sub-task]]`).
 */

const findCalloutsMod = require("./findQuestionCallouts.js");

function normalizeTagName(raw) {
    if (!raw || typeof raw !== "string") return "";
    return raw.trim().replace(/^#+/, "").replace(/[\[\]"']/g, "").trim();
}

function stripTimestampPrefix(title) {
    if (!title || typeof title !== "string") return "";
    return title.replace(/^\d{8,14}\s*-\s*/, "").trim();
}

function tagMatchesFilter(candidateTag, filterTag) {
    const c = normalizeTagName(candidateTag).toLowerCase();
    const f = normalizeTagName(filterTag).toLowerCase();
    if (!c || !f) return false;
    return c === f || c.startsWith(f + "/");
}

function extractWikilinksFromText(text) {
    if (!text || typeof text !== "string") return [];
    const out = [];
    const seen = new Set();
    const re = /\[\[([^\]]+)\]\]/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const inner = m[1].trim();
        if (!inner) continue;
        const [targetPart, aliasPart] = inner.split("|");
        const target = (targetPart || "").split("#")[0].trim().replace(/\.md$/i, "");
        const alias = (aliasPart || "").trim();
        const base = target.split("/").pop() || target;
        const cleanBase = stripTimestampPrefix(base) || base;
        const display = alias || cleanBase || target;
        const key = target.toLowerCase();
        if (!target || seen.has(key)) continue;
        seen.add(key);
        out.push({
            target,
            base,
            cleanBase,
            alias,
            display,
            tokensLower: Array.from(new Set([target, base, cleanBase, alias].filter(Boolean).map(s => s.toLowerCase())))
        });
    }
    return out;
}

function extractFrontmatterLinks(fileCache, content) {
    const out = [];
    const seen = new Set();
    const addLink = (rawLink, rawAlias = "") => {
        const clean = String(rawLink || "").split("#")[0].trim().replace(/\.md$/i, "");
        if (!clean) return;
        const base = clean.split("/").pop() || clean;
        const cleanBase = stripTimestampPrefix(base) || base;
        const alias = String(rawAlias || "").trim();
        const key = clean.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push({
            target: clean,
            base,
            cleanBase,
            alias,
            display: alias || cleanBase || clean,
            tokensLower: Array.from(new Set([clean, base, cleanBase, alias].filter(Boolean).map(s => s.toLowerCase())))
        });
    };

    if (Array.isArray(fileCache?.frontmatterLinks)) {
        for (const fl of fileCache.frontmatterLinks) {
            addLink(fl.link, fl.displayText || "");
        }
    }

    if (fileCache?.frontmatter && typeof fileCache.frontmatter === "object") {
        const walk = (val) => {
            if (!val) return;
            if (typeof val === "string") {
                for (const wl of extractWikilinksFromText(val)) {
                    addLink(wl.target, wl.alias);
                }
            } else if (Array.isArray(val)) {
                val.forEach(walk);
            } else if (typeof val === "object") {
                Object.values(val).forEach(walk);
            }
        };
        walk(fileCache.frontmatter);
    }

    if (content) {
        const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch) {
            for (const wl of extractWikilinksFromText(fmMatch[1])) {
                addLink(wl.target, wl.alias);
            }
        }
    }

    return out;
}

function extractBodyLinks(fileCache, content) {
    const out = [];
    const seen = new Set();
    const addLink = (rawLink, rawAlias = "") => {
        const clean = String(rawLink || "").split("#")[0].trim().replace(/\.md$/i, "");
        if (!clean) return;
        const base = clean.split("/").pop() || clean;
        const cleanBase = stripTimestampPrefix(base) || base;
        const alias = String(rawAlias || "").trim();
        const key = clean.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push({
            target: clean,
            base,
            cleanBase,
            alias,
            display: alias || cleanBase || clean,
            tokensLower: Array.from(new Set([clean, base, cleanBase, alias].filter(Boolean).map(s => s.toLowerCase())))
        });
    };

    if (Array.isArray(fileCache?.links)) {
        for (const l of fileCache.links) {
            addLink(l.link, l.displayText || "");
        }
    }

    if (content) {
        const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
        for (const wl of extractWikilinksFromText(body)) {
            addLink(wl.target, wl.alias);
        }
    }

    return out;
}

function extractNoteTags(fileCache, content) {
    const tagSet = new Set();
    const fmTagSet = new Set();

    const addFmRaw = (raw) => {
        if (!raw) return;
        if (typeof raw === "string") {
            raw.split(/[\s,]+/).forEach(t => {
                const norm = normalizeTagName(t);
                if (norm) {
                    tagSet.add(norm);
                    fmTagSet.add(norm);
                }
            });
        } else if (Array.isArray(raw)) {
            raw.forEach(addFmRaw);
        }
    };

    if (fileCache?.frontmatter) {
        addFmRaw(fileCache.frontmatter.tags);
        addFmRaw(fileCache.frontmatter.tag);
    }

    if (Array.isArray(fileCache?.tags)) {
        for (const tObj of fileCache.tags) {
            const norm = normalizeTagName(tObj.tag);
            if (norm) tagSet.add(norm);
        }
    }

    if (content) {
        const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch) {
            const tagBlock = fmMatch[1].match(/^(?:tags|tag):[ \t]*(.*(?:\r?\n[ \t]+-.*)*)/im);
            if (tagBlock) {
                const lines = tagBlock[0].split(/\r?\n/);
                for (const line of lines) {
                    const listM = line.match(/^\s*-\s*["']?#?([^"'#\s\],]+)["']?/);
                    if (listM) addFmRaw(listM[1]);
                    else {
                        const inline = line.replace(/^(?:tags|tag):\s*/i, "").replace(/^\[|\]$/g, "").trim();
                        if (inline) addFmRaw(inline);
                    }
                }
            }
        }

        const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
        const inlineTagRe = /(?:^|[\s(])#([a-zA-Z0-9_\-\/äöüÄÖÜß]+)/g;
        let m;
        while ((m = inlineTagRe.exec(body)) !== null) {
            const norm = normalizeTagName(m[1]);
            if (norm) tagSet.add(norm);
        }
    }

    return {
        allTags: Array.from(tagSet),
        frontmatterTags: Array.from(fmTagSet)
    };
}

function stripInlineTags(text) {
    return String(text || "")
        .replace(/(?:^|\s)#[a-zA-Z0-9_\-\/äöüÄÖÜß]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function extractInlineTagsFromLine(line) {
    const out = [];
    const re = /(?:^|[\s(])#([a-zA-Z0-9_\-\/äöüÄÖÜß]+)/g;
    let m;
    while ((m = re.exec(line || "")) !== null) {
        const norm = normalizeTagName(m[1]);
        if (norm && !out.includes(norm)) out.push(norm);
    }
    return out;
}

function isStructuralContainerHeading(cleanHeading) {
    return /^(?:referenz|verknüpfung|verknuepfung|inhalt|quellen|sources|übungsaufgaben)$/i.test(cleanHeading.trim());
}

/**
 * Extracts all sub-tasks / headings marked with `markerTag` (e.g. `schwer`) from a Markdown note.
 * Handles:
 *  - Heading with tag: `### H 4.3 #schwer` -> label `"H 4.3"`
 *  - Sub-task line under heading: `### H 4.2` + `c) #schwer` -> label `"H 4.2 – c)"`
 *  - Frontmatter tag (when no inline occurrences exist): label `"(Gesamte Notiz)"`
 *
 * Also collects wikilinks within each marked sub-task's local section for optional sub-task-level filtering.
 *
 * @param {string} content
 * @param {string} markerTag
 * @param {object|null} [fileCache=null]
 * @returns {Array<{
 *   label: string,
 *   headingRaw: string,
 *   headingClean: string,
 *   subtaskText: string,
 *   line: number,
 *   fromFrontmatter: boolean,
 *   extraTags: string[],
 *   sectionLinks: Array<object>
 * }>}
 */
function extractMarkedSubtasks(content, markerTag, fileCache = null) {
    const normMarker = normalizeTagName(markerTag);
    if (!normMarker) return [];

    const text = String(content || "");
    const lines = text.split(/\r?\n/);

    // Skip YAML frontmatter lines
    let startLine = 0;
    if (lines[0] && lines[0].trim() === "---") {
        for (let i = 1; i < lines.length; i++) {
            if (lines[i].trim() === "---") {
                startLine = i + 1;
                break;
            }
        }
    }

    const matches = [];
    let inFence = false;
    let fenceChar = "";
    let currentHeadingRaw = "";
    let currentHeadingClean = "";
    let currentHeadingLevel = 0;

    for (let i = startLine; i < lines.length; i++) {
        const line = lines[i];

        const fenceM = line.match(/^\s*(```+|~~~+)/);
        if (fenceM) {
            const ch = fenceM[1][0];
            if (!inFence) {
                inFence = true;
                fenceChar = ch;
            } else if (ch === fenceChar) {
                inFence = false;
                fenceChar = "";
            }
            continue;
        }
        if (inFence) continue;

        const headingM = line.match(/^\s*(#{1,6})\s+(.+)$/);
        if (headingM) {
            const hLevel = headingM[1].length;
            const hRaw = headingM[2].trim();
            const hClean = stripInlineTags(hRaw);
            const hTags = extractInlineTagsFromLine(hRaw);

            if (!isStructuralContainerHeading(hClean)) {
                currentHeadingRaw = hRaw;
                currentHeadingClean = hClean;
                currentHeadingLevel = hLevel;
            } else {
                currentHeadingRaw = "";
                currentHeadingClean = "";
                currentHeadingLevel = 0;
            }

            if (hTags.some(t => tagMatchesFilter(t, normMarker))) {
                // Collect section links until next heading of equal or higher level
                const sectionLines = [line];
                let j = i + 1;
                while (j < lines.length) {
                    const nextHead = lines[j].match(/^\s*(#{1,6})\s+/);
                    if (nextHead && nextHead[1].length <= hLevel) break;
                    sectionLines.push(lines[j]);
                    j++;
                }
                const sectionLinks = extractWikilinksFromText(sectionLines.join("\n"));
                const extraTags = hTags.filter(t => !tagMatchesFilter(t, normMarker));

                matches.push({
                    label: hClean || hRaw,
                    headingRaw: hRaw,
                    headingClean: hClean,
                    subtaskText: "",
                    line: i,
                    fromFrontmatter: false,
                    extraTags,
                    sectionLinks
                });
            }
            continue;
        }

        // Non-heading line: check for inline marker tag
        const lineTags = extractInlineTagsFromLine(line);
        if (lineTags.some(t => tagMatchesFilter(t, normMarker))) {
            const cleanedLine = stripInlineTags(
                line
                    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "")
                    .replace(/^\s*[-*+]\s+/, "")
                    .replace(/^\s*>\s*/, "")
            );

            // Collect links on this line + following lines until next heading or next sub-task label
            const sectionLines = [line];
            let j = i + 1;
            while (j < lines.length) {
                const nl = lines[j];
                if (/^\s*#{1,6}\s+/.test(nl)) break;
                if (/^\s*(?:[a-zA-Z0-9]{1,3}[.)]|\([a-zA-Z0-9]{1,3}\))\s*/.test(nl) && !/^\s*[-*+]/.test(nl)) break;
                if (nl.trim() === "" && j > i + 1 && sectionLines[sectionLines.length - 1].trim() === "") break;
                sectionLines.push(nl);
                j++;
            }

            const sectionLinks = extractWikilinksFromText(sectionLines.join("\n"));
            const extraTags = lineTags.filter(t => !tagMatchesFilter(t, normMarker));
            const label = (currentHeadingClean && cleanedLine)
                ? `${currentHeadingClean} – ${cleanedLine}`
                : (cleanedLine || currentHeadingClean || `Zeile ${i + 1}`);

            matches.push({
                label,
                headingRaw: currentHeadingRaw,
                headingClean: currentHeadingClean,
                subtaskText: cleanedLine,
                line: i,
                fromFrontmatter: false,
                extraTags,
                sectionLinks
            });
        }
    }

    // Fallback: marker tag in YAML frontmatter (whole note marked)
    if (matches.length === 0) {
        const { frontmatterTags } = extractNoteTags(fileCache, text);
        if (frontmatterTags.some(t => tagMatchesFilter(t, normMarker))) {
            matches.push({
                label: "(Gesamte Notiz)",
                headingRaw: "",
                headingClean: "",
                subtaskText: "(Gesamte Notiz)",
                line: 0,
                fromFrontmatter: true,
                extraTags: [],
                sectionLinks: [
                    ...extractFrontmatterLinks(fileCache, text),
                    ...extractBodyLinks(fileCache, text)
                ]
            });
        }
    }

    return matches;
}

function linkListMatchesQuery(linksList, queryLower) {
    if (!queryLower) return true;
    return (linksList || []).some(linkObj =>
        linkObj.tokensLower.some(tok => tok === queryLower || tok.includes(queryLower))
    );
}

/**
 * Builds a live index of all Markdown notes matching `exerciseNoteTag` (default: `aufgaben`)
 * so the Filter Modal can autocomplete all used links (frontmatter + body) and tags.
 *
 * @param {object} app
 * @param {{ exerciseNoteTag?: string, templateFolder?: string }} [options={}]
 */
async function buildExerciseVaultIndex(app, options = {}) {
    const mdFiles = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
        ? app.vault.getMarkdownFiles()
        : [];
    const exerciseTag = normalizeTagName(options.exerciseNoteTag || "aufgaben") || "aufgaben";
    const tplFolder = findCalloutsMod.buildQuestionVaultIndex
        ? String(options.templateFolder || "").trim().replace(/^\/+|\/+$/g, "")
        : "";
    const excludePrefix = tplFolder ? `${tplFolder.split("/")[0]}/` : "";

    const notes = [];
    const tagCounts = new Map();
    const linkCounts = new Map();

    for (const file of mdFiles) {
        if (!file || !file.path) continue;
        if (excludePrefix && file.path.startsWith(excludePrefix)) continue;

        const cache = app.metadataCache?.getFileCache?.(file) || {};
        // Quick pre-check on cache tags before reading file content
        const cachedTagCandidates = [];
        if (cache.frontmatter?.tags) {
            if (Array.isArray(cache.frontmatter.tags)) cachedTagCandidates.push(...cache.frontmatter.tags);
            else cachedTagCandidates.push(String(cache.frontmatter.tags));
        }
        if (cache.frontmatter?.tag) {
            if (Array.isArray(cache.frontmatter.tag)) cachedTagCandidates.push(...cache.frontmatter.tag);
            else cachedTagCandidates.push(String(cache.frontmatter.tag));
        }
        if (Array.isArray(cache.tags)) {
            for (const t of cache.tags) cachedTagCandidates.push(t.tag);
        }

        const hasCacheHit = cachedTagCandidates.some(t => tagMatchesFilter(String(t), exerciseTag));
        let content = "";
        if (hasCacheHit || cachedTagCandidates.length === 0) {
            try {
                content = typeof app.vault.cachedRead === "function"
                    ? await app.vault.cachedRead(file)
                    : await app.vault.read(file);
            } catch (_) {
                continue;
            }
        } else {
            continue;
        }

        const { allTags, frontmatterTags } = extractNoteTags(cache, content);
        if (!allTags.some(t => tagMatchesFilter(t, exerciseTag))) continue;

        const fmLinks = extractFrontmatterLinks(cache, content);
        const bodyLinks = extractBodyLinks(cache, content);
        const allLinksMap = new Map();
        for (const l of [...fmLinks, ...bodyLinks]) {
            const k = l.target.toLowerCase();
            if (!allLinksMap.has(k)) allLinksMap.set(k, l);
        }
        const allLinks = Array.from(allLinksMap.values());

        for (const t of allTags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
        for (const l of allLinks) {
            const label = l.cleanBase || l.display || l.target;
            linkCounts.set(label, (linkCounts.get(label) || 0) + 1);
        }

        notes.push({
            file,
            path: file.path,
            basename: file.basename,
            title: stripTimestampPrefix(file.basename) || file.basename,
            cache,
            content,
            tags: allTags,
            frontmatterTags,
            fmLinks,
            bodyLinks,
            allLinks
        });
    }

    notes.sort((a, b) => a.basename.localeCompare(b.basename, "de"));

    const allTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));
    const allLinks = Array.from(linkCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));

    return {
        exerciseTag,
        notes,
        allTags,
        allLinks
    };
}

/**
 * Filters indexed exercise notes by user-defined tag filters and link filters (note-level or sub-task-level)
 * and extracts all sub-tasks marked with `difficultTaskTag` (default: `schwer`).
 */
function collectFilteredDifficultExercises(vaultIndex, criteria = {}) {
    const difficultTag = normalizeTagName(criteria.difficultTaskTag || "schwer") || "schwer";
    const tagFilters = Array.isArray(criteria.tagFilters) ? criteria.tagFilters : [];
    const linkFilters = Array.isArray(criteria.linkFilters) ? criteria.linkFilters : [];
    const filterLinksOnSubtaskLevel = Boolean(criteria.filterLinksOnSubtaskLevel);

    const results = [];
    let totalSubtasksCount = 0;

    for (const note of vaultIndex.notes || []) {
        // 1. Tag filters on note (AND-combined, supports negation)
        let tagsOk = true;
        for (const tf of tagFilters) {
            const val = normalizeTagName(tf.value || "");
            if (!val) continue;
            const hit = note.tags.some(t => tagMatchesFilter(t, val) || t.toLowerCase().includes(val.toLowerCase()));
            if (tf.negated ? hit : !hit) {
                tagsOk = false;
                break;
            }
        }
        if (!tagsOk) continue;

        // 2. Note-level link filters (when not scoped to sub-task level)
        if (!filterLinksOnSubtaskLevel && linkFilters.length > 0) {
            let linksOk = true;
            for (const lf of linkFilters) {
                const qLow = String(lf.value || "").trim().replace(/^\[\[|\]\]$/g, "").split("|")[0].trim().toLowerCase();
                if (!qLow) continue;
                const hit = linkListMatchesQuery(note.allLinks, qLow);
                if (lf.negated ? hit : !hit) {
                    linksOk = false;
                    break;
                }
            }
            if (!linksOk) continue;
        }

        // 3. Extract marked sub-tasks (#schwer)
        let subtasks = extractMarkedSubtasks(note.content, difficultTag, note.cache);
        if (subtasks.length === 0) continue;

        // 4. Optional sub-task-level link filter (checks note frontmatter links + sub-task section links)
        if (filterLinksOnSubtaskLevel && linkFilters.length > 0) {
            subtasks = subtasks.filter(st => {
                const combinedLinks = [...note.fmLinks, ...(st.sectionLinks || [])];
                for (const lf of linkFilters) {
                    const qLow = String(lf.value || "").trim().replace(/^\[\[|\]\]$/g, "").split("|")[0].trim().toLowerCase();
                    if (!qLow) continue;
                    const hit = linkListMatchesQuery(combinedLinks, qLow);
                    if (lf.negated ? hit : !hit) return false;
                }
                return true;
            });
            if (subtasks.length === 0) continue;
        }

        totalSubtasksCount += subtasks.length;
        results.push({
            notePath: note.path,
            noteBasename: note.basename,
            noteTitle: note.title,
            subtasks
        });
    }

    return {
        matchedNotes: results,
        matchedNotesCount: results.length,
        totalSubtasksCount,
        scannedExerciseNotesCount: (vaultIndex.notes || []).length
    };
}

/**
 * Formats a clickable Obsidian wikilink for a single sub-task checkbox item.
 * Uses `[[Note#Heading|Display]]` when the heading is safe (contains no `#`),
 * falling back to `[[Note|Display]]` when the heading itself contains `#tags`.
 */
function formatSubtaskCheckboxLink(noteBasename, subtask) {
    if (subtask.fromFrontmatter || !subtask.headingRaw) {
        return `- [ ] [[${noteBasename}|${subtask.label}]]`;
    }
    if (!subtask.headingRaw.includes("#")) {
        return `- [ ] [[${noteBasename}#${subtask.headingRaw}|${subtask.label}]]`;
    }
    return `- [ ] [[${noteBasename}|${subtask.label}]]`;
}

/**
 * Formats the collected difficult exercises into Markdown with per-note headings
 * and checkable sub-task checkboxes (`- [ ] [[Note#Heading|Heading – sub-task]]`).
 */
function formatDifficultExercisesMarkdown(matchedNotes, opts = {}) {
    const lines = [];
    const totalSubtasks = matchedNotes.reduce((acc, n) => acc + n.subtasks.length, 0);

    if (opts.filterSummary) {
        lines.push(`*Filter: ${opts.filterSummary} · ${totalSubtasks} Teilaufgabe${totalSubtasks === 1 ? "" : "n"} in ${matchedNotes.length} Aufgaben-Notiz${matchedNotes.length === 1 ? "" : "en"}*`);
        lines.push("");
    }

    for (const note of matchedNotes) {
        lines.push(`## [[${note.noteBasename}]]`);
        lines.push("");
        for (const st of note.subtasks) {
            lines.push(formatSubtaskCheckboxLink(note.noteBasename, st));
        }
        lines.push("");
    }

    return lines.join("\n").trim();
}

function buildExerciseFilterSummary(state) {
    const parts = [
        `#${normalizeTagName(state.exerciseNoteTag || "aufgaben")}`,
        `#${normalizeTagName(state.difficultTaskTag || "schwer")}`
    ];
    for (const lf of state.linkFilters || []) {
        parts.push(`${lf.negated ? "-" : ""}[[${lf.value}]]`);
    }
    if (state.filterLinksOnSubtaskLevel && (state.linkFilters || []).length > 0) {
        parts.push("Teilaufgaben-Ebene");
    }
    for (const tf of state.tagFilters || []) {
        parts.push(`${tf.negated ? "-" : ""}#${tf.value}`);
    }
    return parts.join(" · ");
}

/**
 * Creates the summary note in the vault using the chosen template (or default frontmatter),
 * inserting the generated difficult exercises list directly below YAML frontmatter.
 */
async function generateDifficultExercisesNote(app, tp, matchedNotes, opts = {}) {
    const now = new Date();
    const tsPrefix = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
    const rawTitle = (opts.noteTitle || "Schwere Aufgaben").trim().replace(/[\\/:*?"<>|]/g, "-");
    const hasLeadingTs = /^\d{8,14}\s*-\s*/.test(rawTitle);
    const baseName = (opts.useTimestamp && !hasLeadingTs) ? `${tsPrefix} - ${rawTitle}` : rawTitle;
    const folder = String(opts.targetFolder || "").trim().replace(/^\/+|\/+$/g, "");

    if (folder && !app.vault.getAbstractFileByPath(folder)) {
        const parts = folder.split("/");
        let cur = "";
        for (const p of parts) {
            cur = cur ? `${cur}/${p}` : p;
            if (!app.vault.getAbstractFileByPath(cur)) {
                await app.vault.createFolder(cur);
            }
        }
    }

    let finalBaseName = baseName;
    let targetPath = folder ? `${folder}/${finalBaseName}.md` : `${finalBaseName}.md`;
    let counter = 2;
    while (app.vault.getAbstractFileByPath(targetPath)) {
        finalBaseName = `${baseName} (${counter})`;
        targetPath = folder ? `${folder}/${finalBaseName}.md` : `${finalBaseName}.md`;
        counter++;
    }

    const bodyMd = formatDifficultExercisesMarkdown(matchedNotes, {
        filterSummary: opts.filterSummary || ""
    });

    const tplFile = opts.templatePath ? app.vault.getAbstractFileByPath(opts.templatePath) : null;
    let renderedTemplate = "";
    if (tplFile) {
        const rawTpl = await app.vault.read(tplFile);
        renderedTemplate = findCalloutsMod.resolveTemplaterPlaceholders(rawTpl, {
            fileName: finalBaseName,
            rawTitle,
            folder,
            now,
            tp
        });
    } else {
        const dd = String(now.getDate()).padStart(2, "0");
        const mm = String(now.getMonth() + 1).padStart(2, "0");
        const yyyy = now.getFullYear();
        const hh = String(now.getHours()).padStart(2, "0");
        const min = String(now.getMinutes()).padStart(2, "0");
        renderedTemplate = `---\n"created date": "${dd}.${mm}.${yyyy} ${hh}:${min}"\ntags:\n  - aufgaben-uebersicht\n---\n`;
    }

    const totalSubtasks = matchedNotes.reduce((acc, n) => acc + n.subtasks.length, 0);
    const finalContent = findCalloutsMod.insertQuestionsIntoTemplate(renderedTemplate, bodyMd, {
        count: totalSubtasks,
        filterSummary: opts.filterSummary || ""
    });

    const createdFile = await app.vault.create(targetPath, finalContent);

    if (app.workspace && typeof app.workspace.getLeaf === "function") {
        const leaf = app.workspace.getLeaf(false);
        if (leaf && typeof leaf.openFile === "function") {
            await leaf.openFile(createdFile);
        }
    }

    if (typeof Notice !== "undefined") {
        new Notice(`Aufgaben-Übersicht erstellt (${totalSubtasks} Teilaufgaben): ${createdFile.path || targetPath}`, 4000);
    }

    return createdFile;
}

function listTemplatesInFolder(app, templateFolder) {
    const clean = String(templateFolder || "").trim().replace(/^\/+|\/+$/g, "");
    const prefix = clean ? `${clean}/` : "";
    let files = [];
    if (clean && app?.vault?.getAbstractFileByPath) {
        const dir = app.vault.getAbstractFileByPath(clean);
        if (dir && Array.isArray(dir.children)) {
            const stack = [...dir.children];
            while (stack.length > 0) {
                const item = stack.pop();
                if (!item) continue;
                if (Array.isArray(item.children)) {
                    for (const ch of item.children) stack.push(ch);
                } else if (item.extension === "md" || (item.path && item.path.endsWith(".md"))) {
                    files.push(item);
                }
            }
        }
    }
    if (files.length === 0 && app?.vault?.getMarkdownFiles) {
        files = app.vault.getMarkdownFiles().filter(f => !prefix || f.path.startsWith(prefix));
    }
    return files
        .map(f => ({
            path: f.path,
            label: (prefix && f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path).replace(/\.md$/i, "")
        }))
        .sort((a, b) => a.label.localeCompare(b.label, "de"));
}

function listFolders(app) {
    const out = new Set([""]);
    if (app?.vault?.getAllFolders) {
        for (const f of app.vault.getAllFolders(false)) {
            if (f && f.path && f.path !== "/") out.add(f.path);
        }
        return Array.from(out).sort((a, b) => a.localeCompare(b, "de"));
    }
    const root = app?.vault?.getRoot ? app.vault.getRoot() : null;
    if (root && Array.isArray(root.children)) {
        const stack = [...root.children];
        while (stack.length > 0) {
            const item = stack.pop();
            if (item && Array.isArray(item.children)) {
                if (item.path && item.path !== "/") out.add(item.path);
                for (const ch of item.children) stack.push(ch);
            }
        }
    }
    return Array.from(out).sort((a, b) => a.localeCompare(b, "de"));
}

/**
 * Interactive Filter & Note Generation Modal for difficult exercises.
 */
function openDifficultExercisesModal(app, tp, initialIndex, initialState = {}) {
    return new Promise((resolve) => {
        if (typeof document === "undefined") {
            resolve(null);
            return;
        }

        const templates = listTemplatesInFolder(app, initialState.templateFolder);
        const folders = listFolders(app);

        let currentIndex = initialIndex;
        const state = {
            exerciseNoteTag: normalizeTagName(initialState.exerciseNoteTag || "aufgaben") || "aufgaben",
            difficultTaskTag: normalizeTagName(initialState.difficultTaskTag || "schwer") || "schwer",
            linkFilters: Array.isArray(initialState.linkFilters) ? [...initialState.linkFilters] : [],
            tagFilters: Array.isArray(initialState.tagFilters) ? [...initialState.tagFilters] : [],
            filterLinksOnSubtaskLevel: Boolean(initialState.filterLinksOnSubtaskLevel),
            templatePath: initialState.templatePath || "",
            targetFolder: initialState.targetFolder || "",
            noteTitle: initialState.noteTitle || "Schwere Aufgaben",
            useTimestamp: initialState.useTimestamp !== undefined ? Boolean(initialState.useTimestamp) : true
        };

        const overlay = document.createElement("div");
        overlay.style.cssText = `
            position: fixed; inset: 0; z-index: var(--layer-modal, 50);
            background: var(--background-modifier-cover, rgba(0, 0, 0, 0.5));
            display: flex; align-items: center; justify-content: center;
            padding: 20px; font-family: var(--font-interface, -apple-system, BlinkMacSystemFont, sans-serif);
        `;

        const modal = document.createElement("div");
        modal.style.cssText = `
            width: min(760px, 94vw); max-height: 88vh;
            background: var(--modal-background, var(--background-primary));
            color: var(--text-normal);
            border: 1px solid var(--modal-border-color, var(--background-modifier-border));
            border-radius: var(--modal-radius, 10px);
            box-shadow: var(--shadow-l, 0 12px 32px rgba(0, 0, 0, 0.35));
            display: flex; flex-direction: column; overflow: hidden;
        `;
        overlay.appendChild(modal);

        let closed = false;
        const closeModal = (val = null) => {
            if (closed) return;
            closed = true;
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            resolve(val);
        };
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) closeModal(null);
        });

        const header = document.createElement("div");
        header.style.cssText = `
            display: flex; justify-content: space-between; align-items: center; gap: 12px;
            padding: 12px 18px; background: var(--background-secondary);
            border-bottom: 1px solid var(--background-modifier-border);
        `;
        const titleEl = document.createElement("div");
        titleEl.style.cssText = "font-size: 1.02em; font-weight: 600; color: var(--text-normal);";
        titleEl.textContent = "Schwere Teilaufgaben filtern & sammeln";

        const btnClose = document.createElement("button");
        btnClose.type = "button";
        btnClose.textContent = "×";
        btnClose.style.cssText = "background: transparent; border: none; color: var(--text-muted); font-size: 1.25em; line-height: 1; cursor: pointer; padding: 4px 8px;";
        btnClose.addEventListener("click", () => closeModal(null));

        header.appendChild(titleEl);
        header.appendChild(btnClose);
        modal.appendChild(header);

        const body = document.createElement("div");
        body.style.cssText = "flex: 1; overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; box-sizing: border-box;";
        modal.appendChild(body);

        const cardStyle = "background: var(--background-secondary); border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m, 6px); padding: 11px 13px; box-sizing: border-box;";
        const inputStyle = "padding: 6px 9px; border-radius: var(--input-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--background-modifier-form-field, var(--background-primary)); color: var(--text-normal); font-size: 0.88em; box-sizing: border-box;";
        const labelStyle = "font-size: 0.84em; font-weight: 600; color: var(--text-normal); display: block; margin-bottom: 6px;";

        const previewStatus = document.createElement("div");
        previewStatus.style.cssText = "font-size: 0.86em; color: var(--text-muted); padding: 8px 12px; border-radius: var(--radius-m, 6px); border: 1px solid var(--background-modifier-border); background: var(--background-secondary);";

        let refreshTimer = null;
        let linksDl = null;
        let tagsDl = null;

        const populateDatalists = () => {
            if (linksDl) {
                linksDl.innerHTML = "";
                for (const [val] of (currentIndex.allLinks || []).slice(0, 200)) {
                    const o = document.createElement("option");
                    o.value = val;
                    linksDl.appendChild(o);
                }
            }
            if (tagsDl) {
                tagsDl.innerHTML = "";
                for (const [val] of (currentIndex.allTags || []).slice(0, 150)) {
                    const o = document.createElement("option");
                    o.value = val;
                    tagsDl.appendChild(o);
                }
            }
        };

        const refreshLiveCount = () => {
            const res = collectFilteredDifficultExercises(currentIndex, {
                difficultTaskTag: state.difficultTaskTag,
                tagFilters: state.tagFilters,
                linkFilters: state.linkFilters,
                filterLinksOnSubtaskLevel: state.filterLinksOnSubtaskLevel
            });
            previewStatus.textContent = `${res.totalSubtasksCount} markierte Teilaufgabe${res.totalSubtasksCount === 1 ? "" : "n"} (#${normalizeTagName(state.difficultTaskTag)}) in ${res.matchedNotesCount} von ${res.scannedExerciseNotesCount} #${normalizeTagName(state.exerciseNoteTag)}-Notizen gefunden.`;
        };

        const scheduleRefresh = (reindex = false) => {
            if (refreshTimer) clearTimeout(refreshTimer);
            refreshTimer = setTimeout(async () => {
                if (reindex) {
                    previewStatus.textContent = "Durchsuche Aufgaben-Notizen...";
                    currentIndex = await buildExerciseVaultIndex(app, {
                        exerciseNoteTag: state.exerciseNoteTag,
                        templateFolder: initialState.templateFolder
                    });
                    populateDatalists();
                }
                refreshLiveCount();
            }, reindex ? 220 : 80);
        };

        // 1. Configurable Base Tags (Aufgaben-Tag & Schwierigkeits-Tag)
        const baseCard = document.createElement("div");
        baseCard.style.cssText = cardStyle;
        const baseGrid = document.createElement("div");
        baseGrid.style.cssText = "display: grid; grid-template-columns: 1fr 1fr; gap: 10px;";

        const exCol = document.createElement("div");
        const exLbl = document.createElement("label");
        exLbl.style.cssText = labelStyle;
        exLbl.textContent = "Aufgaben-Notiz-Tag (Standard aus Einstellungen):";
        const exInp = document.createElement("input");
        exInp.type = "text";
        exInp.value = state.exerciseNoteTag;
        exInp.placeholder = "aufgaben";
        exInp.style.cssText = `${inputStyle} width: 100%;`;
        exInp.addEventListener("input", () => {
            state.exerciseNoteTag = normalizeTagName(exInp.value) || "aufgaben";
            scheduleRefresh(true);
        });
        exCol.appendChild(exLbl);
        exCol.appendChild(exInp);

        const diffCol = document.createElement("div");
        const diffLbl = document.createElement("label");
        diffLbl.style.cssText = labelStyle;
        diffLbl.textContent = "Markierungs-Tag für Teilaufgaben:";
        const diffInp = document.createElement("input");
        diffInp.type = "text";
        diffInp.value = state.difficultTaskTag;
        diffInp.placeholder = "schwer";
        diffInp.style.cssText = `${inputStyle} width: 100%;`;
        diffInp.addEventListener("input", () => {
            state.difficultTaskTag = normalizeTagName(diffInp.value) || "schwer";
            scheduleRefresh(false);
        });
        diffCol.appendChild(diffLbl);
        diffCol.appendChild(diffInp);

        baseGrid.appendChild(exCol);
        baseGrid.appendChild(diffCol);
        baseCard.appendChild(baseGrid);
        body.appendChild(baseCard);

        // Helper for chip filter boxes
        function buildChipFilterBox({ label, placeholder, datalistId, listRef, extraControl, stripHash = false }) {
            const box = document.createElement("div");
            box.style.cssText = cardStyle;

            const hdr = document.createElement("div");
            hdr.style.cssText = "display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap;";
            const lbl = document.createElement("label");
            lbl.style.cssText = "font-size: 0.84em; font-weight: 600; color: var(--text-normal);";
            lbl.textContent = label;
            hdr.appendChild(lbl);
            if (extraControl) hdr.appendChild(extraControl);
            box.appendChild(hdr);

            const chipWrap = document.createElement("div");
            chipWrap.style.cssText = "display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px;";

            const renderChips = () => {
                chipWrap.innerHTML = "";
                chipWrap.style.display = listRef.length > 0 ? "flex" : "none";
                listRef.forEach((item, idx) => {
                    const chip = document.createElement("span");
                    chip.style.cssText = `
                        display: inline-flex; align-items: center; gap: 5px;
                        padding: 2px 8px; border-radius: var(--radius-s, 4px); font-size: 0.82em;
                        border: 1px solid ${item.negated ? "var(--text-error, var(--background-modifier-border))" : "var(--interactive-accent)"};
                        background: var(--background-modifier-hover);
                        color: var(--text-normal);
                    `;
                    const txt = document.createElement("span");
                    txt.textContent = `${item.negated ? "-" : ""}${item.value}`;
                    const rm = document.createElement("button");
                    rm.type = "button";
                    rm.textContent = "×";
                    rm.style.cssText = "background: transparent; border: none; color: var(--text-muted); cursor: pointer; padding: 0; font-size: 1.05em; line-height: 1;";
                    rm.addEventListener("click", () => {
                        listRef.splice(idx, 1);
                        renderChips();
                        scheduleRefresh(false);
                    });
                    chip.appendChild(txt);
                    chip.appendChild(rm);
                    chipWrap.appendChild(chip);
                });
            };

            const row = document.createElement("div");
            row.style.cssText = "display: flex; gap: 6px;";

            const inp = document.createElement("input");
            inp.type = "text";
            inp.placeholder = placeholder;
            inp.setAttribute("list", datalistId);
            inp.style.cssText = `${inputStyle} flex: 1;`;

            const dl = document.createElement("datalist");
            dl.id = datalistId;

            const addBtn = document.createElement("button");
            addBtn.type = "button";
            addBtn.textContent = "Hinzufügen";
            addBtn.style.cssText = "padding: 5px 11px; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-primary)); color: var(--text-normal); cursor: pointer; font-size: 0.83em;";

            const commit = () => {
                let raw = inp.value.trim();
                if (!raw) return;
                let negated = false;
                if (raw.startsWith("-") || raw.startsWith("!")) {
                    negated = true;
                    raw = raw.slice(1).trim();
                }
                if (stripHash) raw = raw.replace(/^#/, "").trim();
                else raw = raw.replace(/^\[\[|\]\]$/g, "").trim();
                if (!raw) return;
                const dup = listRef.some(x => x.value.toLowerCase() === raw.toLowerCase() && x.negated === negated);
                if (!dup) listRef.push({ value: raw, negated });
                inp.value = "";
                renderChips();
                scheduleRefresh(false);
            };

            addBtn.addEventListener("click", commit);
            inp.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    commit();
                }
            });

            row.appendChild(inp);
            row.appendChild(addBtn);
            box.appendChild(chipWrap);
            box.appendChild(row);
            box.appendChild(dl);
            renderChips();
            return { box, dl };
        }

        // 2. Link Filter (Frontmatter + Body) + Sub-task-level toggle
        const subToggleLbl = document.createElement("label");
        subToggleLbl.style.cssText = "display: inline-flex; align-items: center; gap: 5px; font-size: 0.8em; color: var(--text-muted); cursor: pointer;";
        const subToggleCb = document.createElement("input");
        subToggleCb.type = "checkbox";
        subToggleCb.checked = state.filterLinksOnSubtaskLevel;
        subToggleCb.addEventListener("change", () => {
            state.filterLinksOnSubtaskLevel = subToggleCb.checked;
            scheduleRefresh(false);
        });
        subToggleLbl.appendChild(subToggleCb);
        subToggleLbl.appendChild(document.createTextNode("Nur Teilaufgaben mit diesem Link"));

        const linkSection = buildChipFilterBox({
            label: "Verwendete Links (Frontmatter & Inhalt, UND-verknüpft, mit '-' negierbar):",
            placeholder: "Verlinkte Notiz/Thema eingeben und Enter drücken...",
            datalistId: "academic-work-ex-links-dl",
            listRef: state.linkFilters,
            extraControl: subToggleLbl,
            stripHash: false
        });
        linksDl = linkSection.dl;
        body.appendChild(linkSection.box);

        // 3. Additional Tag Filter
        const tagSection = buildChipFilterBox({
            label: "Zusätzliche Tags (UND-verknüpft, mit '-' negierbar, z. B. kurs-tag oder -ausgelassen):",
            placeholder: "Tag eingeben und Enter drücken...",
            datalistId: "academic-work-ex-tags-dl",
            listRef: state.tagFilters,
            stripHash: true
        });
        tagsDl = tagSection.dl;
        body.appendChild(tagSection.box);

        populateDatalists();

        // Live preview status
        body.appendChild(previewStatus);

        // 4. Note generation options
        const noteCard = document.createElement("div");
        noteCard.style.cssText = cardStyle;

        const noteHdr = document.createElement("div");
        noteHdr.style.cssText = labelStyle;
        noteHdr.textContent = "Optionen für die generierte Übersichtsnotiz:";
        noteCard.appendChild(noteHdr);

        const noteGrid = document.createElement("div");
        noteGrid.style.cssText = "display: grid; grid-template-columns: 1fr 1fr; gap: 8px;";

        const tplItems = [
            { path: "", label: "-- Standard-Frontmatter (kein Template) --" },
            ...templates
        ];
        const initialTplItem = templates.find(t => t.path === state.templatePath);
        const tplInp = document.createElement("input");
        tplInp.type = "text";
        tplInp.placeholder = "Template suchen... (leer = Standard)";
        tplInp.value = initialTplItem ? initialTplItem.label : "";
        tplInp.setAttribute("list", "academic-work-ex-tpl-dl");
        tplInp.style.cssText = `${inputStyle} width: 100%;`;

        const tplDl = document.createElement("datalist");
        tplDl.id = "academic-work-ex-tpl-dl";
        for (const t of templates) {
            const o = document.createElement("option");
            o.value = t.label;
            tplDl.appendChild(o);
        }

        const resolveTplInput = (val) => {
            const clean = String(val || "").trim();
            if (!clean) {
                state.templatePath = "";
                return;
            }
            const low = clean.toLowerCase();
            const match = templates.find(t =>
                t.label.toLowerCase() === low ||
                t.path.toLowerCase() === low
            );
            state.templatePath = match ? match.path : "";
        };
        tplInp.addEventListener("input", () => resolveTplInput(tplInp.value));

        const AbstractSuggestCls = tp?.obsidian?.AbstractInputSuggest;
        if (typeof AbstractSuggestCls === "function") {
            try {
                class ExerciseTemplateSuggest extends AbstractSuggestCls {
                    getSuggestions(query) {
                        const q = String(query || "").trim().toLowerCase();
                        return tplItems
                            .filter(it => !q || it.label.toLowerCase().includes(q) || it.path.toLowerCase().includes(q))
                            .slice(0, 60);
                    }
                    renderSuggestion(item, el) {
                        if (el && typeof el.setText === "function") el.setText(item.label);
                        else if (el) el.textContent = item.label;
                    }
                    selectSuggestion(item) {
                        state.templatePath = item.path || "";
                        tplInp.value = item.path ? item.label : "";
                        if (typeof this.close === "function") this.close();
                    }
                }
                new ExerciseTemplateSuggest(app, tplInp);
            } catch (_) {}
        }

        const titleInp = document.createElement("input");
        titleInp.type = "text";
        titleInp.placeholder = "Notiztitel (z. B. Schwere Aufgaben)";
        titleInp.value = state.noteTitle;
        titleInp.style.cssText = `${inputStyle} width: 100%;`;
        titleInp.addEventListener("input", () => { state.noteTitle = titleInp.value; });

        const folderInp = document.createElement("input");
        folderInp.type = "text";
        folderInp.placeholder = "Zielordner (leer = Vault-Root)";
        folderInp.value = state.targetFolder;
        folderInp.setAttribute("list", "academic-work-ex-folders-dl");
        folderInp.style.cssText = `${inputStyle} width: 100%; grid-column: span 2;`;
        folderInp.addEventListener("input", () => { state.targetFolder = folderInp.value; });

        const folderDl = document.createElement("datalist");
        folderDl.id = "academic-work-ex-folders-dl";
        for (const f of folders) {
            if (!f) continue;
            const o = document.createElement("option");
            o.value = f;
            folderDl.appendChild(o);
        }

        noteGrid.appendChild(tplInp);
        noteGrid.appendChild(titleInp);
        noteGrid.appendChild(folderInp);
        noteCard.appendChild(noteGrid);
        noteCard.appendChild(tplDl);
        noteCard.appendChild(folderDl);

        const tsLabel = document.createElement("label");
        tsLabel.style.cssText = "display: inline-flex; align-items: center; gap: 6px; margin-top: 8px; font-size: 0.82em; color: var(--text-muted); cursor: pointer;";
        const tsCb = document.createElement("input");
        tsCb.type = "checkbox";
        tsCb.checked = state.useTimestamp;
        tsCb.addEventListener("change", () => { state.useTimestamp = tsCb.checked; });
        tsLabel.appendChild(tsCb);
        tsLabel.appendChild(document.createTextNode("Zeitstempel-Präfix im Dateinamen (YYYYMMDDHHmm - ...)"));
        noteCard.appendChild(tsLabel);

        body.appendChild(noteCard);

        // Footer
        const footer = document.createElement("div");
        footer.style.cssText = `
            display: flex; justify-content: flex-end; align-items: center; gap: 8px;
            padding: 12px 18px; border-top: 1px solid var(--background-modifier-border);
            background: var(--background-secondary);
        `;

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.textContent = "Abbrechen";
        cancelBtn.style.cssText = "padding: 7px 14px; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-primary)); color: var(--text-normal); cursor: pointer; font-weight: 500; font-size: 0.88em;";
        cancelBtn.addEventListener("click", () => closeModal(null));

        const createBtn = document.createElement("button");
        createBtn.type = "button";
        createBtn.textContent = "Übersichtsnotiz erstellen";
        createBtn.style.cssText = "padding: 7px 15px; border-radius: var(--button-radius, 5px); border: none; background: var(--interactive-accent); color: var(--text-on-accent, #ffffff); cursor: pointer; font-weight: 600; font-size: 0.88em;";

        createBtn.addEventListener("click", async () => {
            const col = collectFilteredDifficultExercises(currentIndex, {
                difficultTaskTag: state.difficultTaskTag,
                tagFilters: state.tagFilters,
                linkFilters: state.linkFilters,
                filterLinksOnSubtaskLevel: state.filterLinksOnSubtaskLevel
            });
            if (col.matchedNotes.length === 0) {
                if (typeof Notice !== "undefined") {
                    new Notice("Keine passenden markierten Teilaufgaben gefunden.", 3500);
                }
                return;
            }
            const summary = buildExerciseFilterSummary(state);
            const createdFile = await generateDifficultExercisesNote(app, tp, col.matchedNotes, {
                templatePath: state.templatePath,
                targetFolder: state.targetFolder,
                noteTitle: state.noteTitle,
                useTimestamp: state.useTimestamp,
                filterSummary: summary
            });
            closeModal({ ...col, file: createdFile, state });
        });

        footer.appendChild(cancelBtn);
        footer.appendChild(createBtn);
        modal.appendChild(footer);

        document.body.appendChild(overlay);
        refreshLiveCount();
    });
}

/**
 * Main entry point for finding difficult exercises across `#aufgaben` notes.
 */
function findDifficultExercises(tp, options = {}) {
    const promise = (async () => {
        const app = tp?.app || (typeof window !== "undefined" ? window.app : null);
        if (!app || !app.vault) {
            throw new Error("Obsidian App/Vault nicht verfügbar.");
        }

        const index = await buildExerciseVaultIndex(app, {
            exerciseNoteTag: options.exerciseNoteTag || "aufgaben",
            templateFolder: options.templateFolder || ""
        });

        if (options.skipPrompt || typeof document === "undefined") {
            const col = collectFilteredDifficultExercises(index, {
                difficultTaskTag: options.difficultTaskTag || "schwer",
                tagFilters: options.tagFilters || [],
                linkFilters: options.linkFilters || [],
                filterLinksOnSubtaskLevel: Boolean(options.filterLinksOnSubtaskLevel)
            });

            if (options.createNote && col.matchedNotes.length > 0) {
                const file = await generateDifficultExercisesNote(app, tp, col.matchedNotes, {
                    templatePath: options.templatePath || "",
                    targetFolder: options.targetFolder || "",
                    noteTitle: options.noteTitle || "Schwere Aufgaben",
                    useTimestamp: options.useTimestamp !== undefined ? Boolean(options.useTimestamp) : true,
                    filterSummary: buildExerciseFilterSummary({
                        exerciseNoteTag: options.exerciseNoteTag || "aufgaben",
                        difficultTaskTag: options.difficultTaskTag || "schwer",
                        linkFilters: options.linkFilters || [],
                        tagFilters: options.tagFilters || [],
                        filterLinksOnSubtaskLevel: Boolean(options.filterLinksOnSubtaskLevel)
                    })
                });
                return { ...col, file };
            }
            return col;
        }

        return await openDifficultExercisesModal(app, tp, index, options);
    })();

    promise.toString = () => "";
    promise.valueOf = () => "";
    if (typeof Symbol !== "undefined" && Symbol.toPrimitive) {
        promise[Symbol.toPrimitive] = () => "";
    }
    return promise;
}

module.exports = findDifficultExercises;
module.exports.normalizeTagName = normalizeTagName;
module.exports.extractMarkedSubtasks = extractMarkedSubtasks;
module.exports.buildExerciseVaultIndex = buildExerciseVaultIndex;
module.exports.collectFilteredDifficultExercises = collectFilteredDifficultExercises;
module.exports.formatSubtaskCheckboxLink = formatSubtaskCheckboxLink;
module.exports.formatDifficultExercisesMarkdown = formatDifficultExercisesMarkdown;
module.exports.generateDifficultExercisesNote = generateDifficultExercisesNote;
module.exports.openDifficultExercisesModal = openDifficultExercisesModal;
