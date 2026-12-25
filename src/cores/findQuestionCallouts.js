/**
 * Templater User Script: findQuestionCallouts
 *
 * Searches the Obsidian vault for `> [!question]` callouts filtered by:
 *  - `tags` (AND-combined, supports negation like `-tag` / `-#tag`)
 *  - `up` (AND-combined, supports negation and optional recursive subtopic traversal)
 *  - `created` (flexible date & range definitions: `heute`, `7d`, `30d`, `>=YYYY-MM-DD`, `DD.MM.YYYY..DD.MM.YYYY`, etc.)
 *  - Answer status (`all` | `open` | `answered`)
 *
 * Supports two output modes:
 *  1. Generating a new Markdown note from a user-selected template (inserting the copied collapsed
 *     `> [!question]-` callouts + source links directly below YAML frontmatter without modifying source notes).
 *  2. Opening an interactive panel in Obsidian's right sidebar (no temporary file) with native
 *     Markdown/LaTeX rendering, collapsible answers, live filtering, and click-to-jump to the exact source line.
 *
 * Usage in a Templater template (e.g. `TemplaterJS/find-question-callouts.md`):
 *   <%* await tp.user.findQuestionCallouts(tp) -%>
 */

const templateEngine = require("./templateEngine.js");

const SIDEBAR_VIEW_MARKER = "data-question-callouts-sidebar";

// ============================================================================
// 1. DATE PARSING & METADATA HELPERS
// ============================================================================

/**
 * Strips leading Zettelkasten timestamp prefix (e.g. "202611151724 - ") from a note title.
 *
 * @param {string} title
 * @returns {string}
 */
function stripTimestampPrefix(title) {
    if (!title || typeof title !== "string") return "";
    return title.replace(/^\d{8,14}\s*-\s*/, "").trim();
}

/**
 * Normalizes a frontmatter value (wikilinks, arrays, strings) into plain text tokens.
 *
 * @param {*} raw
 * @returns {string[]}
 */
function flattenMetadataValues(raw) {
    if (raw === null || raw === undefined) return [];
    if (Array.isArray(raw)) {
        const out = [];
        for (const item of raw) out.push(...flattenMetadataValues(item));
        return out;
    }
    if (typeof raw === "object") {
        if (typeof raw.path === "string") {
            const base = raw.path.replace(/\.md$/i, "").split("/").pop();
            return [base, raw.display].filter(Boolean).map(String);
        }
        return [];
    }
    const str = String(raw).trim();
    if (!str) return [];

    // Handle Obsidian wikilinks like [[Target|Alias]] or [[Target]]
    const wlMatch = str.match(/^\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]$/);
    if (wlMatch) {
        const target = wlMatch[1].trim();
        const alias = (wlMatch[2] || "").trim();
        const cleanedTarget = stripTimestampPrefix(target);
        const set = new Set([target, cleanedTarget, alias].filter(Boolean));
        return Array.from(set);
    }
    return [str];
}

/**
 * Extracts raw link target names from an `up` frontmatter property for graph traversal.
 *
 * @param {*} raw
 * @returns {string[]}
 */
function extractUpTargets(raw) {
    if (raw === null || raw === undefined) return [];
    const items = Array.isArray(raw) ? raw : [raw];
    const out = [];
    for (const item of items) {
        if (item === null || item === undefined) continue;
        if (typeof item === "object" && typeof item.path === "string") {
            out.push(item.path.replace(/\.md$/i, "").split("/").pop().trim());
            continue;
        }
        const s = String(item).trim();
        if (!s) continue;
        const wl = s.match(/^\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]$/);
        if (wl) {
            out.push(wl[1].trim());
            if (wl[2] && wl[2].trim()) out.push(wl[2].trim());
        } else {
            out.push(s);
        }
    }
    return Array.from(new Set(out.filter(Boolean)));
}

/**
 * Parses flexible German/ISO/relative date strings into a millisecond timestamp.
 * Supports: `heute`, `gestern`, `7d`, `30d`, `2w`, `3m`, `1y`, `DD.MM.YYYY`, `YYYY-MM-DD`,
 * `YYYY-MM`, `YYYY`, and Zettelkasten `YYYYMMDDHHmm` prefixes.
 *
 * @param {*} raw
 * @param {boolean} [endOfDay=false]
 * @returns {number|null}
 */
function parseFlexibleDateMs(raw, endOfDay = false) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "number" && !Number.isNaN(raw)) return raw;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.getTime();

    const s = String(raw).trim().toLowerCase();
    if (!s) return null;

    const now = new Date();
    const makeDay = (y, m, d) => endOfDay
        ? new Date(y, m, d, 23, 59, 59, 999).getTime()
        : new Date(y, m, d, 0, 0, 0, 0).getTime();

    if (s === "heute" || s === "today") {
        return makeDay(now.getFullYear(), now.getMonth(), now.getDate());
    }
    if (s === "gestern" || s === "yesterday") {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        return makeDay(d.getFullYear(), d.getMonth(), d.getDate());
    }

    // Relative offsets: 7d, 30d, 2w, 3m, 1y
    const rel = s.match(/^(\d+)\s*(d|t|tage?|w|wochen?|m|monate?|y|j|jahre?)$/);
    if (rel) {
        const n = parseInt(rel[1], 10);
        const unit = rel[2][0];
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (unit === "d" || unit === "t") d.setDate(d.getDate() - n);
        else if (unit === "w") d.setDate(d.getDate() - n * 7);
        else if (unit === "m") d.setMonth(d.getMonth() - n);
        else if (unit === "y" || unit === "j") d.setFullYear(d.getFullYear() - n);
        return makeDay(d.getFullYear(), d.getMonth(), d.getDate());
    }

    // German DD.MM.YYYY (optional HH:MM)
    const de = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (de) {
        const day = parseInt(de[1], 10);
        const mon = parseInt(de[2], 10) - 1;
        const yr = parseInt(de[3], 10);
        if (de[4] !== undefined && !endOfDay) {
            return new Date(yr, mon, day, parseInt(de[4], 10), parseInt(de[5], 10), 0, 0).getTime();
        }
        return makeDay(yr, mon, day);
    }

    // ISO YYYY-MM-DD (optional HH:MM)
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[t\s]+(\d{1,2}):(\d{2}))?/);
    if (iso) {
        const yr = parseInt(iso[1], 10);
        const mon = parseInt(iso[2], 10) - 1;
        const day = parseInt(iso[3], 10);
        if (iso[4] !== undefined && !endOfDay) {
            return new Date(yr, mon, day, parseInt(iso[4], 10), parseInt(iso[5], 10), 0, 0).getTime();
        }
        return makeDay(yr, mon, day);
    }

    // YYYY-MM
    const ym = s.match(/^(\d{4})-(\d{1,2})$/);
    if (ym) {
        const yr = parseInt(ym[1], 10);
        const mon = parseInt(ym[2], 10) - 1;
        if (endOfDay) return new Date(yr, mon + 1, 0, 23, 59, 59, 999).getTime();
        return new Date(yr, mon, 1, 0, 0, 0, 0).getTime();
    }

    // YYYY
    const yOnly = s.match(/^(\d{4})$/);
    if (yOnly) {
        const yr = parseInt(yOnly[1], 10);
        return endOfDay
            ? new Date(yr, 11, 31, 23, 59, 59, 999).getTime()
            : new Date(yr, 0, 1, 0, 0, 0, 0).getTime();
    }

    // Zettelkasten timestamp prefix YYYYMMDD[HHmm]
    const zk = s.match(/^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2}))?/);
    if (zk) {
        const yr = parseInt(zk[1], 10);
        const mon = parseInt(zk[2], 10) - 1;
        const day = parseInt(zk[3], 10);
        if (yr >= 2000 && yr <= 2100 && mon >= 0 && mon <= 11 && day >= 1 && day <= 31) {
            if (zk[4] !== undefined && !endOfDay) {
                return new Date(yr, mon, day, parseInt(zk[4], 10), parseInt(zk[5], 10), 0, 0).getTime();
            }
            return makeDay(yr, mon, day);
        }
    }

    return null;
}

/**
 * Formats a millisecond timestamp as `DD.MM.YYYY`.
 *
 * @param {number} ms
 * @returns {string}
 */
function formatShortGermanDate(ms) {
    if (!ms) return "";
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "";
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    return `${dd}.${mm}.${yyyy}`;
}

/**
 * Formats a millisecond timestamp as `DD.MM.YYYY HH:mm` (for YAML `created date`).
 *
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
function formatGermanDateTime(date = new Date()) {
    const dd = String(date.getDate()).padStart(2, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const yyyy = date.getFullYear();
    const hh = String(date.getHours()).padStart(2, "0");
    const min = String(date.getMinutes()).padStart(2, "0");
    return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

/**
 * Evaluates a `created` date filter specification against a note's `createdMs`.
 * Supports:
 *  - `from` / `to` strings (inclusive range)
 *  - or a compact expression `expr` like `>=7d`, `>=2026-10-01`, `2026-01-01..2026-06-30`, `heute`, `<=30d`
 *
 * @param {number} createdMs
 * @param {{ from?: string, to?: string, expr?: string }} dateFilter
 * @returns {boolean}
 */
function matchesCreatedFilter(createdMs, dateFilter) {
    if (!dateFilter) return true;
    const fromStr = String(dateFilter.from || "").trim();
    const toStr = String(dateFilter.to || "").trim();
    const expr = String(dateFilter.expr || "").trim();

    if (!fromStr && !toStr && !expr) return true;
    if (!createdMs) return false;

    if (fromStr || toStr) {
        const startMs = fromStr ? parseFlexibleDateMs(fromStr, false) : null;
        const endMs = toStr ? parseFlexibleDateMs(toStr, true) : null;
        if (fromStr && startMs === null) return false;
        if (toStr && endMs === null) return false;
        if (startMs !== null && createdMs < startMs) return false;
        if (endMs !== null && createdMs > endMs) return false;
        return true;
    }

    if (expr.includes("..")) {
        const [a, b] = expr.split("..").map(x => x.trim());
        const startMs = a ? parseFlexibleDateMs(a, false) : null;
        const endMs = b ? parseFlexibleDateMs(b, true) : null;
        if (startMs !== null && createdMs < startMs) return false;
        if (endMs !== null && createdMs > endMs) return false;
        return true;
    }

    const opMatch = expr.match(/^(>=|<=|>|<)\s*(.+)$/);
    if (opMatch) {
        const op = opMatch[1];
        const val = opMatch[2].trim();
        if (op === ">=") {
            const b = parseFlexibleDateMs(val, false);
            return b !== null && createdMs >= b;
        }
        if (op === ">") {
            const b = parseFlexibleDateMs(val, true);
            return b !== null && createdMs > b;
        }
        if (op === "<=") {
            const b = parseFlexibleDateMs(val, true);
            return b !== null && createdMs <= b;
        }
        if (op === "<") {
            const b = parseFlexibleDateMs(val, false);
            return b !== null && createdMs < b;
        }
    }

    // Relative shorthand like `7d`, `30d`, `90d` treated as "within last N days"
    if (/^\d+\s*(d|t|tage?|w|wochen?|m|monate?|y|j|jahre?)$/i.test(expr)) {
        const startMs = parseFlexibleDateMs(expr, false);
        return startMs !== null && createdMs >= startMs;
    }

    // Exact day / month / year
    const startMs = parseFlexibleDateMs(expr, false);
    const endMs = parseFlexibleDateMs(expr, true);
    return startMs !== null && endMs !== null && createdMs >= startMs && createdMs <= endMs;
}

// ============================================================================
// 2. UNIVERSAL CALLOUT EXTRACTION (ALL CALLOUT TYPES)
// ============================================================================

/**
 * Normalizes callout type filters (array of strings or `{ value, negated }` objects).
 * Positive types are OR-combined (matching any selected callout type), while negated
 * types (`-todo`) are excluded.
 *
 * @param {Array<string|{ value: string, negated?: boolean }>|null|undefined} rawFilters
 * @returns {{ include: Set<string>, exclude: Set<string> }}
 */
function normalizeCalloutTypeFilters(rawFilters) {
    const include = new Set();
    const exclude = new Set();
    if (!Array.isArray(rawFilters)) return { include, exclude };

    for (const item of rawFilters) {
        if (!item) continue;
        if (typeof item === "string") {
            let s = item.trim().replace(/^\[!|\]$/g, "").trim().toLowerCase();
            if (!s) continue;
            if (s.startsWith("-") || s.startsWith("!")) {
                s = s.slice(1).replace(/^\[!|\]$/g, "").trim();
                if (s) exclude.add(s);
            } else {
                include.add(s);
            }
        } else if (typeof item === "object" && item.value) {
            const clean = String(item.value).trim().replace(/^\[!|\]$/g, "").trim().toLowerCase();
            if (!clean) continue;
            if (item.negated) exclude.add(clean);
            else include.add(clean);
        }
    }
    return { include, exclude };
}

/**
 * Checks whether a callout type matches the normalized `{ include, exclude }` filter sets.
 *
 * @param {string} calloutType
 * @param {{ include: Set<string>, exclude: Set<string> }} norm
 * @returns {boolean}
 */
function matchesCalloutTypeFilter(calloutType, norm) {
    const t = String(calloutType || "").toLowerCase();
    if (!t) return false;
    if (norm.exclude.size > 0 && norm.exclude.has(t)) return false;
    if (norm.include.size > 0 && !norm.include.has(t)) return false;
    return true;
}

/**
 * Extracts all Obsidian callouts (`> [!type]`, `> [!type]-`, `> [!type]+`, `> [!type|meta]`)
 * from a Markdown note, ignoring fenced code blocks and inline/table mentions.
 * Optionally filters by `options.typeFilters` / `options.calloutTypes`.
 *
 * @param {string} content - Full Markdown content of a note.
 * @param {{ typeFilters?: Array<any>, calloutTypes?: Array<any> }} [options={}]
 * @returns {Array<{
 *   calloutType: string,
 *   calloutMeta: string,
 *   title: string,
 *   body: string,
 *   rawCallout: string,
 *   hasAnswer: boolean,
 *   hasBody: boolean,
 *   line: number,
 *   foldState: string
 * }>}
 */
function extractCallouts(content, options = {}) {
    if (!content || typeof content !== "string") return [];
    const normTypes = normalizeCalloutTypeFilters(options.typeFilters || options.calloutTypes || null);
    const lines = content.split(/\r?\n/);
    const results = [];
    let inFence = false;
    let fenceChar = "";

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        // Track fenced code blocks (``` or ~~~) outside callouts
        const fenceMatch = line.match(/^\s*(```+|~~~+)/);
        if (fenceMatch) {
            const ch = fenceMatch[1][0];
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

        // Match any callout header: `> [!type]`, `> [!type]- Title`, `> [!type]+ Title`, `> [!type|meta]- Title`
        const headerMatch = line.match(/^\s*>\s*\[!([a-zA-Z0-9_-]+)(?:\|([^\]]*))?\]([+-])?\s*(.*)$/);
        if (!headerMatch) continue;

        const calloutType = headerMatch[1].toLowerCase();
        const calloutMeta = (headerMatch[2] || "").trim();
        const foldState = headerMatch[3] || "";
        const title = (headerMatch[4] || "").trim();
        let j = i + 1;
        const bodyLines = [];

        while (j < lines.length) {
            const nextLine = lines[j];
            if (/^\s*>/.test(nextLine)) {
                bodyLines.push(nextLine.replace(/^\s*>\s?/, ""));
                j++;
            } else {
                break;
            }
        }

        if (!matchesCalloutTypeFilter(calloutType, normTypes)) {
            i = j - 1;
            continue;
        }

        // Trim leading and trailing empty lines from callout body
        while (bodyLines.length > 0 && bodyLines[0].trim() === "") bodyLines.shift();
        while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1].trim() === "") bodyLines.pop();

        const trimmedBody = bodyLines.join("\n").trim();
        const isPlaceholderOnly = /^contents\.{0,3}$/i.test(trimmedBody);
        const hasAnswer = trimmedBody.length > 0 && !isPlaceholderOnly;
        const body = hasAnswer ? bodyLines.join("\n") : "";

        // Normalize rawCallout to collapsed `> [!type]-` while preserving exact callout type & meta
        const metaPart = calloutMeta ? `|${calloutMeta}` : "";
        const fallbackLabel = calloutType === "question" ? "Frage" : calloutType;
        const normalizedHeader = title
            ? `> [!${calloutType}${metaPart}]- ${title}`
            : `> [!${calloutType}${metaPart}]- ${fallbackLabel}`;
        const normalizedRaw = hasAnswer
            ? [normalizedHeader, ...bodyLines.map(bl => (bl.length > 0 ? `> ${bl}` : ">"))].join("\n")
            : `${normalizedHeader}\n> `;

        const defaultDisplayTitle = calloutType === "question"
            ? "(Ohne Fragetitel)"
            : `(${calloutType})`;

        results.push({
            calloutType,
            calloutMeta,
            title: title || defaultDisplayTitle,
            body,
            rawCallout: normalizedRaw,
            hasAnswer,
            hasBody: hasAnswer,
            line: i,
            foldState
        });

        i = j - 1;
    }

    return results;
}

const extractQuestionCallouts = extractCallouts;

// ============================================================================
// 3. VAULT METADATA INDEX + RECURSIVE `up` GRAPH + FILTERING
// ============================================================================

/**
 * Builds a live metadata index of all Markdown files in the vault (excluding template/script folders),
 * including tags, `up` targets, `createdMs`, and lookup maps for recursive `up` resolution.
 *
 * @param {object} app
 * @returns {{
 *   notes: Array<object>,
 *   byPath: Map<string, object>,
 *   byKey: Map<string, object>,
 *   allTags: Array<[string, number]>,
 *   allUps: Array<[string, number]>
 * }}
 */
function buildQuestionVaultIndex(app, options = {}) {
    const mdFiles = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
        ? app.vault.getMarkdownFiles()
        : [];
    const tplFolder = resolveDefaultTemplateFolder(app, options.templateFolder);
    const excludePrefix = tplFolder ? (tplFolder.split("/")[0] + "/") : "";

    const notes = [];
    const byPath = new Map();
    const byKey = new Map();
    const tagCounts = new Map();
    const upCounts = new Map();

    for (const file of mdFiles) {
        if (!file || !file.path) continue;
        if (excludePrefix && file.path.startsWith(excludePrefix)) continue;

        const cache = app.metadataCache?.getFileCache?.(file) || {};
        const fm = cache.frontmatter || {};

        // Tags from frontmatter + inline #tags
        const tagSet = new Set();
        for (const t of flattenMetadataValues(fm.tags ?? fm.tag)) {
            const clean = t.replace(/^#/, "").trim();
            if (clean) tagSet.add(clean);
        }
        if (Array.isArray(cache.tags)) {
            for (const tObj of cache.tags) {
                const clean = String(tObj.tag || "").replace(/^#/, "").trim();
                if (clean) tagSet.add(clean);
            }
        }
        const tags = Array.from(tagSet);
        const tagsLower = tags.map(t => t.toLowerCase());
        for (const t of tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);

        // `up` targets (supports configurable upFields)
        const upKeys = (Array.isArray(options.upFields) && options.upFields.length > 0)
            ? options.upFields
            : ["up", "parent", "parents"];
        const upRawSet = new Set();
        const upDisplaySet = new Set();
        for (const k of upKeys) {
            const val = fm[k];
            if (val === undefined || val === null) continue;
            for (const u of extractUpTargets(val)) upRawSet.add(u);
            for (const u of flattenMetadataValues(val)) upDisplaySet.add(u);
        }
        const upRaw = Array.from(upRawSet);
        const upDisplay = Array.from(upDisplaySet);
        const upLower = Array.from(new Set([...upRaw, ...upDisplay].map(u => u.toLowerCase())));
        for (const u of upRaw) {
            const label = stripTimestampPrefix(u) || u;
            upCounts.set(label, (upCounts.get(label) || 0) + 1);
        }

        // Created timestamp: frontmatter `created date` / `created` / `date` -> filename timestamp -> stat.ctime
        const rawCreated = fm["created date"] ?? fm.created ?? fm.date ?? null;
        let createdMs = parseFlexibleDateMs(rawCreated, false);
        if (!createdMs) createdMs = parseFlexibleDateMs(file.basename, false);
        if (!createdMs && file.stat?.ctime) createdMs = file.stat.ctime;

        const cleanTitle = stripTimestampPrefix(file.basename) || file.basename;
        const entry = {
            file,
            path: file.path,
            basename: file.basename,
            title: cleanTitle,
            folder: file.parent && file.parent.path && file.parent.path !== "/" ? file.parent.path : "",
            tags,
            tagsLower,
            upRaw,
            upDisplay,
            upLower,
            createdMs: createdMs || 0
        };

        notes.push(entry);
        byPath.set(entry.path, entry);
        byKey.set(entry.basename.toLowerCase(), entry);
        byKey.set(entry.title.toLowerCase(), entry);
    }

    const allTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));
    const allUps = Array.from(upCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));

    return { notes, byPath, byKey, allTags, allUps };
}

/**
 * Checks whether a note matches a single `up` filter target (optionally traversing the `up` chain recursively).
 *
 * @param {object} noteEntry
 * @param {string} targetLower
 * @param {Map<string, object>} byKey
 * @param {boolean} recursive
 * @returns {boolean}
 */
function matchesUpTarget(noteEntry, targetLower, byKey, recursive = false) {
    if (!noteEntry || !targetLower) return true;

    const directHit = (entry) => entry.upLower.some(
        u => u === targetLower || u.includes(targetLower)
    );

    if (directHit(noteEntry)) return true;
    if (!recursive) return false;

    const visited = new Set([noteEntry.path]);
    const queue = [...noteEntry.upRaw];

    while (queue.length > 0) {
        const parentRef = queue.shift();
        if (!parentRef) continue;
        const refLow = parentRef.toLowerCase();
        const refClean = stripTimestampPrefix(parentRef).toLowerCase();
        if (refLow === targetLower || refLow.includes(targetLower) || refClean === targetLower || refClean.includes(targetLower)) {
            return true;
        }
        const parentNote = byKey.get(refLow) || byKey.get(refClean);
        if (!parentNote || visited.has(parentNote.path)) continue;
        visited.add(parentNote.path);
        if (directHit(parentNote)) return true;
        for (const grandUp of parentNote.upRaw) {
            queue.push(grandUp);
        }
    }

    return false;
}

/**
 * Filters indexed vault notes by `tags` (AND, with negation), `up` (AND, with negation & optional recursion),
 * and `created` date range.
 *
 * @param {object} vaultIndex - Result of `buildQuestionVaultIndex`.
 * @param {{
 *   tagFilters?: Array<{ value: string, negated?: boolean }>,
 *   upFilters?: Array<{ value: string, negated?: boolean }>,
 *   upRecursive?: boolean,
 *   created?: { from?: string, to?: string, expr?: string }
 * }} criteria
 * @returns {Array<object>}
 */
function filterNotesByMetadata(vaultIndex, criteria = {}) {
    const tagFilters = Array.isArray(criteria.tagFilters) ? criteria.tagFilters : [];
    const upFilters = Array.isArray(criteria.upFilters) ? criteria.upFilters : [];
    const upRecursive = Boolean(criteria.upRecursive);
    const created = criteria.created || null;

    return vaultIndex.notes.filter(note => {
        // 1. Tags (AND)
        for (const tf of tagFilters) {
            const valLow = String(tf.value || "").replace(/^#/, "").trim().toLowerCase();
            if (!valLow) continue;
            const hit = note.tagsLower.some(t => t === valLow || t.startsWith(valLow + "/") || t.includes(valLow));
            if (tf.negated ? hit : !hit) return false;
        }

        // 2. `up` (AND, optionally recursive)
        for (const uf of upFilters) {
            const valLow = String(uf.value || "").trim().toLowerCase();
            if (!valLow) continue;
            const hit = matchesUpTarget(note, valLow, vaultIndex.byKey, upRecursive);
            if (uf.negated ? hit : !hit) return false;
        }

        // 3. `created` date range
        if (created && !matchesCreatedFilter(note.createdMs, created)) {
            return false;
        }

        return true;
    });
}

/**
 * Scans all indexed notes in the vault to discover every available `[!type]` callout
 * along with its total count, sorted by frequency descending.
 *
 * @param {object} app
 * @param {object} vaultIndex
 * @returns {Promise<Array<[string, number]>>}
 */
async function discoverVaultCalloutTypes(app, vaultIndex) {
    const counts = new Map();
    const notes = vaultIndex?.notes || [];
    for (const note of notes) {
        let content = "";
        try {
            content = typeof app.vault.cachedRead === "function"
                ? await app.vault.cachedRead(note.file)
                : await app.vault.read(note.file);
        } catch (_) {
            continue;
        }
        if (!content || !content.includes("[!")) continue;
        const callouts = extractCallouts(content);
        for (const c of callouts) {
            counts.set(c.calloutType, (counts.get(c.calloutType) || 0) + 1);
        }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));
}

/**
 * Reads all matching notes and extracts their callouts, filtered by callout type(s) and content/answer status.
 *
 * @param {object} app
 * @param {object} vaultIndex
 * @param {{
 *   typeFilters?: Array<{ value: string, negated?: boolean }|string>,
 *   calloutTypes?: Array<{ value: string, negated?: boolean }|string>,
 *   tagFilters?: Array<{ value: string, negated?: boolean }>,
 *   upFilters?: Array<{ value: string, negated?: boolean }>,
 *   upRecursive?: boolean,
 *   created?: { from?: string, to?: string, expr?: string },
 *   status?: "all"|"open"|"answered"
 * }} criteria
 * @returns {Promise<{ questions: Array<object>, matchedNotesCount: number, notesWithQuestionsCount: number, calloutTypeCounts: Array<[string, number]> }>}
 */
async function collectFilteredQuestions(app, vaultIndex, criteria = {}) {
    const matchedNotes = filterNotesByMetadata(vaultIndex, criteria);
    const status = criteria.status || "all";
    const rawTypeFilters = criteria.typeFilters || criteria.calloutTypes || [];
    const questions = [];
    const typeCountsMap = new Map();
    let notesWithQuestionsCount = 0;

    for (const note of matchedNotes) {
        let content = "";
        try {
            content = typeof app.vault.cachedRead === "function"
                ? await app.vault.cachedRead(note.file)
                : await app.vault.read(note.file);
        } catch (_) {
            continue;
        }
        if (!content || !content.includes("[!")) continue;

        const extractedAllTypes = extractCallouts(content);
        for (const item of extractedAllTypes) {
            if (status === "open" && item.hasAnswer) continue;
            if (status === "answered" && !item.hasAnswer) continue;
            typeCountsMap.set(item.calloutType, (typeCountsMap.get(item.calloutType) || 0) + 1);
        }

        const normTypes = normalizeCalloutTypeFilters(rawTypeFilters);
        const filtered = extractedAllTypes.filter(q => {
            if (!matchesCalloutTypeFilter(q.calloutType, normTypes)) return false;
            if (status === "open") return !q.hasAnswer;
            if (status === "answered") return q.hasAnswer;
            return true;
        });

        if (filtered.length > 0) {
            notesWithQuestionsCount++;
            for (const q of filtered) {
                questions.push({
                    ...q,
                    notePath: note.path,
                    noteBasename: note.basename,
                    noteTitle: note.title,
                    noteFolder: note.folder,
                    noteTags: note.tags,
                    noteUp: note.upRaw,
                    noteUpLabel: note.upRaw.length > 0 ? (stripTimestampPrefix(note.upRaw[0]) || note.upRaw[0]) : "Ohne Oberthema",
                    noteCreatedMs: note.createdMs
                });
            }
        }
    }

    // Sort newest notes first, preserving callout order inside each note
    questions.sort((a, b) => {
        if (b.noteCreatedMs !== a.noteCreatedMs) return b.noteCreatedMs - a.noteCreatedMs;
        if (a.notePath !== b.notePath) return a.notePath.localeCompare(b.notePath, "de");
        return a.line - b.line;
    });

    const calloutTypeCounts = Array.from(typeCountsMap.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));

    return {
        questions,
        matchedNotesCount: matchedNotes.length,
        notesWithQuestionsCount,
        calloutTypeCounts
    };
}

// ============================================================================
// 4. NOTE GENERATION (DIRECTLY BELOW FRONTMATTER)
// ============================================================================

/**
 * Formats extracted questions as Markdown with collapsed `> [!question]-` callouts + source links.
 *
 * @param {Array<object>} questions
 * @param {{ groupBy?: "note"|"up"|"flat", filterSummary?: string }} [opts={}]
 * @returns {string}
 */
function formatQuestionsMarkdown(questions, opts = {}) {
    const groupBy = opts.groupBy || "note";
    const lines = [];

    if (opts.filterSummary) {
        lines.push(`*Filter: ${opts.filterSummary} · ${questions.length} Callout${questions.length === 1 ? "" : "s"}*`);
        lines.push("");
    }

    if (groupBy === "flat") {
        for (const q of questions) {
            const link = `[[${q.noteBasename}|${q.noteTitle}]]`;
            lines.push(`Quelle: ${link}`);
            lines.push(q.rawCallout);
            lines.push("");
        }
        return lines.join("\n").trim();
    }

    const groups = new Map();
    for (const q of questions) {
        let key = q.notePath;
        let heading = `[[${q.noteBasename}|${q.noteTitle}]]`;
        if (groupBy === "up") {
            key = q.noteUpLabel;
            heading = q.noteUpLabel;
        } else if (groupBy === "type") {
            key = q.calloutType || "callout";
            heading = `[!${key}]`;
        }
        if (!groups.has(key)) {
            groups.set(key, {
                heading,
                items: []
            });
        }
        groups.get(key).items.push(q);
    }

    for (const grp of groups.values()) {
        lines.push(`## ${grp.heading}`);
        lines.push("");
        for (const q of grp.items) {
            if (groupBy === "up" || groupBy === "type") {
                lines.push(`Quelle: [[${q.noteBasename}|${q.noteTitle}]]`);
            }
            lines.push(q.rawCallout);
            lines.push("");
        }
    }

    return lines.join("\n").trim();
}

/**
 * Inserts the generated questions block into a template:
 *  - If the template contains `{{questions}}`, replaces that placeholder (and optional `{{count}}` / `{{filters}}`).
 *  - Otherwise inserts the questions **directly below the YAML frontmatter** (`--- ... ---`),
 *    preserving any remaining template sections (e.g. `# Quellen`) cleanly below.
 *  - If no frontmatter is present, prepends the questions at the top.
 *
 * @param {string} templateContent
 * @param {string} questionsMarkdown
 * @param {{ count?: number, filterSummary?: string }} [meta={}]
 * @returns {string}
 */
function insertQuestionsIntoTemplate(templateContent, questionsMarkdown, meta = {}) {
    let tpl = String(templateContent || "");
    const countStr = String(meta.count ?? "");
    const filterStr = String(meta.filterSummary || "");

    // Replace optional helper tokens anywhere in the template
    tpl = tpl.replace(/\{\{\s*count\s*\}\}/gi, countStr);
    tpl = tpl.replace(/\{\{\s*filters\s*\}\}/gi, filterStr);

    if (/\{\{\s*questions\s*\}\}/i.test(tpl)) {
        return tpl.replace(/\{\{\s*questions\s*\}\}/gi, questionsMarkdown);
    }

    // Insert directly below YAML frontmatter if present
    const fmMatch = tpl.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
    if (fmMatch) {
        const fmBlock = fmMatch[0].replace(/\r?\n$/, "");
        const rest = tpl.slice(fmMatch[0].length).replace(/^\r?\n+/, "");
        if (rest.trim().length > 0) {
            return `${fmBlock}\n\n${questionsMarkdown}\n\n${rest}`;
        }
        return `${fmBlock}\n\n${questionsMarkdown}\n`;
    }

    // No frontmatter: insert at the very top, keeping any existing template body below
    const trimmedRest = tpl.trim();
    if (trimmedRest.length > 0) {
        return `${questionsMarkdown}\n\n${trimmedRest}\n`;
    }
    return `${questionsMarkdown}\n`;
}

/**
 * Resolves the active template folder from explicit option, Templater plugin settings,
 * or Obsidian's core Templates plugin settings.
 *
 * @param {object} app
 * @param {string} [configuredFolder=""]
 * @returns {string}
 */
function resolveDefaultTemplateFolder(app, configuredFolder = "") {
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

/**
 * Lists all template notes under the configured or auto-detected template folder.
 *
 * @param {object} app
 * @param {string} [templateFolder=""]
 * @returns {Array<{ path: string, label: string }>}
 */
function listVaultTemplates(app, templateFolder = "") {
    const resolvedFolder = resolveDefaultTemplateFolder(app, templateFolder);
    const prefix = resolvedFolder ? `${resolvedFolder}/` : "";
    let files = [];

    if (resolvedFolder && app?.vault?.getAbstractFileByPath) {
        const folderObj = app.vault.getAbstractFileByPath(resolvedFolder);
        if (folderObj && Array.isArray(folderObj.children)) {
            const stack = [...folderObj.children];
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

    if (files.length === 0 && app?.vault && typeof app.vault.getMarkdownFiles === "function") {
        files = app.vault.getMarkdownFiles().filter(f => f && f.path && (!prefix || f.path.startsWith(prefix)));
    }

    return files
        .map(f => ({
            path: f.path,
            label: (prefix && f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path).replace(/\.md$/i, "")
        }))
        .sort((a, b) => a.label.localeCompare(b.label, "de"));
}

/**
 * Lists all folder paths in the vault (sorted) using Obsidian's folder tree API.
 *
 * @param {object} app
 * @returns {string[]}
 */
function listVaultFolders(app) {
    const out = new Set([""]);
    if (app?.vault && typeof app.vault.getAllFolders === "function") {
        for (const f of app.vault.getAllFolders(false)) {
            if (f && f.path && f.path !== "/") out.add(f.path);
        }
        return Array.from(out).sort((a, b) => a.localeCompare(b, "de"));
    }
    const root = app?.vault && typeof app.vault.getRoot === "function" ? app.vault.getRoot() : null;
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
 * Formats a Date using common Moment/Templater format tokens (`YYYY`, `YY`, `MM`, `DD`, `HH`, `mm`, `ss`).
 *
 * @param {Date} date
 * @param {string} [format="YYYY-MM-DD"]
 * @returns {string}
 */
function formatDateWithPattern(date, format = "YYYY-MM-DD") {
    const d = date instanceof Date ? date : new Date();
    const map = {
        YYYY: String(d.getFullYear()),
        YY: String(d.getFullYear()).slice(-2),
        MM: String(d.getMonth() + 1).padStart(2, "0"),
        DD: String(d.getDate()).padStart(2, "0"),
        HH: String(d.getHours()).padStart(2, "0"),
        mm: String(d.getMinutes()).padStart(2, "0"),
        ss: String(d.getSeconds()).padStart(2, "0")
    };
    return String(format || "YYYY-MM-DD").replace(/YYYY|YY|MM|DD|HH|mm|ss/g, tok => map[tok] ?? tok);
}

/**
 * Fallback resolver for common Templater expressions when `tp.file.create_new` is unavailable
 * or if any standard `<% tp.* %>` placeholder remains in the template content.
 *
 * @param {string} content
 * @param {{ fileName: string, rawTitle: string, folder?: string, now?: Date, tp?: object }} ctx
 * @returns {string}
 */
function resolveTemplaterPlaceholders(content, ctx = {}) {
    let out = String(content || "");
    const now = ctx.now instanceof Date ? ctx.now : new Date();
    const fileName = String(ctx.fileName || "");
    const rawTitle = String(ctx.rawTitle || stripTimestampPrefix(fileName) || fileName);
    const titleParts = fileName.split(" - ");
    const titleAfterDash = titleParts.length > 1 ? titleParts.slice(1).join(" - ") : rawTitle;
    const folder = String(ctx.folder || "");

    const evalDate = (fmt) => {
        const format = fmt || "YYYY-MM-DD";
        if (ctx.tp?.date && typeof ctx.tp.date.now === "function") {
            try {
                return String(ctx.tp.date.now(format));
            } catch (_) {}
        }
        return formatDateWithPattern(now, format);
    };

    // <% tp.date.now("...") %> or <% tp.date.now() %>
    out = out.replace(
        /<%[-_]?\s*tp\.date\.now\(\s*(?:["']([^"']*)["'])?\s*\)\s*[-_]?%>/g,
        (_, fmt) => evalDate(fmt)
    );

    // <% tp.file.creation_date("...") %>
    out = out.replace(
        /<%[-_]?\s*tp\.file\.creation_date\(\s*(?:["']([^"']*)["'])?\s*\)\s*[-_]?%>/g,
        (_, fmt) => evalDate(fmt || "YYYY-MM-DD HH:mm")
    );

    // <% tp.file.title.split(" - ")[1] %> (or any numeric index)
    out = out.replace(
        /<%[-_]?\s*tp\.file\.title\.split\(\s*["']([^"']+)["']\s*\)\[(\d+)\]\s*[-_]?%>/g,
        (_, sep, idxStr) => {
            const idx = parseInt(idxStr, 10);
            const parts = fileName.split(sep);
            if (parts[idx] !== undefined && parts[idx] !== "") return parts[idx];
            return idx === 1 ? titleAfterDash : rawTitle;
        }
    );

    // <% tp.file.title %>
    out = out.replace(/<%[-_]?\s*tp\.file\.title\s*[-_]?%>/g, fileName);

    // <% tp.file.folder(...) %>
    out = out.replace(/<%[-_]?\s*tp\.file\.folder\([^)]*\)\s*[-_]?%>/g, folder);

    return out;
}

/**
 * Creates a new Markdown note from the chosen template using Templater's native template engine
 * (`tp.file.create_new`) when available, with a full fallback resolver for `<% tp.* %>` expressions,
 * and inserts the questions directly below YAML frontmatter.
 *
 * @param {object} app
 * @param {object} tp
 * @param {Array<object>} questions
 * @param {{
 *   templatePath?: string,
 *   targetFolder?: string,
 *   noteTitle?: string,
 *   useTimestamp?: boolean,
 *   groupBy?: "note"|"up"|"flat",
 *   filterSummary?: string
 * }} opts
 * @returns {Promise<object>} Created TFile
 */
async function generateQuestionsNote(app, tp, questions, opts = {}) {
    const now = new Date();
    const tsPrefix = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
    const rawTitle = (opts.noteTitle || "Fragensammlung").trim().replace(/[\\/:*?"<>|]/g, "-");
    const hasLeadingTs = /^\d{8,14}\s*-\s*/.test(rawTitle);
    const baseName = (opts.useTimestamp && !hasLeadingTs) ? `${tsPrefix} - ${rawTitle}` : rawTitle;
    const folder = String(opts.targetFolder || "").trim().replace(/^\/+|\/+$/g, "");

    if (folder && !app.vault.getAbstractFileByPath(folder)) {
        await app.vault.createFolder(folder);
    }

    let finalBaseName = baseName;
    let targetPath = folder ? `${folder}/${finalBaseName}.md` : `${finalBaseName}.md`;
    let counter = 2;
    while (app.vault.getAbstractFileByPath(targetPath)) {
        finalBaseName = `${baseName} (${counter})`;
        targetPath = folder ? `${folder}/${finalBaseName}.md` : `${finalBaseName}.md`;
        counter++;
    }

    const questionsMd = formatQuestionsMarkdown(questions, {
        groupBy: opts.groupBy || "note",
        filterSummary: opts.filterSummary || ""
    });

    const tplFile = opts.templatePath ? app.vault.getAbstractFileByPath(opts.templatePath) : null;
    let createdFile = null;
    let renderedTemplate = "";

    // 1. Primary path: let Templater itself execute the template against the new file
    if (tplFile && tp?.file && typeof tp.file.create_new === "function") {
        try {
            const folderObj = folder
                ? app.vault.getAbstractFileByPath(folder)
                : (app.vault.getRoot ? app.vault.getRoot() : undefined);
            createdFile = await tp.file.create_new(tplFile, finalBaseName, false, folderObj);
            if (createdFile) {
                renderedTemplate = await app.vault.read(createdFile);
                // Guard against `tp.file.title.split(" - ")[1]` evaluating to "undefined" when timestamp is off
                if (!finalBaseName.includes(" - ")) {
                    renderedTemplate = renderedTemplate.replace(
                        /^(\s*-\s*)(["']?)undefined\2\s*$/gm,
                        `$1$2${rawTitle}$2`
                    );
                }
            }
        } catch (_) {
            createdFile = null;
            renderedTemplate = "";
        }
    }

    // 2. Fallback path: read template manually and render via 3-tier templateEngine
    if (!createdFile) {
        let rawTemplate = "";
        if (tplFile) {
            rawTemplate = await app.vault.read(tplFile);
        }
        if (!rawTemplate) {
            rawTemplate = `---\n"created date": "${formatGermanDateTime(now)}"\ntags:\n  - fragen\n---\n`;
        } else {
            const rendered = await templateEngine.renderTemplateContent(app, tplFile, rawTemplate, {
                fileName: finalBaseName,
                rawTitle,
                folderPath: folder,
                now
            });
            rawTemplate = rendered.content;
        }
        renderedTemplate = rawTemplate;
    } else if (/<%[\s\S]*?%>|\{\{(?:title|date|time)\b/.test(renderedTemplate)) {
        // Resolve any leftover standard placeholders & sanitize frontmatter if Templater left them untouched
        const rendered = await templateEngine.renderTemplateContent(app, tplFile, renderedTemplate, {
            fileName: finalBaseName,
            rawTitle,
            folderPath: folder,
            now,
            silent: true
        });
        renderedTemplate = rendered.content;
    }

    const finalContent = insertQuestionsIntoTemplate(renderedTemplate, questionsMd, {
        count: questions.length,
        filterSummary: opts.filterSummary || ""
    });

    if (createdFile) {
        await app.vault.modify(createdFile, finalContent);
    } else {
        createdFile = await app.vault.create(targetPath, finalContent);
    }

    if (app.workspace && typeof app.workspace.getLeaf === "function") {
        const leaf = app.workspace.getLeaf(false);
        if (leaf && typeof leaf.openFile === "function") {
            await leaf.openFile(createdFile);
        }
    }

    if (typeof Notice !== "undefined") {
        new Notice(`Notiz erstellt (${questions.length} Callouts): ${createdFile.path || targetPath}`, 4000);
    }
    return createdFile;
}

// ============================================================================
// 5. NAVIGATION & RIGHT SIDEBAR PANEL (NO TEMPORARY FILE)
// ============================================================================

/**
 * Opens a vault note and jumps directly to the given 0-based line number.
 *
/**
 * Resolves a leaf in Obsidian's main editor workspace (`rootSplit`), never returning the
 * sidebar leaf so opening a note keeps the right sidebar panel open and intact.
 *
 * @param {object} app
 * @param {object|null} [excludeLeaf=null]
 * @returns {object|null}
 */
function getMainEditorLeaf(app, excludeLeaf = null) {
    const ws = app?.workspace;
    if (!ws) return null;
    const rootSplit = ws.rootSplit;

    if (rootSplit && typeof ws.getMostRecentLeaf === "function") {
        const recent = ws.getMostRecentLeaf(rootSplit);
        if (recent && recent !== excludeLeaf) return recent;
    }

    if (typeof ws.iterateRootLeaves === "function") {
        let found = null;
        ws.iterateRootLeaves((l) => {
            if (!found && l && l !== excludeLeaf) found = l;
        });
        if (found) return found;
    }

    if (typeof ws.getLeavesOfType === "function") {
        const mdLeaves = ws.getLeavesOfType("markdown");
        const inRoot = mdLeaves.find(l => l !== excludeLeaf && (!rootSplit || l.getRoot?.() === rootSplit));
        if (inRoot) return inRoot;
    }

    if (typeof ws.getLeaf === "function") {
        const tabLeaf = ws.getLeaf("tab");
        if (tabLeaf && tabLeaf !== excludeLeaf) return tabLeaf;
        const fallback = ws.getLeaf(false);
        if (fallback && fallback !== excludeLeaf) return fallback;
    }

    return null;
}

/**
 * Opens a vault note in the main editor workspace and jumps directly to the given 0-based line number,
 * leaving the sidebar panel open.
 *
 * @param {object} app
 * @param {string} relPath
 * @param {number} [line=0]
 * @param {object|null} [sidebarLeaf=null]
 */
async function openNoteAtLine(app, relPath, line = 0, sidebarLeaf = null) {
    const tfile = app?.vault?.getAbstractFileByPath?.(relPath);
    if (!tfile || !app?.workspace) return false;
    const targetLeaf = getMainEditorLeaf(app, sidebarLeaf);
    if (!targetLeaf || typeof targetLeaf.openFile !== "function") return false;
    const safeLine = Math.max(0, Number(line) || 0);
    await targetLeaf.openFile(tfile, { active: true, eState: { line: safeLine } });
    const editor = targetLeaf.view?.editor || app.workspace?.activeEditor?.editor;
    if (editor && typeof editor.setCursor === "function") {
        editor.setCursor({ line: safeLine, ch: 0 });
        if (typeof editor.scrollIntoView === "function") {
            editor.scrollIntoView({ from: { line: safeLine, ch: 0 }, to: { line: safeLine, ch: 0 } }, true);
        }
    }
    return true;
}

/**
 * Renders Markdown (including LaTeX & wikilinks) into `targetEl` via Obsidian's native
 * `MarkdownRenderer` if available, falling back cleanly to plain text.
 *
 * @param {object} app
 * @param {object} tp
 * @param {string} markdown
 * @param {HTMLElement} targetEl
 * @param {string} sourcePath
 */
async function renderMarkdownNative(app, tp, markdown, targetEl, sourcePath) {
    targetEl.innerHTML = "";
    const obs = tp?.obsidian || (typeof window !== "undefined" ? window.obsidian : null);
    const mdRenderer = obs?.MarkdownRenderer;
    const ComponentCls = obs?.Component;

    if (mdRenderer && typeof mdRenderer.render === "function") {
        try {
            const comp = typeof ComponentCls === "function" ? new ComponentCls() : null;
            if (comp && typeof comp.load === "function") comp.load();
            await mdRenderer.render(app, markdown, targetEl, sourcePath || "", comp);
            return;
        } catch (_) {}
    }
    if (mdRenderer && typeof mdRenderer.renderMarkdown === "function") {
        try {
            const comp = typeof ComponentCls === "function" ? new ComponentCls() : null;
            if (comp && typeof comp.load === "function") comp.load();
            await mdRenderer.renderMarkdown(markdown, targetEl, sourcePath || "", comp);
            return;
        } catch (_) {}
    }

    const pre = document.createElement("div");
    pre.style.cssText = "white-space: pre-wrap; word-break: break-word; font-size: 0.9em; line-height: 1.45;";
    pre.textContent = markdown;
    targetEl.appendChild(pre);
}

/**
 * Opens (or updates an existing) interactive questions panel inside Obsidian's right sidebar.
 *
 * @param {object} app
 * @param {object} tp
 * @param {{
 *   questions: Array<object>,
 *   filterSummary: string,
 *   onEditFilters?: Function,
 *   onSaveNote?: Function
 * }} payload
 * @returns {Promise<boolean>}
 */
async function openQuestionsInRightSidebar(app, tp, payload) {
    if (typeof document === "undefined" || !app?.workspace) return false;

    // Reuse an existing question-callouts sidebar leaf if already open
    let leaf = null;
    if (typeof app.workspace.iterateAllLeaves === "function") {
        app.workspace.iterateAllLeaves((l) => {
            if (!leaf && l?.view?.containerEl?.querySelector?.(`[${SIDEBAR_VIEW_MARKER}]`)) {
                leaf = l;
            }
        });
    }
    if (!leaf && typeof app.workspace.getRightLeaf === "function") {
        leaf = app.workspace.getRightLeaf(false);
    }
    if (!leaf || !leaf.view || !leaf.view.containerEl) {
        if (typeof Notice !== "undefined") {
            new Notice("Rechte Sidebar konnte nicht geöffnet werden.", 4000);
        }
        return false;
    }

    if (typeof app.workspace.revealLeaf === "function") {
        app.workspace.revealLeaf(leaf);
    }

    const container = leaf.view.containerEl;
    container.innerHTML = "";
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.height = "100%";
    container.style.minHeight = "0";
    container.style.overflow = "hidden";

    const root = document.createElement("div");
    root.setAttribute(SIDEBAR_VIEW_MARKER, "1");
    root.style.cssText = `
        display: flex; flex-direction: column; flex: 1 1 0; height: 100%; min-height: 0; width: 100%;
        overflow: hidden;
        background: var(--background-secondary);
        color: var(--text-normal);
        font-family: var(--font-interface, -apple-system, BlinkMacSystemFont, sans-serif);
        box-sizing: border-box;
    `;

    // Header
    const header = document.createElement("div");
    header.style.cssText = `
        flex-shrink: 0;
        padding: 10px 12px; border-bottom: 1px solid var(--background-modifier-border);
        background: var(--background-primary); display: flex; flex-direction: column; gap: 8px;
        box-sizing: border-box;
    `;

    const titleRow = document.createElement("div");
    titleRow.style.cssText = "display: flex; justify-content: space-between; align-items: center; gap: 8px;";

    const titleEl = document.createElement("div");
    titleEl.style.cssText = "font-weight: 600; font-size: 0.95em; color: var(--text-normal);";
    titleEl.textContent = "Callouts";

    const countBadge = document.createElement("span");
    countBadge.style.cssText = "font-size: 0.78em; color: var(--text-muted); padding: 1px 7px; border-radius: 999px; border: 1px solid var(--background-modifier-border); background: var(--background-secondary);";

    titleRow.appendChild(titleEl);
    titleRow.appendChild(countBadge);
    header.appendChild(titleRow);

    if (payload.filterSummary) {
        const subFilter = document.createElement("div");
        subFilter.style.cssText = "font-size: 0.78em; color: var(--text-muted); line-height: 1.35;";
        subFilter.textContent = payload.filterSummary;
        header.appendChild(subFilter);
    }

    // Live search + callout-type filter + status filter
    const ctrlRow = document.createElement("div");
    ctrlRow.style.cssText = "display: flex; gap: 6px; align-items: center; flex-wrap: wrap;";

    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.placeholder = "Callouts durchsuchen...";
    searchInput.style.cssText = "flex: 1; min-width: 110px; padding: 4px 8px; font-size: 0.82em; border-radius: var(--input-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--background-modifier-form-field, var(--background-primary)); color: var(--text-normal);";

    // Build distinct callout types from loaded results
    const sidebarTypeCounts = new Map();
    for (const item of payload.questions || []) {
        const ct = item.calloutType || "question";
        sidebarTypeCounts.set(ct, (sidebarTypeCounts.get(ct) || 0) + 1);
    }
    const sortedSidebarTypes = Array.from(sidebarTypeCounts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"));

    const typeSel = document.createElement("select");
    typeSel.style.cssText = "padding: 4px 6px; font-size: 0.8em; border-radius: var(--input-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--background-modifier-form-field, var(--background-primary)); color: var(--text-normal);";
    const allTypeOpt = document.createElement("option");
    allTypeOpt.value = "all";
    allTypeOpt.textContent = "Alle Typen";
    typeSel.appendChild(allTypeOpt);
    for (const [tName, tCount] of sortedSidebarTypes) {
        const o = document.createElement("option");
        o.value = tName;
        o.textContent = `[!${tName}] (${tCount})`;
        typeSel.appendChild(o);
    }

    const statusSel = document.createElement("select");
    statusSel.style.cssText = "padding: 4px 6px; font-size: 0.8em; border-radius: var(--input-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--background-modifier-form-field, var(--background-primary)); color: var(--text-normal);";
    for (const optDef of [
        { v: "all", l: "Alle" },
        { v: "open", l: "Offen / Leer" },
        { v: "answered", l: "Mit Inhalt" }
    ]) {
        const o = document.createElement("option");
        o.value = optDef.v;
        o.textContent = optDef.l;
        statusSel.appendChild(o);
    }

    ctrlRow.appendChild(searchInput);
    ctrlRow.appendChild(typeSel);
    ctrlRow.appendChild(statusSel);
    header.appendChild(ctrlRow);

    // Action bar
    const actionRow = document.createElement("div");
    actionRow.style.cssText = "display: flex; gap: 6px; align-items: center; flex-wrap: wrap;";

    const mkSmallBtn = (label, primary = false) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.style.cssText = primary
            ? "padding: 4px 9px; font-size: 0.78em; font-weight: 600; border-radius: var(--button-radius, 5px); border: none; background: var(--interactive-accent); color: var(--text-on-accent, #ffffff); cursor: pointer;"
            : "padding: 4px 8px; font-size: 0.78em; font-weight: 500; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-secondary)); color: var(--text-normal); cursor: pointer;";
        return b;
    };

    const btnToggleAll = mkSmallBtn("Alle aufklappen");
    actionRow.appendChild(btnToggleAll);

    if (typeof payload.onEditFilters === "function") {
        const btnFilter = mkSmallBtn("Filter");
        btnFilter.addEventListener("click", () => payload.onEditFilters());
        actionRow.appendChild(btnFilter);
    }
    if (typeof payload.onSaveNote === "function") {
        const btnSave = mkSmallBtn("Als Note", true);
        btnSave.addEventListener("click", () => payload.onSaveNote(getVisibleQuestions()));
        actionRow.appendChild(btnSave);
    }

    header.appendChild(actionRow);
    root.appendChild(header);

    // Scrollable questions list (block layout inside flex: 1 1 0 + min-height: 0 prevents vertical card squishing)
    const listEl = document.createElement("div");
    listEl.style.cssText = "flex: 1 1 0; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 10px 10px 20px 10px; display: block; box-sizing: border-box;";
    root.appendChild(listEl);

    let allExpanded = false;
    const expandedSet = new Set();

    function getVisibleQuestions() {
        const qStr = searchInput.value.trim().toLowerCase();
        const st = statusSel.value;
        const tpVal = typeSel.value;
        return payload.questions.filter(q => {
            if (tpVal !== "all" && (q.calloutType || "question") !== tpVal) return false;
            if (st === "open" && q.hasAnswer) return false;
            if (st === "answered" && !q.hasAnswer) return false;
            if (!qStr) return true;
            return (
                q.title.toLowerCase().includes(qStr) ||
                q.body.toLowerCase().includes(qStr) ||
                q.noteTitle.toLowerCase().includes(qStr) ||
                (q.calloutType || "").toLowerCase().includes(qStr)
            );
        });
    }

    async function renderList() {
        const visible = getVisibleQuestions();
        countBadge.textContent = `${visible.length} / ${payload.questions.length}`;
        listEl.innerHTML = "";

        if (visible.length === 0) {
            const empty = document.createElement("div");
            empty.style.cssText = "padding: 20px 10px; text-align: center; color: var(--text-muted); font-size: 0.85em;";
            empty.textContent = "Keine Callouts für diese Auswahl.";
            listEl.appendChild(empty);
            return;
        }

        for (let idx = 0; idx < visible.length; idx++) {
            const q = visible[idx];
            const cType = q.calloutType || "question";
            const itemKey = `${q.notePath}:${q.line}`;
            const isOpen = allExpanded || expandedSet.has(itemKey);

            const card = document.createElement("div");
            card.style.cssText = `
                display: block; flex-shrink: 0; width: 100%; margin-bottom: 8px;
                border: 1px solid var(--background-modifier-border);
                border-radius: var(--radius-m, 6px);
                background: var(--background-primary);
                box-sizing: border-box;
            `;

            const cardHdr = document.createElement("div");
            cardHdr.style.cssText = "padding: 8px 10px; cursor: pointer; display: flex; flex-direction: column; gap: 5px; box-sizing: border-box;";

            const qTop = document.createElement("div");
            qTop.style.cssText = "display: flex; align-items: flex-start; gap: 6px; min-width: 0;";

            const chev = document.createElement("button");
            chev.type = "button";
            chev.title = isOpen ? "Inhalt einklappen" : "Inhalt aufklappen";
            chev.style.cssText = "background: transparent; border: none; padding: 0 3px; color: var(--text-muted); font-size: 0.9em; flex-shrink: 0; margin-top: 1px; cursor: pointer; user-select: none; line-height: 1.3;";
            chev.textContent = isOpen ? "▾" : "▸";

            const qTitleEl = document.createElement("div");
            qTitleEl.style.cssText = "flex: 1 1 auto; min-width: 0; font-size: 0.86em; font-weight: 600; color: var(--text-normal); line-height: 1.4; overflow-wrap: break-word; word-break: break-word;";
            await renderMarkdownNative(app, tp, q.title, qTitleEl, q.notePath);
            if (typeof qTitleEl.querySelectorAll === "function") {
                for (const p of qTitleEl.querySelectorAll("p")) {
                    p.style.margin = "0";
                }
            }

            qTop.appendChild(chev);
            qTop.appendChild(qTitleEl);

            const metaRow = document.createElement("div");
            metaRow.style.cssText = "display: flex; justify-content: space-between; align-items: center; gap: 6px; padding-left: 18px; min-width: 0; font-size: 0.76em; color: var(--text-muted);";

            const srcBtn = document.createElement("button");
            srcBtn.type = "button";
            srcBtn.textContent = `${q.noteTitle} · Z. ${q.line + 1}`;
            srcBtn.title = `Öffnen: ${q.notePath} (Zeile ${q.line + 1})`;
            srcBtn.style.cssText = "flex: 1 1 auto; min-width: 0; background: transparent; border: none; padding: 0; color: var(--text-muted); cursor: pointer; text-align: left; font-size: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-decoration: underline;";
            srcBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                openNoteAtLine(app, q.notePath, q.line, leaf);
            });

            const badgeGroup = document.createElement("div");
            badgeGroup.style.cssText = "display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;";

            const typeBadge = document.createElement("span");
            typeBadge.style.cssText = "padding: 1px 5px; border-radius: var(--radius-s, 4px); background: var(--background-secondary); border: 1px solid var(--background-modifier-border); color: var(--text-muted); font-family: var(--font-monospace, monospace); font-size: 0.92em;";
            typeBadge.textContent = `[!${cType}]`;

            const statusTag = document.createElement("span");
            statusTag.style.cssText = `padding: 1px 6px; border-radius: var(--radius-s, 4px); border: 1px solid ${q.hasAnswer ? "var(--background-modifier-border)" : "var(--interactive-accent)"}; color: ${q.hasAnswer ? "var(--text-muted)" : "var(--text-normal)"}; font-weight: ${q.hasAnswer ? "400" : "600"};`;
            statusTag.textContent = cType === "question"
                ? (q.hasAnswer ? "Beantwortet" : "Offen")
                : (q.hasAnswer ? "Inhalt" : "Leer");

            badgeGroup.appendChild(typeBadge);
            badgeGroup.appendChild(statusTag);

            metaRow.appendChild(srcBtn);
            metaRow.appendChild(badgeGroup);

            cardHdr.appendChild(qTop);
            cardHdr.appendChild(metaRow);
            card.appendChild(cardHdr);

            const bodyWrap = document.createElement("div");
            bodyWrap.style.cssText = `
                display: ${isOpen ? "block" : "none"};
                padding: 8px 10px 10px 14px;
                border-top: 1px solid var(--background-modifier-border);
                background: var(--background-secondary);
                font-size: 0.84em; line-height: 1.45;
                overflow-x: auto; overflow-wrap: break-word;
                border-radius: 0 0 var(--radius-m, 6px) var(--radius-m, 6px);
                box-sizing: border-box;
            `;
            if (q.hasAnswer) {
                await renderMarkdownNative(app, tp, q.body, bodyWrap, q.notePath);
            } else {
                const noAns = document.createElement("div");
                noAns.style.cssText = "color: var(--text-muted); font-style: italic;";
                noAns.textContent = cType === "question" ? "Noch keine Antwort eingetragen." : "Kein Callout-Inhalt eingetragen.";
                bodyWrap.appendChild(noAns);
            }
            card.appendChild(bodyWrap);

            chev.addEventListener("click", (e) => {
                e.stopPropagation();
                if (expandedSet.has(itemKey)) {
                    expandedSet.delete(itemKey);
                    bodyWrap.style.display = "none";
                    chev.textContent = "▸";
                    chev.title = "Inhalt aufklappen";
                } else {
                    expandedSet.add(itemKey);
                    bodyWrap.style.display = "block";
                    chev.textContent = "▾";
                    chev.title = "Inhalt einklappen";
                }
            });

            cardHdr.addEventListener("click", () => {
                openNoteAtLine(app, q.notePath, q.line, leaf);
            });

            listEl.appendChild(card);
        }
    }

    btnToggleAll.addEventListener("click", () => {
        allExpanded = !allExpanded;
        expandedSet.clear();
        btnToggleAll.textContent = allExpanded ? "Alle einklappen" : "Alle aufklappen";
        renderList();
    });
    searchInput.addEventListener("input", () => renderList());
    typeSel.addEventListener("change", () => renderList());
    statusSel.addEventListener("change", () => renderList());

    container.appendChild(root);
    await renderList();
    return true;
}

// ============================================================================
// 6. INTERACTIVE FILTER & OUTPUT MODAL (NATIVE OBSIDIAN STYLE, NO EMOJIS)
// ============================================================================

/**
 * Formats a concise human-readable filter summary string.
 *
 * @param {object} state
 * @returns {string}
 */
function buildFilterSummary(state) {
    const parts = [];
    for (const cf of state.typeFilters || []) {
        parts.push(`${cf.negated ? "-" : ""}[!${cf.value}]`);
    }
    for (const tf of state.tagFilters || []) {
        parts.push(`${tf.negated ? "-" : ""}#${tf.value}`);
    }
    for (const uf of state.upFilters || []) {
        parts.push(`${uf.negated ? "-" : ""}up:${uf.value}`);
    }
    if (state.upRecursive && (state.upFilters || []).length > 0) {
        parts.push("rekursiv");
    }
    if (state.createdPreset && state.createdPreset !== "all") {
        if (state.createdPreset === "custom") {
            const range = `${state.createdFrom || "..."} .. ${state.createdTo || "..."}`;
            parts.push(`created:${range}`);
        } else {
            parts.push(`created:${state.createdPreset}`);
        }
    }
    if (state.status && state.status !== "all") {
        parts.push(state.status === "open" ? "Nur offen/leer" : "Nur mit Inhalt");
    }
    return parts.length > 0 ? parts.join(" · ") : "Alle Callouts";
}

/**
 * Opens the Obsidian-native Filter & Output Modal for all Obsidian callouts (`[!type]`).
 *
 * @param {object} app
 * @param {object} tp
 * @param {object} vaultIndex
 * @param {object} [initialState={}]
 * @returns {Promise<object|null>}
 */
function openQuestionFilterModal(app, tp, vaultIndex, initialState = {}) {
    return new Promise((resolve) => {
        if (typeof document === "undefined") {
            resolve(null);
            return;
        }

        const templates = listVaultTemplates(app, initialState.templateFolder);
        const folders = listVaultFolders(app);

        const state = {
            typeFilters: Array.isArray(initialState.typeFilters)
                ? initialState.typeFilters.map(t => typeof t === "string" ? { value: t.toLowerCase(), negated: false } : { value: String(t.value).toLowerCase(), negated: Boolean(t.negated) })
                : [],
            tagFilters: Array.isArray(initialState.tagFilters) ? [...initialState.tagFilters] : [],
            upFilters: Array.isArray(initialState.upFilters) ? [...initialState.upFilters] : [],
            upRecursive: initialState.upRecursive !== undefined ? Boolean(initialState.upRecursive) : true,
            createdPreset: initialState.createdPreset || "all",
            createdFrom: initialState.createdFrom || "",
            createdTo: initialState.createdTo || "",
            status: initialState.status || "all",
            templatePath: initialState.templatePath || "",
            targetFolder: initialState.targetFolder || "",
            noteTitle: initialState.noteTitle || "Callout-Sammlung",
            useTimestamp: initialState.useTimestamp !== undefined ? Boolean(initialState.useTimestamp) : true,
            groupBy: initialState.groupBy || "note"
        };

        const getCreatedCriteria = () => {
            if (state.createdPreset === "all") return null;
            if (state.createdPreset === "custom") {
                return { from: state.createdFrom, to: state.createdTo };
            }
            return { expr: state.createdPreset };
        };

        const getCurrentCriteria = () => ({
            typeFilters: state.typeFilters,
            tagFilters: state.tagFilters,
            upFilters: state.upFilters,
            upRecursive: state.upRecursive,
            created: getCreatedCriteria(),
            status: state.status
        });

        // Overlay & Modal shell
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

        // Header
        const header = document.createElement("div");
        header.style.cssText = `
            display: flex; justify-content: space-between; align-items: center; gap: 12px;
            padding: 12px 18px; background: var(--background-secondary);
            border-bottom: 1px solid var(--background-modifier-border);
        `;
        const titleEl = document.createElement("div");
        titleEl.style.cssText = "font-size: 1.02em; font-weight: 600; color: var(--text-normal);";
        titleEl.textContent = "Callouts suchen & filtern";

        const btnClose = document.createElement("button");
        btnClose.type = "button";
        btnClose.textContent = "×";
        btnClose.title = "Schließen";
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

        let livePreviewTimer = null;
        const previewStatus = document.createElement("div");
        previewStatus.style.cssText = "font-size: 0.86em; color: var(--text-muted); padding: 8px 12px; border-radius: var(--radius-m, 6px); border: 1px solid var(--background-modifier-border); background: var(--background-secondary);";
        let lastCollection = { questions: [], matchedNotesCount: 0, notesWithQuestionsCount: 0, calloutTypeCounts: [] };
        let availableVaultTypes = [];
        let renderTypePills = () => {};

        async function refreshLiveCount() {
            previewStatus.textContent = "Zähle passende Callouts...";
            const res = await collectFilteredQuestions(app, vaultIndex, getCurrentCriteria());
            lastCollection = res;
            if (availableVaultTypes.length === 0 && res.calloutTypeCounts?.length > 0) {
                availableVaultTypes = res.calloutTypeCounts;
            }
            renderTypePills(res.calloutTypeCounts || availableVaultTypes);
            previewStatus.textContent = `${res.questions.length} Callout${res.questions.length === 1 ? "" : "s"} in ${res.notesWithQuestionsCount} von ${res.matchedNotesCount} gefilterten Notizen gefunden.`;
        }

        function scheduleRefresh() {
            if (livePreviewTimer) clearTimeout(livePreviewTimer);
            livePreviewTimer = setTimeout(() => { refreshLiveCount(); }, 90);
        }

        function buildChipFilterSection({ label, placeholder, datalistId, suggestions, listRef, extraControl }) {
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
                        scheduleRefresh();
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
            for (const [val] of suggestions.slice(0, 150)) {
                const o = document.createElement("option");
                o.value = val;
                dl.appendChild(o);
            }

            const addBtn = document.createElement("button");
            addBtn.type = "button";
            addBtn.textContent = "Hinzufügen";
            addBtn.style.cssText = "padding: 5px 11px; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-primary)); color: var(--text-normal); cursor: pointer; font-size: 0.83em;";

            const commitInput = () => {
                let raw = inp.value.trim();
                if (!raw) return;
                let negated = false;
                if (raw.startsWith("-") || raw.startsWith("!")) {
                    negated = true;
                    raw = raw.slice(1).trim();
                }
                raw = raw.replace(/^#/, "").trim();
                if (!raw) return;
                const dup = listRef.some(x => x.value.toLowerCase() === raw.toLowerCase() && x.negated === negated);
                if (!dup) listRef.push({ value: raw, negated });
                inp.value = "";
                renderChips();
                scheduleRefresh();
            };

            addBtn.addEventListener("click", commitInput);
            inp.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    commitInput();
                }
            });

            row.appendChild(inp);
            row.appendChild(addBtn);
            box.appendChild(chipWrap);
            box.appendChild(row);
            box.appendChild(dl);
            renderChips();
            return box;
        }

        // 0. Callout-Type filter (clickable vault callout pills + custom/negated input)
        const typeCard = document.createElement("div");
        typeCard.style.cssText = cardStyle;

        const typeHdr = document.createElement("div");
        typeHdr.style.cssText = "display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap;";
        const typeLbl = document.createElement("label");
        typeLbl.style.cssText = "font-size: 0.84em; font-weight: 600; color: var(--text-normal);";
        typeLbl.textContent = "Callout-Typen (leer = alle verfügbaren Callouts; Klick zum Filtern oder '-typ' zum Ausschließen):";
        typeHdr.appendChild(typeLbl);
        typeCard.appendChild(typeHdr);

        const typePillsWrap = document.createElement("div");
        typePillsWrap.style.cssText = "display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px;";
        typeCard.appendChild(typePillsWrap);

        const typeCustomRow = document.createElement("div");
        typeCustomRow.style.cssText = "display: flex; gap: 6px;";
        const typeInp = document.createElement("input");
        typeInp.type = "text";
        typeInp.placeholder = "Weiteren Callout-Typ eingeben (z. B. question, warning, -todo)...";
        typeInp.setAttribute("list", "qcallout-types-list");
        typeInp.style.cssText = `${inputStyle} flex: 1;`;

        const typeDl = document.createElement("datalist");
        typeDl.id = "qcallout-types-list";

        const typeAddBtn = document.createElement("button");
        typeAddBtn.type = "button";
        typeAddBtn.textContent = "Hinzufügen";
        typeAddBtn.style.cssText = "padding: 5px 11px; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-primary)); color: var(--text-normal); cursor: pointer; font-size: 0.83em;";

        const commitTypeInput = () => {
            let raw = typeInp.value.trim();
            if (!raw) return;
            let negated = false;
            if (raw.startsWith("-") || raw.startsWith("!")) {
                negated = true;
                raw = raw.slice(1).trim();
            }
            raw = raw.replace(/^\[!|\]$/g, "").trim().toLowerCase();
            if (!raw) return;
            const existingIdx = state.typeFilters.findIndex(x => x.value === raw);
            if (existingIdx >= 0) {
                state.typeFilters[existingIdx].negated = negated;
            } else {
                state.typeFilters.push({ value: raw, negated });
            }
            typeInp.value = "";
            renderTypePills(lastCollection.calloutTypeCounts || availableVaultTypes);
            scheduleRefresh();
        };

        typeAddBtn.addEventListener("click", commitTypeInput);
        typeInp.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                commitTypeInput();
            }
        });

        typeCustomRow.appendChild(typeInp);
        typeCustomRow.appendChild(typeAddBtn);
        typeCard.appendChild(typeCustomRow);
        typeCard.appendChild(typeDl);

        renderTypePills = (countsList = []) => {
            typePillsWrap.innerHTML = "";
            typeDl.innerHTML = "";

            const allBtn = document.createElement("button");
            allBtn.type = "button";
            const isAllActive = state.typeFilters.length === 0;
            allBtn.textContent = "Alle Typen";
            allBtn.style.cssText = isAllActive
                ? "padding: 3px 9px; font-size: 0.8em; font-weight: 600; border-radius: var(--radius-s, 4px); border: 1px solid var(--interactive-accent); background: var(--interactive-accent); color: var(--text-on-accent, #ffffff); cursor: pointer;"
                : "padding: 3px 9px; font-size: 0.8em; font-weight: 500; border-radius: var(--radius-s, 4px); border: 1px solid var(--background-modifier-border); background: var(--background-primary); color: var(--text-muted); cursor: pointer;";
            allBtn.addEventListener("click", () => {
                if (state.typeFilters.length > 0) {
                    state.typeFilters.length = 0;
                    renderTypePills(countsList);
                    scheduleRefresh();
                }
            });
            typePillsWrap.appendChild(allBtn);

            const knownMap = new Map(countsList);
            for (const tf of state.typeFilters) {
                if (!knownMap.has(tf.value)) knownMap.set(tf.value, 0);
            }

            for (const [tName, tCount] of knownMap.entries()) {
                const o = document.createElement("option");
                o.value = tName;
                typeDl.appendChild(o);

                const activeEntry = state.typeFilters.find(x => x.value === tName);
                const pill = document.createElement("button");
                pill.type = "button";
                const prefix = activeEntry?.negated ? "-" : "";
                pill.textContent = `${prefix}[!${tName}] (${tCount})`;
                if (activeEntry) {
                    pill.style.cssText = activeEntry.negated
                        ? "padding: 3px 9px; font-size: 0.8em; font-weight: 600; border-radius: var(--radius-s, 4px); border: 1px solid var(--text-error, var(--background-modifier-border)); background: var(--background-modifier-hover); color: var(--text-normal); cursor: pointer;"
                        : "padding: 3px 9px; font-size: 0.8em; font-weight: 600; border-radius: var(--radius-s, 4px); border: 1px solid var(--interactive-accent); background: var(--interactive-accent); color: var(--text-on-accent, #ffffff); cursor: pointer;";
                } else {
                    pill.style.cssText = "padding: 3px 9px; font-size: 0.8em; font-weight: 500; border-radius: var(--radius-s, 4px); border: 1px solid var(--background-modifier-border); background: var(--background-primary); color: var(--text-normal); cursor: pointer;";
                }
                pill.addEventListener("click", () => {
                    const idx = state.typeFilters.findIndex(x => x.value === tName);
                    if (idx >= 0) {
                        state.typeFilters.splice(idx, 1);
                    } else {
                        state.typeFilters.push({ value: tName, negated: false });
                    }
                    renderTypePills(countsList);
                    scheduleRefresh();
                });
                typePillsWrap.appendChild(pill);
            }
        };

        body.appendChild(typeCard);

        // 1. Tags filter
        body.appendChild(buildChipFilterSection({
            label: "Tags (UND-verknüpft, mit '-' negierbar, z. B. physik oder -archiv):",
            placeholder: "Tag eingeben und Enter drücken...",
            datalistId: "qcallout-tags-list",
            suggestions: vaultIndex.allTags,
            listRef: state.tagFilters
        }));

        // 2. `up` filter + recursive checkbox
        const recLabel = document.createElement("label");
        recLabel.style.cssText = "display: inline-flex; align-items: center; gap: 5px; font-size: 0.8em; color: var(--text-muted); cursor: pointer;";
        const recCb = document.createElement("input");
        recCb.type = "checkbox";
        recCb.checked = state.upRecursive;
        recCb.addEventListener("change", () => {
            state.upRecursive = recCb.checked;
            scheduleRefresh();
        });
        recLabel.appendChild(recCb);
        recLabel.appendChild(document.createTextNode("Unterthemen (rekursiv) einschließen"));

        body.appendChild(buildChipFilterSection({
            label: "Oberthema / up (UND-verknüpft, mit '-' negierbar):",
            placeholder: "up-Notiz eingeben und Enter drücken...",
            datalistId: "qcallout-up-list",
            suggestions: vaultIndex.allUps,
            listRef: state.upFilters,
            extraControl: recLabel
        }));

        // 3. Created Date Range + Answer Status
        const dateStatusCard = document.createElement("div");
        dateStatusCard.style.cssText = cardStyle;

        const dsGrid = document.createElement("div");
        dsGrid.style.cssText = "display: grid; grid-template-columns: 1.3fr 1fr; gap: 10px;";

        const dateCol = document.createElement("div");
        const dateLbl = document.createElement("label");
        dateLbl.style.cssText = labelStyle;
        dateLbl.textContent = "Erstellungszeitraum (created):";

        const presetSel = document.createElement("select");
        presetSel.style.cssText = `${inputStyle} width: 100%;`;
        for (const p of [
            { v: "all", l: "Alle Zeiträume" },
            { v: "heute", l: "Heute" },
            { v: ">=7d", l: "Letzte 7 Tage" },
            { v: ">=30d", l: "Letzte 30 Tage" },
            { v: ">=90d", l: "Letzte 90 Tage" },
            { v: ">=180d", l: "Letzte 6 Monate" },
            { v: "custom", l: "Eigener Zeitraum (Von .. Bis)" }
        ]) {
            const o = document.createElement("option");
            o.value = p.v;
            o.textContent = p.l;
            if (p.v === state.createdPreset) o.selected = true;
            presetSel.appendChild(o);
        }

        const customDateRow = document.createElement("div");
        customDateRow.style.cssText = `display: ${state.createdPreset === "custom" ? "grid" : "none"}; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px;`;

        const fromInp = document.createElement("input");
        fromInp.type = "text";
        fromInp.placeholder = "Von (z. B. 01.10.2026 oder 14d)";
        fromInp.value = state.createdFrom;
        fromInp.style.cssText = `${inputStyle} width: 100%;`;

        const toInp = document.createElement("input");
        toInp.type = "text";
        toInp.placeholder = "Bis (z. B. 26.11.2026 oder heute)";
        toInp.value = state.createdTo;
        toInp.style.cssText = `${inputStyle} width: 100%;`;

        customDateRow.appendChild(fromInp);
        customDateRow.appendChild(toInp);

        presetSel.addEventListener("change", () => {
            state.createdPreset = presetSel.value;
            customDateRow.style.display = state.createdPreset === "custom" ? "grid" : "none";
            scheduleRefresh();
        });
        fromInp.addEventListener("input", () => { state.createdFrom = fromInp.value; scheduleRefresh(); });
        toInp.addEventListener("input", () => { state.createdTo = toInp.value; scheduleRefresh(); });

        dateCol.appendChild(dateLbl);
        dateCol.appendChild(presetSel);
        dateCol.appendChild(customDateRow);

        const statusCol = document.createElement("div");
        const statusLbl = document.createElement("label");
        statusLbl.style.cssText = labelStyle;
        statusLbl.textContent = "Inhalt- / Antwort-Status:";
        const statusSel = document.createElement("select");
        statusSel.style.cssText = `${inputStyle} width: 100%;`;
        for (const sOpt of [
            { v: "all", l: "Alle Callouts" },
            { v: "open", l: "Nur offen / leer (ohne Inhalt)" },
            { v: "answered", l: "Nur mit Inhalt / beantwortet" }
        ]) {
            const o = document.createElement("option");
            o.value = sOpt.v;
            o.textContent = sOpt.l;
            if (sOpt.v === state.status) o.selected = true;
            statusSel.appendChild(o);
        }
        statusSel.addEventListener("change", () => {
            state.status = statusSel.value;
            scheduleRefresh();
        });
        statusCol.appendChild(statusLbl);
        statusCol.appendChild(statusSel);

        dsGrid.appendChild(dateCol);
        dsGrid.appendChild(statusCol);
        dateStatusCard.appendChild(dsGrid);
        body.appendChild(dateStatusCard);

        // Live match count bar
        body.appendChild(previewStatus);

        // 4. Note generation options (Template, Folder, Title, Grouping)
        const noteCard = document.createElement("div");
        noteCard.style.cssText = cardStyle;

        const noteCardTitle = document.createElement("div");
        noteCardTitle.style.cssText = labelStyle;
        noteCardTitle.textContent = "Optionen für Note-Generierung (Callouts direkt unter Frontmatter):";
        noteCard.appendChild(noteCardTitle);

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
        tplInp.setAttribute("list", "qcallout-tpl-list");
        tplInp.style.cssText = `${inputStyle} width: 100%;`;

        const tplDl = document.createElement("datalist");
        tplDl.id = "qcallout-tpl-list";
        for (const t of templates) {
            const o = document.createElement("option");
            o.value = t.label;
            tplDl.appendChild(o);
        }

        tplInp.addEventListener("input", () => {
            const clean = tplInp.value.trim().toLowerCase();
            if (!clean) {
                state.templatePath = "";
                return;
            }
            const match = templates.find(t => t.label.toLowerCase() === clean || t.path.toLowerCase() === clean);
            state.templatePath = match ? match.path : "";
        });

        const AbstractSuggestCls = tp?.obsidian?.AbstractInputSuggest;
        if (typeof AbstractSuggestCls === "function") {
            try {
                class CalloutTemplateSuggest extends AbstractSuggestCls {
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
                new CalloutTemplateSuggest(app, tplInp);
            } catch (_) {}
        }

        const grpSel = document.createElement("select");
        grpSel.style.cssText = `${inputStyle} width: 100%;`;
        for (const g of [
            { v: "note", l: "Gruppierung: Nach Notiz" },
            { v: "up", l: "Gruppierung: Nach Oberthema (up)" },
            { v: "type", l: "Gruppierung: Nach Callout-Typ ([!type])" },
            { v: "flat", l: "Gruppierung: Flache Liste" }
        ]) {
            const o = document.createElement("option");
            o.value = g.v;
            o.textContent = g.l;
            if (g.v === state.groupBy) o.selected = true;
            grpSel.appendChild(o);
        }
        grpSel.addEventListener("change", () => { state.groupBy = grpSel.value; });

        const titleInp = document.createElement("input");
        titleInp.type = "text";
        titleInp.placeholder = "Notiztitel (z. B. Callout-Sammlung)";
        titleInp.value = state.noteTitle;
        titleInp.style.cssText = `${inputStyle} width: 100%;`;
        titleInp.addEventListener("input", () => { state.noteTitle = titleInp.value; });

        const folderInp = document.createElement("input");
        folderInp.type = "text";
        folderInp.placeholder = "Zielordner (leer = Vault-Root)";
        folderInp.value = state.targetFolder;
        folderInp.setAttribute("list", "qcallout-folders-list");
        folderInp.style.cssText = `${inputStyle} width: 100%;`;
        folderInp.addEventListener("input", () => { state.targetFolder = folderInp.value; });

        const folderDl = document.createElement("datalist");
        folderDl.id = "qcallout-folders-list";
        for (const f of folders) {
            if (!f) continue;
            const o = document.createElement("option");
            o.value = f;
            folderDl.appendChild(o);
        }

        noteGrid.appendChild(tplInp);
        noteGrid.appendChild(grpSel);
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

        // Footer with both output mode buttons
        const footer = document.createElement("div");
        footer.style.cssText = `
            display: flex; justify-content: flex-end; align-items: center; gap: 8px; flex-wrap: wrap;
            padding: 12px 18px; border-top: 1px solid var(--background-modifier-border);
            background: var(--background-secondary);
        `;

        const btnNote = document.createElement("button");
        btnNote.type = "button";
        btnNote.textContent = "Note generieren";
        btnNote.style.cssText = "padding: 7px 14px; border-radius: var(--button-radius, 5px); border: 1px solid var(--background-modifier-border); background: var(--interactive-normal, var(--background-primary)); color: var(--text-normal); cursor: pointer; font-weight: 500; font-size: 0.88em;";

        const btnSidebar = document.createElement("button");
        btnSidebar.type = "button";
        btnSidebar.textContent = "In Sidebar öffnen";
        btnSidebar.style.cssText = "padding: 7px 15px; border-radius: var(--button-radius, 5px); border: none; background: var(--interactive-accent); color: var(--text-on-accent, #ffffff); cursor: pointer; font-weight: 600; font-size: 0.88em;";

        btnNote.addEventListener("click", async () => {
            const col = await collectFilteredQuestions(app, vaultIndex, getCurrentCriteria());
            if (col.questions.length === 0) {
                if (typeof Notice !== "undefined") new Notice("Keine passenden Callouts gefunden.", 3500);
                return;
            }
            const summary = buildFilterSummary(state);
            const createdFile = await generateQuestionsNote(app, tp, col.questions, {
                templatePath: state.templatePath,
                targetFolder: state.targetFolder,
                noteTitle: state.noteTitle,
                useTimestamp: state.useTimestamp,
                groupBy: state.groupBy,
                filterSummary: summary
            });
            closeModal({ mode: "note", count: col.questions.length, file: createdFile, state });
        });

        btnSidebar.addEventListener("click", async () => {
            const col = await collectFilteredQuestions(app, vaultIndex, getCurrentCriteria());
            if (col.questions.length === 0) {
                if (typeof Notice !== "undefined") new Notice("Keine passenden Callouts gefunden.", 3500);
                return;
            }
            const summary = buildFilterSummary(state);
            closeModal({ mode: "sidebar", count: col.questions.length, state });
            await openQuestionsInRightSidebar(app, tp, {
                questions: col.questions,
                filterSummary: summary,
                onEditFilters: () => {
                    openQuestionFilterModal(app, tp, vaultIndex, state);
                },
                onSaveNote: async (visibleQuestions) => {
                    if (!visibleQuestions || visibleQuestions.length === 0) return;
                    await generateQuestionsNote(app, tp, visibleQuestions, {
                        templatePath: state.templatePath,
                        targetFolder: state.targetFolder,
                        noteTitle: state.noteTitle,
                        useTimestamp: state.useTimestamp,
                        groupBy: state.groupBy,
                        filterSummary: summary
                    });
                }
            });
        });

        footer.appendChild(btnNote);
        footer.appendChild(btnSidebar);
        modal.appendChild(footer);

        document.body.appendChild(overlay);
        refreshLiveCount();
    });
}

// ============================================================================
// 7. MAIN ENTRY POINT
// ============================================================================

/**
 * Main entry point for filtering and displaying vault callouts.
 *
 * @param {object} tp
 * @param {object} [options={}]
 * @returns {Promise<object>}
 */
function findQuestionCallouts(tp, options = {}) {
    const promise = (async () => {
        const app = tp?.app || (typeof window !== "undefined" ? window.app : null);
        if (!app || !app.vault) {
            throw new Error("Obsidian App/Vault nicht verfügbar.");
        }

        const vaultIndex = buildQuestionVaultIndex(app, options);

        // Programmatic / test mode
        if (options.skipPrompt || typeof document === "undefined") {
            const col = await collectFilteredQuestions(app, vaultIndex, {
                typeFilters: options.typeFilters || options.calloutTypes || [],
                tagFilters: options.tagFilters || [],
                upFilters: options.upFilters || [],
                upRecursive: options.upRecursive !== undefined ? Boolean(options.upRecursive) : true,
                created: options.created || null,
                status: options.status || "all"
            });

            if (options.mode === "note" && col.questions.length > 0) {
                const createdFile = await generateQuestionsNote(app, tp, col.questions, options);
                return {
                    ...col,
                    file: createdFile,
                    toString: () => "",
                    valueOf: () => "",
                    [Symbol.toPrimitive]: () => ""
                };
            }

            return {
                ...col,
                toString: () => "",
                valueOf: () => "",
                [Symbol.toPrimitive]: () => ""
            };
        }

        const res = await openQuestionFilterModal(app, tp, vaultIndex, options);
        return {
            ...(res || {}),
            toString: () => "",
            valueOf: () => "",
            [Symbol.toPrimitive]: () => ""
        };
    })();

    promise.toString = () => "";
    promise.valueOf = () => "";
    if (typeof Symbol !== "undefined" && Symbol.toPrimitive) {
        promise[Symbol.toPrimitive] = () => "";
    }

    return promise;
}

module.exports = findQuestionCallouts;
module.exports.extractCallouts = extractCallouts;
module.exports.extractQuestionCallouts = extractQuestionCallouts;
module.exports.normalizeCalloutTypeFilters = normalizeCalloutTypeFilters;
module.exports.discoverVaultCalloutTypes = discoverVaultCalloutTypes;
module.exports.parseFlexibleDateMs = parseFlexibleDateMs;
module.exports.matchesCreatedFilter = matchesCreatedFilter;
module.exports.buildQuestionVaultIndex = buildQuestionVaultIndex;
module.exports.matchesUpTarget = matchesUpTarget;
module.exports.filterNotesByMetadata = filterNotesByMetadata;
module.exports.collectFilteredQuestions = collectFilteredQuestions;
module.exports.formatQuestionsMarkdown = formatQuestionsMarkdown;
module.exports.insertQuestionsIntoTemplate = insertQuestionsIntoTemplate;
module.exports.resolveTemplaterPlaceholders = resolveTemplaterPlaceholders;
module.exports.generateQuestionsNote = generateQuestionsNote;
module.exports.openQuestionsInRightSidebar = openQuestionsInRightSidebar;
module.exports.openQuestionFilterModal = openQuestionFilterModal;
