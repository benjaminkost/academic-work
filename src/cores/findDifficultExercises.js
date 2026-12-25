/**
 * Core Module: findDifficultExercises
 *
 * Scans all notes tagged with a configurable exercise note tag (default: `#exercises`)
 * for sub-tasks/headings/notes marked with a configurable marker tag (default: `#difficult`).
 *
 * Supports user-defined filtering by:
 *  - Referenced links (in YAML frontmatter AND note body, optionally scoped to sub-task level)
 *  - Tags (Frontmatter + sub-task inline tags, or strictly Frontmatter tags; AND-combined, supports `-tag` negation)
 *  - On-the-fly overrides of the exercise note tag & marker tag in the filter modal
 *
 * Generates a structured review note referencing each matching exercise note and listing
 * all marked sub-tasks as checkable checkboxes (`- [ ] [[Note#Heading|Heading – sub-task]]`).
 */

const findCalloutsMod = require("./findQuestionCallouts.js");
const templateEngine = require("./templateEngine.js");

function normalizeTagName(raw) {
    if (!raw || typeof raw !== "string") return "";
    return raw.trim().replace(/^#+/, "").replace(/[\[\]"']/g, "").trim();
}

function isValidObsidianTag(normTag) {
    if (!normTag) return false;
    // Obsidian tags cannot be purely numeric (e.g. #123 or #4000)
    if (/^\d+$/.test(normTag)) return false;
    return true;
}

function stripTimestampPrefix(title) {
    if (!title || typeof title !== "string") return "";
    return title.replace(/^\d{8,14}\s*-\s*/, "").trim();
}

/**
 * Matches an Obsidian tag against a filter tag (case-insensitive, exact or nested sub-tag `parent/child`).
 */
function tagMatchesFilter(candidateTag, filterTag) {
    const c = normalizeTagName(candidateTag).toLowerCase();
    const f = normalizeTagName(filterTag).toLowerCase();
    if (!c || !f) return false;
    return c === f || c.startsWith(f + "/");
}

function parsePendingChipTokens(rawInput, stripHash = false) {
    const str = String(rawInput || "").trim();
    if (!str) return [];
    return str
        .split(",")
        .map(part => part.trim())
        .filter(Boolean)
        .map(raw => {
            let negated = false;
            let clean = raw;
            if (clean.startsWith("-") || clean.startsWith("!")) {
                negated = true;
                clean = clean.slice(1).trim();
            }
            if (stripHash) clean = normalizeTagName(clean);
            else clean = clean.replace(/^\[\[|\]\]$/g, "").trim();
            return clean ? { value: clean, negated } : null;
        })
        .filter(Boolean);
}

function mergeCommittedAndPendingFilters(committedList, rawInput, stripHash = false) {
    const merged = Array.isArray(committedList) ? [...committedList] : [];
    const pending = parsePendingChipTokens(rawInput, stripHash);
    for (const p of pending) {
        const dup = merged.some(x => x.value.toLowerCase() === p.value.toLowerCase() && Boolean(x.negated) === Boolean(p.negated));
        if (!dup) merged.push(p);
    }
    return merged;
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

function stripFencedCodeBlocks(bodyText) {
    if (!bodyText) return "";
    const lines = bodyText.split(/\r?\n/);
    const kept = [];
    let inFence = false;
    let fenceChar = "";
    for (const line of lines) {
        const fm = line.match(/^\s*(```+|~~~+)/);
        if (fm) {
            const ch = fm[1][0];
            if (!inFence) {
                inFence = true;
                fenceChar = ch;
            } else if (ch === fenceChar) {
                inFence = false;
                fenceChar = "";
            }
            continue;
        }
        if (!inFence) kept.push(line);
    }
    return kept.join("\n");
}

function extractNoteTags(fileCache, content) {
    const tagSet = new Set();
    const fmTagSet = new Set();

    const addFmRaw = (raw) => {
        if (raw === null || raw === undefined) return;
        if (typeof raw === "string") {
            raw.split(/[\s,]+/).forEach(t => {
                const norm = normalizeTagName(t);
                if (isValidObsidianTag(norm)) {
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
        const fmEndOffset = fileCache?.frontmatterPosition?.end?.offset ?? -1;
        for (const tObj of fileCache.tags) {
            const norm = normalizeTagName(tObj.tag);
            if (!isValidObsidianTag(norm)) continue;
            tagSet.add(norm);
            if (fmEndOffset >= 0 && tObj.position?.end?.offset <= fmEndOffset) {
                fmTagSet.add(norm);
            }
        }
    }

    if (content) {
        const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fmMatch) {
            const fmLines = fmMatch[1].split(/\r?\n/);
            let inTagsKey = false;
            for (const line of fmLines) {
                const keyMatch = line.match(/^([a-zA-Z0-9_-]+):[ \t]*(.*)$/);
                if (keyMatch) {
                    const keyName = keyMatch[1].toLowerCase();
                    if (keyName === "tags" || keyName === "tag") {
                        inTagsKey = true;
                        const inlineVal = keyMatch[2].replace(/^\[|\]$/g, "").trim();
                        if (inlineVal) addFmRaw(inlineVal);
                    } else {
                        inTagsKey = false;
                    }
                    continue;
                }
                if (inTagsKey) {
                    const listM = line.match(/^[ \t]*-[ \t]*(.+)$/);
                    if (listM) {
                        addFmRaw(listM[1].replace(/^["']+|["']+$/g, "").trim());
                    } else if (line.trim() !== "" && !/^[ \t]+/.test(line)) {
                        inTagsKey = false;
                    }
                }
            }
        }

        const bodyWithoutFrontmatter = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
        const bodyOutsideCode = stripFencedCodeBlocks(bodyWithoutFrontmatter);
        const inlineTagRe = /(?:^|[\s(])#([a-zA-Z0-9_\-\/äöüÄÖÜß]+)/g;
        let m;
        while ((m = inlineTagRe.exec(bodyOutsideCode)) !== null) {
            const norm = normalizeTagName(m[1]);
            if (isValidObsidianTag(norm)) tagSet.add(norm);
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
        if (isValidObsidianTag(norm) && !out.includes(norm)) out.push(norm);
    }
    return out;
}

function isStructuralContainerHeading(cleanHeading) {
    return /^(?:referenz|reference|verknüpfung|verknuepfung|links|inhalt|contents?|quellen|sources|übungsaufgaben|exercises)$/i.test(cleanHeading.trim());
}

/**
 * Extracts all sub-tasks / headings marked with `markerTag` (e.g. `difficult`) from a Markdown note.
 */
function extractMarkedSubtasks(content, markerTag, fileCache = null) {
    const normMarker = normalizeTagName(markerTag);
    if (!normMarker) return [];

    const text = String(content || "");
    const lines = text.split(/\r?\n/);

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
    let currentHeadingTags = [];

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
                currentHeadingTags = hTags;
            } else {
                currentHeadingRaw = "";
                currentHeadingClean = "";
                currentHeadingTags = [];
            }

            if (hTags.some(t => tagMatchesFilter(t, normMarker))) {
                const sectionLines = [line];
                let j = i + 1;
                while (j < lines.length) {
                    const nextHead = lines[j].match(/^\s*(#{1,6})\s+/);
                    if (nextHead && nextHead[1].length <= hLevel) break;
                    sectionLines.push(lines[j]);
                    j++;
                }
                const sectionJoined = sectionLines.join("\n");
                const sectionLinks = extractWikilinksFromText(sectionJoined);
                const sectionTags = extractInlineTagsFromLine(sectionJoined);
                const extraTags = hTags.filter(t => !tagMatchesFilter(t, normMarker));

                matches.push({
                    label: hClean || hRaw,
                    headingRaw: hRaw,
                    headingClean: hClean,
                    subtaskText: "",
                    line: i,
                    fromFrontmatter: false,
                    extraTags,
                    sectionTags,
                    sectionLinks
                });
            }
            continue;
        }

        const lineTags = extractInlineTagsFromLine(line);
        if (lineTags.some(t => tagMatchesFilter(t, normMarker))) {
            const cleanedLine = stripInlineTags(
                line
                    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "")
                    .replace(/^\s*[-*+]\s+/, "")
                    .replace(/^\s*>\s*/, "")
            );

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

            const sectionJoined = sectionLines.join("\n");
            const sectionLinks = extractWikilinksFromText(sectionJoined);
            const sectionTags = Array.from(new Set([...currentHeadingTags, ...extractInlineTagsFromLine(sectionJoined)]));
            const extraTags = lineTags.filter(t => !tagMatchesFilter(t, normMarker));
            const label = (currentHeadingClean && cleanedLine)
                ? `${currentHeadingClean} – ${cleanedLine}`
                : (cleanedLine || currentHeadingClean || `Line ${i + 1}`);

            matches.push({
                label,
                headingRaw: currentHeadingRaw,
                headingClean: currentHeadingClean,
                subtaskText: cleanedLine,
                line: i,
                fromFrontmatter: false,
                extraTags,
                sectionTags,
                sectionLinks
            });
        }
    }

    if (matches.length === 0) {
        const { frontmatterTags, allTags } = extractNoteTags(fileCache, text);
        if (frontmatterTags.some(t => tagMatchesFilter(t, normMarker))) {
            matches.push({
                label: "(Entire note)",
                headingRaw: "",
                headingClean: "",
                subtaskText: "(Entire note)",
                line: 0,
                fromFrontmatter: true,
                extraTags: [],
                sectionTags: allTags,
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
 * Builds a live index of all Markdown notes matching `exerciseNoteTag` (default: `exercises`).
 */
async function buildExerciseVaultIndex(app, options = {}) {
    const mdFiles = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
        ? app.vault.getMarkdownFiles()
        : [];
    const exerciseTag = normalizeTagName(options.exerciseNoteTag || "exercises") || "exercises";
    const tplFolder = String(options.templateFolder || "").trim().replace(/^\/+|\/+$/g, "");
    const excludePrefix = tplFolder ? `${tplFolder.split("/")[0]}/` : "";

    const notes = [];
    const tagCounts = new Map();
    const frontmatterTagCounts = new Map();
    const linkCounts = new Map();

    const pushCandidateTokens = (arr, raw) => {
        if (raw === null || raw === undefined) return;
        if (Array.isArray(raw)) {
            raw.forEach(item => pushCandidateTokens(arr, item));
        } else {
            String(raw).split(/[\s,]+/).forEach(tok => {
                const n = normalizeTagName(tok);
                if (n) arr.push(n);
            });
        }
    };

    for (const file of mdFiles) {
        if (!file || !file.path) continue;
        if (excludePrefix && file.path.startsWith(excludePrefix)) continue;

        const cache = app.metadataCache?.getFileCache?.(file) || {};
        const hasCacheMetadata = Boolean(cache && (cache.frontmatter || cache.tags));
        const cachedTagCandidates = [];
        if (hasCacheMetadata) {
            pushCandidateTokens(cachedTagCandidates, cache.frontmatter?.tags);
            pushCandidateTokens(cachedTagCandidates, cache.frontmatter?.tag);
            if (Array.isArray(cache.tags)) {
                for (const t of cache.tags) pushCandidateTokens(cachedTagCandidates, t.tag);
            }
            if (!cachedTagCandidates.some(t => tagMatchesFilter(t, exerciseTag))) {
                continue;
            }
        }

        let content = "";
        try {
            content = typeof app.vault.cachedRead === "function"
                ? await app.vault.cachedRead(file)
                : await app.vault.read(file);
        } catch (_) {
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
        for (const t of frontmatterTags) frontmatterTagCounts.set(t, (frontmatterTagCounts.get(t) || 0) + 1);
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
    const allFrontmatterTags = Array.from(frontmatterTagCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));
    const allLinks = Array.from(linkCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));

    return {
        exerciseTag,
        notes,
        allTags,
        allFrontmatterTags,
        allLinks
    };
}

/**
 * Filters indexed exercise notes by user-defined tag filters and link filters (note-level or sub-task-level)
 * and extracts all sub-tasks marked with `difficultTaskTag` (default: `difficult`).
 */
function collectFilteredDifficultExercises(vaultIndex, criteria = {}) {
    const difficultTag = normalizeTagName(criteria.difficultTaskTag || "difficult") || "difficult";
    const tagFilters = Array.isArray(criteria.tagFilters) ? criteria.tagFilters : [];
    const linkFilters = Array.isArray(criteria.linkFilters) ? criteria.linkFilters : [];
    const filterLinksOnSubtaskLevel = Boolean(criteria.filterLinksOnSubtaskLevel);
    const onlyFrontmatterTags = Boolean(criteria.onlyFrontmatterTags);

    const results = [];
    let totalSubtasksCount = 0;

    // Also compute tag counts specifically across notes that contain `difficultTag` (for quick-filter pills)
    const relevantTagCounts = new Map();

    for (const note of vaultIndex.notes || []) {
        const rawSubtasks = extractMarkedSubtasks(note.content, difficultTag, note.cache);
        if (rawSubtasks.length === 0) continue;

        for (const ft of note.frontmatterTags || []) {
            relevantTagCounts.set(ft, (relevantTagCounts.get(ft) || 0) + 1);
        }
        if (!onlyFrontmatterTags) {
            for (const st of rawSubtasks) {
                for (const it of st.extraTags || []) {
                    if (!(note.frontmatterTags || []).includes(it)) {
                        relevantTagCounts.set(it, (relevantTagCounts.get(it) || 0) + 1);
                    }
                }
            }
        }

        // 1. If `onlyFrontmatterTags` is enabled, check all tagFilters strictly against `note.frontmatterTags`
        if (onlyFrontmatterTags && tagFilters.length > 0) {
            let fmOk = true;
            for (const tf of tagFilters) {
                const val = normalizeTagName(tf.value || "");
                if (!val) continue;
                const hit = (note.frontmatterTags || []).some(t => tagMatchesFilter(t, val));
                if (tf.negated ? hit : !hit) {
                    fmOk = false;
                    break;
                }
            }
            if (!fmOk) continue;
        }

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

        // 3. Filter individual sub-tasks by (frontmatterTags ∪ subtask.sectionTags) and optional sub-task link filters
        let subtasks = rawSubtasks;
        if (!onlyFrontmatterTags && tagFilters.length > 0) {
            subtasks = subtasks.filter(st => {
                const effectiveTags = [...(note.frontmatterTags || []), ...(st.sectionTags || [])];
                for (const tf of tagFilters) {
                    const val = normalizeTagName(tf.value || "");
                    if (!val) continue;
                    const hit = effectiveTags.some(t => tagMatchesFilter(t, val));
                    if (tf.negated ? hit : !hit) return false;
                }
                return true;
            });
            if (subtasks.length === 0) continue;
        }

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

    const availableDifficultNoteTags = Array.from(relevantTagCounts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));

    return {
        matchedNotes: results,
        matchedNotesCount: results.length,
        totalSubtasksCount,
        scannedExerciseNotesCount: (vaultIndex.notes || []).length,
        availableDifficultNoteTags
    };
}

function formatSubtaskCheckboxLink(noteBasename, subtask) {
    if (subtask.fromFrontmatter || !subtask.headingRaw) {
        return `- [ ] [[${noteBasename}|${subtask.label}]]`;
    }
    if (!subtask.headingRaw.includes("#")) {
        return `- [ ] [[${noteBasename}#${subtasktaskSafeHeading(subtask.headingRaw)}|${subtask.label}]]`;
    }
    return `- [ ] [[${noteBasename}|${subtask.label}]]`;
}

function subtasktaskSafeHeading(rawHeading) {
    return String(rawHeading || "").trim();
}

function formatDifficultExercisesMarkdown(matchedNotes, opts = {}) {
    const lines = [];
    const totalSubtasks = matchedNotes.reduce((acc, n) => acc + n.subtasks.length, 0);

    if (opts.filterSummary) {
        lines.push(`*Filter: ${opts.filterSummary} · ${totalSubtasks} subtask${totalSubtasks === 1 ? "" : "s"} in ${matchedNotes.length} exercise note${matchedNotes.length === 1 ? "" : "s"}*`);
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

function buildExerciseFilterSummary(state, effectiveTagFilters, effectiveLinkFilters) {
    const tags = effectiveTagFilters || state.tagFilters || [];
    const links = effectiveLinkFilters || state.linkFilters || [];
    const parts = [
        `#${normalizeTagName(state.exerciseNoteTag || "exercises")}`,
        `#${normalizeTagName(state.difficultTaskTag || "difficult")}`
    ];
    for (const lf of links) {
        parts.push(`${lf.negated ? "-" : ""}[[${lf.value}]]`);
    }
    if (state.filterLinksOnSubtaskLevel && links.length > 0) {
        parts.push("subtask level");
    }
    for (const tf of tags) {
        parts.push(`${tf.negated ? "-" : ""}#${tf.value}`);
    }
    if (state.onlyFrontmatterTags && tags.length > 0) {
        parts.push("frontmatter tags only");
    }
    return parts.join(" · ");
}

async function generateDifficultExercisesNote(app, tp, matchedNotes, opts = {}) {
    const now = new Date();
    const tsPrefix = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
    const rawTitle = (opts.noteTitle || "Difficult Exercises").trim().replace(/[\\/:*?"<>|]/g, "-");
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
        const rendered = await templateEngine.renderTemplateContent(app, tplFile, rawTpl, {
            fileName: finalBaseName,
            rawTitle,
            folderPath: folder,
            now
        });
        renderedTemplate = rendered.content;
    } else {
        const dd = String(now.getDate()).padStart(2, "0");
        const mm = String(now.getMonth() + 1).padStart(2, "0");
        const yyyy = now.getFullYear();
        const hh = String(now.getHours()).padStart(2, "0");
        const min = String(now.getMinutes()).padStart(2, "0");
        renderedTemplate = `---\n"created date": "${dd}.${mm}.${yyyy} ${hh}:${min}"\ntags:\n  - exercises-overview\n---\n`;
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
        new Notice(`Exercise review note created (${totalSubtasks} subtask${totalSubtasks === 1 ? "" : "s"}): ${createdFile.path || targetPath}`, 4000);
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

function attachDynamicInputSuggest(app, tp, inputEl, getCandidatesFn, onChooseFn) {
    const AbstractSuggestCls = tp?.obsidian?.AbstractInputSuggest;
    if (!inputEl || typeof AbstractSuggestCls !== "function") return null;
    try {
        class DynamicSuggest extends AbstractSuggestCls {
            getSuggestions(query) {
                const raw = String(query || "").trim();
                const isNeg = raw.startsWith("-") || raw.startsWith("!");
                const cleanQ = (isNeg ? raw.slice(1) : raw).replace(/^#+|^\[\[|\]\]$/g, "").trim().toLowerCase();
                const candidates = getCandidatesFn() || [];
                return candidates
                    .filter(c => !cleanQ || c.value.toLowerCase().includes(cleanQ) || (c.label || "").toLowerCase().includes(cleanQ))
                    .slice(0, 60)
                    .map(c => ({
                        value: c.value,
                        negated: isNeg,
                        display: isNeg ? `-${c.label || c.value}` : (c.label || c.value)
                    }));
            }
            renderSuggestion(item, el) {
                if (el && typeof el.setText === "function") el.setText(item.display);
                else if (el) el.textContent = item.display;
            }
            selectSuggestion(item) {
                onChooseFn(item);
                if (typeof this.close === "function") this.close();
            }
        }
        return new DynamicSuggest(app, inputEl);
    } catch (_) {
        return null;
    }
}

/**
 * Interactive Filter & Note Generation Modal for difficult exercises.
 * Uses Obsidian's native `Modal` when available so `AbstractInputSuggest` popups,
 * focus management, and keyboard shortcuts behave 100% natively.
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
            exerciseNoteTag: normalizeTagName(initialState.exerciseNoteTag || "exercises") || "exercises",
            difficultTaskTag: normalizeTagName(initialState.difficultTaskTag || "difficult") || "difficult",
            linkFilters: Array.isArray(initialState.linkFilters) ? [...initialState.linkFilters] : [],
            tagFilters: Array.isArray(initialState.tagFilters) ? [...initialState.tagFilters] : [],
            filterLinksOnSubtaskLevel: Boolean(initialState.filterLinksOnSubtaskLevel),
            onlyFrontmatterTags: Boolean(initialState.onlyFrontmatterTags),
            templatePath: initialState.templatePath || "",
            targetFolder: initialState.targetFolder || "",
            noteTitle: initialState.noteTitle || "Difficult Exercises",
            useTimestamp: initialState.useTimestamp !== undefined ? Boolean(initialState.useTimestamp) : true
        };

        let resolved = false;
        let closeContainer = () => {};

        const buildModalContent = (hostEl) => {
            const cardStyle = "background: var(--background-secondary); border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m, 6px); padding: 11px 13px; margin-bottom: 10px; box-sizing: border-box;";
            const inputStyle = "padding: 6px 9px; border-radius: var(--input-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--background-modifier-form-field, var(--background-primary)); color: var(--text-normal); font-size: 0.88em; box-sizing: border-box;";
            const labelStyle = "font-size: 0.84em; font-weight: 600; color: var(--text-normal); display: block; margin-bottom: 6px;";

            const titleEl = document.createElement("div");
            titleEl.style.cssText = "font-size: 1.05em; font-weight: 600; color: var(--text-normal); margin-bottom: 12px;";
            titleEl.textContent = "Filter & Collect Difficult Exercises";
            hostEl.appendChild(titleEl);

            const previewStatus = document.createElement("div");
            previewStatus.style.cssText = "font-size: 0.86em; color: var(--text-muted); padding: 8px 12px; margin-bottom: 10px; border-radius: var(--radius-m, 6px); border: 1px solid var(--background-modifier-border); background: var(--background-secondary);";

            let refreshTimer = null;
            let linkInputEl = null;
            let tagInputEl = null;
            let renderTagQuickPills = () => {};
            let renderTagChips = () => {};

            const getEffectiveTags = () =>
                mergeCommittedAndPendingFilters(state.tagFilters, tagInputEl ? tagInputEl.value : "", true);
            const getEffectiveLinks = () =>
                mergeCommittedAndPendingFilters(state.linkFilters, linkInputEl ? linkInputEl.value : "", false);

            const refreshLiveCount = () => {
                const effTags = getEffectiveTags();
                const effLinks = getEffectiveLinks();
                const res = collectFilteredDifficultExercises(currentIndex, {
                    difficultTaskTag: state.difficultTaskTag,
                    tagFilters: effTags,
                    linkFilters: effLinks,
                    filterLinksOnSubtaskLevel: state.filterLinksOnSubtaskLevel,
                    onlyFrontmatterTags: state.onlyFrontmatterTags
                });
                renderTagQuickPills(res.availableDifficultNoteTags || []);
                previewStatus.textContent = `Found ${res.totalSubtasksCount} marked subtask${res.totalSubtasksCount === 1 ? "" : "s"} (#${normalizeTagName(state.difficultTaskTag)}) in ${res.matchedNotesCount} of ${res.scannedExerciseNotesCount} #${normalizeTagName(state.exerciseNoteTag)} notes.`;
            };

            const scheduleRefresh = (reindex = false) => {
                if (refreshTimer) clearTimeout(refreshTimer);
                refreshTimer = setTimeout(async () => {
                    if (reindex) {
                        previewStatus.textContent = "Scanning exercise notes...";
                        currentIndex = await buildExerciseVaultIndex(app, {
                            exerciseNoteTag: state.exerciseNoteTag,
                            templateFolder: initialState.templateFolder
                        });
                    }
                    refreshLiveCount();
                }, reindex ? 220 : 60);
            };

            // 1. Configurable Base Tags (Exercise note tag & marker tag)
            const baseCard = document.createElement("div");
            baseCard.style.cssText = cardStyle;
            const baseGrid = document.createElement("div");
            baseGrid.style.cssText = "display: grid; grid-template-columns: 1fr 1fr; gap: 10px;";

            const exCol = document.createElement("div");
            const exLbl = document.createElement("label");
            exLbl.style.cssText = labelStyle;
            exLbl.textContent = "Exercise note tag:";
            const exInp = document.createElement("input");
            exInp.type = "text";
            exInp.value = state.exerciseNoteTag;
            exInp.placeholder = "exercises";
            exInp.style.cssText = `${inputStyle} width: 100%;`;
            exInp.addEventListener("input", () => {
                state.exerciseNoteTag = normalizeTagName(exInp.value) || "exercises";
                scheduleRefresh(true);
            });
            attachDynamicInputSuggest(
                app,
                tp,
                exInp,
                () => (currentIndex.allTags || []).map(([t, c]) => ({ value: t, label: `#${t} (${c})` })),
                (item) => {
                    exInp.value = item.value;
                    state.exerciseNoteTag = item.value;
                    scheduleRefresh(true);
                }
            );
            exCol.appendChild(exLbl);
            exCol.appendChild(exInp);

            const diffCol = document.createElement("div");
            const diffLbl = document.createElement("label");
            diffLbl.style.cssText = labelStyle;
            diffLbl.textContent = "Subtask marker tag:";
            const diffInp = document.createElement("input");
            diffInp.type = "text";
            diffInp.value = state.difficultTaskTag;
            diffInp.placeholder = "difficult";
            diffInp.style.cssText = `${inputStyle} width: 100%;`;
            diffInp.addEventListener("input", () => {
                state.difficultTaskTag = normalizeTagName(diffInp.value) || "difficult";
                scheduleRefresh(false);
            });
            attachDynamicInputSuggest(
                app,
                tp,
                diffInp,
                () => (currentIndex.allTags || []).map(([t, c]) => ({ value: t, label: `#${t} (${c})` })),
                (item) => {
                    diffInp.value = item.value;
                    state.difficultTaskTag = item.value;
                    scheduleRefresh(false);
                }
            );
            diffCol.appendChild(diffLbl);
            diffCol.appendChild(diffInp);

            baseGrid.appendChild(exCol);
            baseGrid.appendChild(diffCol);
            baseCard.appendChild(baseGrid);
            hostEl.appendChild(baseCard);

            // Helper for chip filter boxes with native AbstractInputSuggest + live uncommitted input
            function buildChipFilterBox({ label, placeholder, listRef, extraControl, stripHash = false, getSuggestionsFn, topSlotEl = null }) {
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

                if (topSlotEl) {
                    box.appendChild(topSlotEl);
                }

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
                        txt.textContent = `${item.negated ? "-" : ""}${stripHash ? "#" : ""}${item.value}`;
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
                inp.style.cssText = `${inputStyle} flex: 1;`;

                const addBtn = document.createElement("button");
                addBtn.type = "button";
                addBtn.textContent = "Add";
                addBtn.style.cssText = "padding: 5px 11px; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-primary)); color: var(--text-normal); cursor: pointer; font-size: 0.83em;";

                const commitRawValue = (rawStr) => {
                    const parsed = parsePendingChipTokens(rawStr, stripHash);
                    if (parsed.length === 0) return;
                    for (const p of parsed) {
                        const existingIdx = listRef.findIndex(x => x.value.toLowerCase() === p.value.toLowerCase());
                        if (existingIdx >= 0) {
                            listRef[existingIdx].negated = p.negated;
                        } else {
                            listRef.push(p);
                        }
                    }
                    inp.value = "";
                    renderChips();
                    scheduleRefresh(false);
                };

                addBtn.addEventListener("click", () => commitRawValue(inp.value));
                inp.addEventListener("input", () => scheduleRefresh(false));
                inp.addEventListener("keydown", (e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        commitRawValue(inp.value);
                    }
                });

                attachDynamicInputSuggest(app, tp, inp, getSuggestionsFn, (chosen) => {
                    const existingIdx = listRef.findIndex(x => x.value.toLowerCase() === chosen.value.toLowerCase());
                    if (existingIdx >= 0) {
                        listRef[existingIdx].negated = Boolean(chosen.negated);
                    } else {
                        listRef.push({ value: chosen.value, negated: Boolean(chosen.negated) });
                    }
                    inp.value = "";
                    renderChips();
                    scheduleRefresh(false);
                });

                row.appendChild(inp);
                row.appendChild(addBtn);
                box.appendChild(chipWrap);
                box.appendChild(row);
                renderChips();
                return { box, inp, renderChips };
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
            subToggleLbl.appendChild(document.createTextNode("Only subtasks containing this link"));

            const linkSection = buildChipFilterBox({
                label: "Referenced links (frontmatter & body, AND-combined, prefix '-' to exclude):",
                placeholder: "Search linked note/topic (select from suggestions or type directly)...",
                listRef: state.linkFilters,
                extraControl: subToggleLbl,
                stripHash: false,
                getSuggestionsFn: () => (currentIndex.allLinks || []).map(([l, c]) => ({
                    value: l,
                    label: `${l} (${c})`
                }))
            });
            linkInputEl = linkSection.inp;
            hostEl.appendChild(linkSection.box);

            // 3. Tag Filter (with clickable quick-tag pills + "Frontmatter tags only" toggle + native Suggestor)
            const fmOnlyLbl = document.createElement("label");
            fmOnlyLbl.style.cssText = "display: inline-flex; align-items: center; gap: 5px; font-size: 0.8em; color: var(--text-muted); cursor: pointer;";
            const fmOnlyCb = document.createElement("input");
            fmOnlyCb.type = "checkbox";
            fmOnlyCb.checked = state.onlyFrontmatterTags;
            fmOnlyCb.addEventListener("change", () => {
                state.onlyFrontmatterTags = fmOnlyCb.checked;
                scheduleRefresh(false);
            });
            fmOnlyLbl.appendChild(fmOnlyCb);
            fmOnlyLbl.appendChild(document.createTextNode("Frontmatter tags only"));

            const quickTagPillsWrap = document.createElement("div");
            quickTagPillsWrap.style.cssText = "display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 7px;";

            const tagSection = buildChipFilterBox({
                label: "Exercise note tags (AND-combined, prefix '-' to exclude):",
                placeholder: "Search or click a tag (e.g. CS101 or -skipped)...",
                listRef: state.tagFilters,
                extraControl: fmOnlyLbl,
                stripHash: true,
                topSlotEl: quickTagPillsWrap,
                getSuggestionsFn: () => {
                    const baseList = state.onlyFrontmatterTags
                        ? (currentIndex.allFrontmatterTags || [])
                        : (currentIndex.allTags || []);
                    return baseList
                        .filter(([t]) => !tagMatchesFilter(t, state.exerciseNoteTag))
                        .map(([t, c]) => ({ value: t, label: `#${t} (${c})` }));
                }
            });
            tagInputEl = tagSection.inp;
            renderTagChips = tagSection.renderChips;

            const genericNoiseTags = new Set(["baby", "flashcards", "addedbycode"]);
            renderTagQuickPills = (difficultNoteTagCounts) => {
                quickTagPillsWrap.innerHTML = "";
                const exNorm = normalizeTagName(state.exerciseNoteTag).toLowerCase();
                const diffNorm = normalizeTagName(state.difficultTaskTag).toLowerCase();
                const filteredPills = (difficultNoteTagCounts || [])
                    .filter(([t]) => {
                        const low = t.toLowerCase();
                        return low !== exNorm && low !== diffNorm && !genericNoiseTags.has(low);
                    })
                    .slice(0, 14);

                quickTagPillsWrap.style.display = filteredPills.length > 0 ? "flex" : "none";
                for (const [tName, tCount] of filteredPills) {
                    const active = state.tagFilters.find(x => x.value.toLowerCase() === tName.toLowerCase());
                    const pill = document.createElement("button");
                    pill.type = "button";
                    pill.textContent = `${active?.negated ? "-" : ""}#${tName} (${tCount})`;
                    pill.style.cssText = active
                        ? "padding: 2px 8px; font-size: 0.78em; font-weight: 600; border-radius: var(--radius-s, 4px); border: 1px solid var(--interactive-accent); background: var(--interactive-accent); color: var(--text-on-accent, #ffffff); cursor: pointer;"
                        : "padding: 2px 8px; font-size: 0.78em; font-weight: 500; border-radius: var(--radius-s, 4px); border: 1px solid var(--background-modifier-border); background: var(--background-primary); color: var(--text-muted); cursor: pointer;";
                    pill.addEventListener("click", () => {
                        const idx = state.tagFilters.findIndex(x => x.value.toLowerCase() === tName.toLowerCase());
                        if (idx >= 0) {
                            state.tagFilters.splice(idx, 1);
                        } else {
                            state.tagFilters.push({ value: tName, negated: false });
                        }
                        renderTagChips();
                        scheduleRefresh(false);
                    });
                    quickTagPillsWrap.appendChild(pill);
                }
            };

            hostEl.appendChild(tagSection.box);

            // Live preview status
            hostEl.appendChild(previewStatus);

            // 4. Note generation options
            const noteCard = document.createElement("div");
            noteCard.style.cssText = cardStyle;

            const noteHdr = document.createElement("div");
            noteHdr.style.cssText = labelStyle;
            noteHdr.textContent = "Options for the generated review note:";
            noteCard.appendChild(noteHdr);

            const noteGrid = document.createElement("div");
            noteGrid.style.cssText = "display: grid; grid-template-columns: 1fr 1fr; gap: 8px;";

            const tplItems = [
                { path: "", label: "-- Default frontmatter (no template) --" },
                ...templates
            ];
            const initialTplItem = templates.find(t => t.path === state.templatePath);
            const tplInp = document.createElement("input");
            tplInp.type = "text";
            tplInp.placeholder = "Search template... (leave empty for default)";
            tplInp.value = initialTplItem ? initialTplItem.label : "";
            tplInp.style.cssText = `${inputStyle} width: 100%;`;

            tplInp.addEventListener("input", () => {
                const clean = String(tplInp.value || "").trim().toLowerCase();
                if (!clean) {
                    state.templatePath = "";
                    return;
                }
                const match = templates.find(t => t.label.toLowerCase() === clean || t.path.toLowerCase() === clean);
                state.templatePath = match ? match.path : "";
            });

            attachDynamicInputSuggest(
                app,
                tp,
                tplInp,
                () => tplItems.map(it => ({ value: it.path, label: it.label })),
                (chosen) => {
                    state.templatePath = chosen.value || "";
                    const found = tplItems.find(it => it.path === chosen.value);
                    tplInp.value = chosen.value && found ? found.label : "";
                }
            );

            const titleInp = document.createElement("input");
            titleInp.type = "text";
            titleInp.placeholder = "Note title (e.g. Difficult Exercises)";
            titleInp.value = state.noteTitle;
            titleInp.style.cssText = `${inputStyle} width: 100%;`;
            titleInp.addEventListener("input", () => { state.noteTitle = titleInp.value; });

            const folderInp = document.createElement("input");
            folderInp.type = "text";
            folderInp.placeholder = "Target folder (leave empty for vault root)";
            folderInp.value = state.targetFolder;
            folderInp.style.cssText = `${inputStyle} width: 100%; grid-column: span 2;`;
            folderInp.addEventListener("input", () => { state.targetFolder = folderInp.value.trim(); });

            attachDynamicInputSuggest(
                app,
                tp,
                folderInp,
                () => folders.filter(Boolean).map(f => ({ value: f, label: f })),
                (chosen) => {
                    state.targetFolder = chosen.value;
                    folderInp.value = chosen.value;
                }
            );

            noteGrid.appendChild(tplInp);
            noteGrid.appendChild(titleInp);
            noteGrid.appendChild(folderInp);
            noteCard.appendChild(noteGrid);

            const tsLabel = document.createElement("label");
            tsLabel.style.cssText = "display: inline-flex; align-items: center; gap: 6px; margin-top: 8px; font-size: 0.82em; color: var(--text-muted); cursor: pointer;";
            const tsCb = document.createElement("input");
            tsCb.type = "checkbox";
            tsCb.checked = state.useTimestamp;
            tsCb.addEventListener("change", () => { state.useTimestamp = tsCb.checked; });
            tsLabel.appendChild(tsCb);
            tsLabel.appendChild(document.createTextNode("Timestamp prefix in filename (YYYYMMDDHHmm - ...)"));
            noteCard.appendChild(tsLabel);

            hostEl.appendChild(noteCard);

            // Footer
            const footer = document.createElement("div");
            footer.style.cssText = "display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 4px;";

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.textContent = "Cancel";
            cancelBtn.style.cssText = "padding: 7px 14px; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-primary)); color: var(--text-normal); cursor: pointer; font-weight: 500; font-size: 0.88em;";
            cancelBtn.addEventListener("click", () => {
                if (!resolved) {
                    resolved = true;
                    closeContainer();
                    resolve(null);
                }
            });

            const createBtn = document.createElement("button");
            createBtn.type = "button";
            createBtn.textContent = "Create review note";
            createBtn.style.cssText = "padding: 7px 15px; border-radius: var(--button-radius, 5px); border: none; background: var(--interactive-accent); color: var(--text-on-accent, #ffffff); cursor: pointer; font-weight: 600; font-size: 0.88em;";

            createBtn.addEventListener("click", async () => {
                const effTags = getEffectiveTags();
                const effLinks = getEffectiveLinks();
                const col = collectFilteredDifficultExercises(currentIndex, {
                    difficultTaskTag: state.difficultTaskTag,
                    tagFilters: effTags,
                    linkFilters: effLinks,
                    filterLinksOnSubtaskLevel: state.filterLinksOnSubtaskLevel,
                    onlyFrontmatterTags: state.onlyFrontmatterTags
                });
                if (col.matchedNotes.length === 0) {
                    if (typeof Notice !== "undefined") {
                        new Notice("No matching marked subtasks found.", 3500);
                    }
                    return;
                }
                const summary = buildExerciseFilterSummary(state, effTags, effLinks);
                const createdFile = await generateDifficultExercisesNote(app, tp, col.matchedNotes, {
                    templatePath: state.templatePath,
                    targetFolder: state.targetFolder,
                    noteTitle: state.noteTitle,
                    useTimestamp: state.useTimestamp,
                    filterSummary: summary
                });
                if (!resolved) {
                    resolved = true;
                    closeContainer();
                    resolve({ ...col, file: createdFile, state: { ...state, tagFilters: effTags, linkFilters: effLinks } });
                }
            });

            footer.appendChild(cancelBtn);
            footer.appendChild(createBtn);
            hostEl.appendChild(footer);

            refreshLiveCount();
        };

        const ModalBase = tp?.obsidian?.Modal;
        if (typeof ModalBase === "function") {
            class DifficultExercisesModal extends ModalBase {
                onOpen() {
                    if (this.modalEl) {
                        this.modalEl.style.width = "min(760px, 94vw)";
                        this.modalEl.style.maxWidth = "760px";
                    }
                    this.contentEl.empty();
                    buildModalContent(this.contentEl);
                }
                onClose() {
                    this.contentEl.empty();
                    if (!resolved) {
                        resolved = true;
                        resolve(null);
                    }
                }
            }
            const inst = new DifficultExercisesModal(app);
            closeContainer = () => inst.close();
            inst.open();
        } else {
            const overlay = document.createElement("div");
            overlay.style.cssText = "position: fixed; inset: 0; z-index: var(--layer-modal, 50); background: var(--background-modifier-cover, rgba(0,0,0,0.5)); display: flex; align-items: center; justify-content: center; padding: 20px;";
            const box = document.createElement("div");
            box.style.cssText = "width: min(760px, 94vw); max-height: 88vh; overflow-y: auto; background: var(--background-primary); padding: 16px 18px; border-radius: 10px; border: 1px solid var(--background-modifier-border);";
            overlay.appendChild(box);
            closeContainer = () => { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); };
            overlay.addEventListener("click", (e) => {
                if (e.target === overlay && !resolved) {
                    resolved = true;
                    closeContainer();
                    resolve(null);
                }
            });
            document.body.appendChild(overlay);
            buildModalContent(box);
        }
    });
}

/**
 * Main entry point for finding difficult exercises across `#exercises` notes.
 */
function findDifficultExercises(tp, options = {}) {
    const promise = (async () => {
        const app = tp?.app || (typeof window !== "undefined" ? window.app : null);
        if (!app || !app.vault) {
            throw new Error("Obsidian app/vault is not available.");
        }

        const index = await buildExerciseVaultIndex(app, {
            exerciseNoteTag: options.exerciseNoteTag || "exercises",
            templateFolder: options.templateFolder || ""
        });

        if (options.skipPrompt || typeof document === "undefined") {
            const col = collectFilteredDifficultExercises(index, {
                difficultTaskTag: options.difficultTaskTag || "difficult",
                tagFilters: options.tagFilters || [],
                linkFilters: options.linkFilters || [],
                filterLinksOnSubtaskLevel: Boolean(options.filterLinksOnSubtaskLevel),
                onlyFrontmatterTags: Boolean(options.onlyFrontmatterTags)
            });

            if (options.createNote && col.matchedNotes.length > 0) {
                const file = await generateDifficultExercisesNote(app, tp, col.matchedNotes, {
                    templatePath: options.templatePath || "",
                    targetFolder: options.targetFolder || "",
                    noteTitle: options.noteTitle || "Difficult Exercises",
                    useTimestamp: options.useTimestamp !== undefined ? Boolean(options.useTimestamp) : true,
                    filterSummary: buildExerciseFilterSummary({
                        exerciseNoteTag: options.exerciseNoteTag || "exercises",
                        difficultTaskTag: options.difficultTaskTag || "difficult",
                        linkFilters: options.linkFilters || [],
                        tagFilters: options.tagFilters || [],
                        filterLinksOnSubtaskLevel: Boolean(options.filterLinksOnSubtaskLevel),
                        onlyFrontmatterTags: Boolean(options.onlyFrontmatterTags)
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
module.exports.isValidObsidianTag = isValidObsidianTag;
module.exports.parsePendingChipTokens = parsePendingChipTokens;
module.exports.mergeCommittedAndPendingFilters = mergeCommittedAndPendingFilters;
module.exports.extractNoteTags = extractNoteTags;
module.exports.extractMarkedSubtasks = extractMarkedSubtasks;
module.exports.buildExerciseVaultIndex = buildExerciseVaultIndex;
module.exports.collectFilteredDifficultExercises = collectFilteredDifficultExercises;
module.exports.formatSubtaskCheckboxLink = formatSubtaskCheckboxLink;
module.exports.formatDifficultExercisesMarkdown = formatDifficultExercisesMarkdown;
module.exports.generateDifficultExercisesNote = generateDifficultExercisesNote;
module.exports.openDifficultExercisesModal = openDifficultExercisesModal;
