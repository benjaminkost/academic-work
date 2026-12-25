"use strict";

/**
 * Academic Work — Centralized 3-Tier Template Rendering Engine
 *
 * Tier 1: Templater plugin (`templater-obsidian`) via `templater.parse_template(config, content)`
 * Tier 2: Obsidian Core `Templates` plugin (`app.internalPlugins.plugins.templates`)
 * Tier 3: Built-in Standalone Fallback + YAML Frontmatter Sanitizer
 *
 * Security: Never uses `eval()` or `new Function()`.
 * Only templates are rendered through this engine — never extracted note body content.
 */

const CURSOR_MARKER_REGEX = /<%[\s*_~-]*tp\.file\.cursor\([^)]*\)[\s*_~-]*%>/i;
const SPLIT_MARKER_REGEX = /<%[\s*_~-]*tp\.file\.cursor\([^)]*\)[\s*_~-]*%>|%%CONTENT%%|<!--\s*content\s*-->/i;
const CURSOR_SENTINEL = "%%__AW_CURSOR_SPLIT__%%";

/**
 * Detects which template engines are installed and enabled in the current Obsidian app.
 *
 * @param {object} app
 * @returns {{
 *   hasTemplater: boolean,
 *   templater: object|null,
 *   templaterPlugin: object|null,
 *   hasCoreTemplates: boolean,
 *   coreDateFormat: string,
 *   coreTimeFormat: string
 * }}
 */
function detectAvailableTemplateEngines(app) {
    const templaterPlugin = app?.plugins?.plugins?.["templater-obsidian"] || null;
    const templater = templaterPlugin?.templater || null;
    const hasTemplater = Boolean(templater && typeof templater.parse_template === "function");

    const coreTplPlugin = app?.internalPlugins?.plugins?.templates || null;
    const hasCoreTemplates = Boolean(coreTplPlugin && coreTplPlugin.enabled);
    const coreDateFormat = coreTplPlugin?.instance?.options?.dateFormat || "YYYY-MM-DD";
    const coreTimeFormat = coreTplPlugin?.instance?.options?.timeFormat || "HH:mm";

    return {
        hasTemplater,
        templater,
        templaterPlugin,
        hasCoreTemplates,
        coreDateFormat,
        coreTimeFormat
    };
}

/**
 * Formats a Date using `window.moment` when available, otherwise using a deterministic JS formatter.
 *
 * @param {string} pattern
 * @param {Date} [now]
 * @returns {string}
 */
function formatDateWithPattern(pattern, now = new Date()) {
    const fmt = String(pattern || "YYYY-MM-DD");
    const d = now instanceof Date ? now : new Date(now);
    if (typeof window !== "undefined" && typeof window.moment === "function") {
        try {
            return window.moment(d).format(fmt);
        } catch (_) {
            // Fall through to manual formatter
        }
    }
    const pad2 = n => String(n).padStart(2, "0");
    const tokens = {
        YYYY: String(d.getFullYear()),
        YY: String(d.getFullYear()).slice(-2),
        MM: pad2(d.getMonth() + 1),
        M: String(d.getMonth() + 1),
        DD: pad2(d.getDate()),
        D: String(d.getDate()),
        HH: pad2(d.getHours()),
        H: String(d.getHours()),
        mm: pad2(d.getMinutes()),
        m: String(d.getMinutes()),
        ss: pad2(d.getSeconds()),
        s: String(d.getSeconds())
    };
    return fmt.replace(/YYYY|YY|MM|DD|HH|mm|ss|M|D|H|m|s/g, tok => tokens[tok] ?? tok);
}

/**
 * Tier 2: Resolves Obsidian Core Templates placeholders:
 * `{{title}}`, `{{date}}`, `{{date:FORMAT}}`, `{{time}}`, `{{time:FORMAT}}`.
 *
 * @param {string} content
 * @param {{ title?: string, fileName?: string, dateFormat?: string, timeFormat?: string, now?: Date }} [ctx]
 * @returns {string}
 */
function resolveCoreTemplatePlaceholders(content, ctx = {}) {
    let out = String(content || "");
    if (!out.includes("{{")) return out;

    const now = ctx.now instanceof Date ? ctx.now : new Date();
    const title = String(ctx.title ?? ctx.fileName ?? "");
    const dateFormat = ctx.dateFormat || "YYYY-MM-DD";
    const timeFormat = ctx.timeFormat || "HH:mm";

    out = out.replace(/\{\{\s*title\s*\}\}/gi, title);
    out = out.replace(/\{\{\s*date\s*\}\}/gi, () => formatDateWithPattern(dateFormat, now));
    out = out.replace(/\{\{\s*date:([^}]+)\}\}/gi, (_m, fmt) => formatDateWithPattern(fmt.trim(), now));
    out = out.replace(/\{\{\s*time\s*\}\}/gi, () => formatDateWithPattern(timeFormat, now));
    out = out.replace(/\{\{\s*time:([^}]+)\}\}/gi, (_m, fmt) => formatDateWithPattern(fmt.trim(), now));

    return out;
}

/**
 * Tier 3: Built-in standalone fallback resolver for common Templater `<% tp.* %>` expressions
 * and standard `{{title}}`/`{{date}}`/`{{time}}` placeholders.
 *
 * @param {string} content
 * @param {{
 *   fileName?: string,
 *   rawTitle?: string,
 *   folderPath?: string,
 *   folder?: string,
 *   now?: Date,
 *   dateFormat?: string,
 *   timeFormat?: string,
 *   preserveCursor?: boolean
 * }} [ctx]
 * @returns {string}
 */
function resolveFallbackTemplaterPlaceholders(content, ctx = {}) {
    let out = String(content || "");
    if (!out) return "";

    const now = ctx.now instanceof Date ? ctx.now : new Date();
    const fileName = String(ctx.fileName || "");
    const rawTitle = String(
        ctx.rawTitle ||
        (fileName.includes(" - ") ? fileName.split(" - ").slice(1).join(" - ") : fileName)
    );
    const folderPath = String(ctx.folderPath ?? ctx.folder ?? "").replace(/^\/+|\/+$/g, "");
    const folderName = folderPath ? (folderPath.split("/").pop() || "") : "";
    const fullPath = folderPath ? `${folderPath}/${fileName}.md` : `${fileName}.md`;

    // 1. Date / Creation Date / Last Modified Date
    out = out.replace(
        /<%[\s_-]*tp\.date\.now\(\s*(?:["']([^"']*)["'])?\s*\)[\s_-]*%>/gi,
        (_m, fmt) => formatDateWithPattern(fmt || "YYYY-MM-DD", now)
    );
    out = out.replace(
        /<%[\s_-]*tp\.file\.(?:creation_date|last_modified_date)\(\s*(?:["']([^"']*)["'])?\s*\)[\s_-]*%>/gi,
        (_m, fmt) => formatDateWithPattern(fmt || "YYYY-MM-DD HH:mm", now)
    );

    // 2. Title expressions
    out = out.replace(
        /<%[\s_-]*tp\.file\.title\.split\(\s*["']\s*-\s*["']\s*\)\s*(?:\[1\]|\.slice\(1\)\.join\([^)]*\)|\.at\(-1\))[\s_-]*%>/gi,
        rawTitle
    );
    out = out.replace(/<%[\s_-]*tp\.file\.title[\s_-]*%>/gi, fileName);

    // 3. Folder / Path expressions
    out = out.replace(/<%[\s_-]*tp\.file\.folder\(\s*true\s*\)[\s_-]*%>/gi, folderPath);
    out = out.replace(/<%[\s_-]*tp\.file\.folder\(\s*(?:false)?\s*\)[\s_-]*%>/gi, folderName);
    out = out.replace(/<%[\s_-]*tp\.file\.path\(\s*(?:true|false)?\s*\)[\s_-]*%>/gi, fullPath);

    // 4. Cursor placeholder (strip unless caller explicitly wants to preserve it for splitting)
    if (!ctx.preserveCursor) {
        out = out.replace(/<%[\s*_~-]*tp\.file\.cursor\([^)]*\)[\s*_~-]*%>/gi, "");
    }

    // 5. Also resolve Core Template placeholders (`{{title}}`, `{{date}}`, `{{time}}`)
    out = resolveCoreTemplatePlaceholders(out, {
        title: fileName,
        dateFormat: ctx.dateFormat || "YYYY-MM-DD",
        timeFormat: ctx.timeFormat || "HH:mm",
        now
    });

    return out;
}

/**
 * Sanitizes any remaining unresolved `<% ... %>` Templater tags inside YAML frontmatter
 * so that the resulting note ALWAYS has valid YAML frontmatter.
 *
 * Body content outside the leading `--- ... ---` frontmatter block is never modified.
 *
 * @param {string} content
 * @returns {string}
 */
function sanitizeUnresolvedFrontmatterTemplater(content) {
    const normalized = String(content || "").replace(/\r\n?/g, "\n");
    const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---([ \t]*(?:\n|$))/);
    if (!fmMatch) return normalized;

    let fmBody = fmMatch[1];
    if (!fmBody.includes("<%")) return normalized;

    // 1. Remove any multi-line or inline `<% ... %>` directly after a YAML key's colon
    //    e.g. `aliases:<% (m => ...) %>` -> `aliases:`
    fmBody = fmBody.replace(
        /^([ \t]*(?:["'][^"'\n]+["']|[A-Za-z0-9_ .-]+):)[ \t]*<%[\s\S]*?%>[ \t]*$/gm,
        "$1"
    );

    // 2. Remove any YAML list items that still contain unresolved `<% ... %>`
    fmBody = fmBody.replace(/^[ \t]*-[ \t]*.*<%[\s\S]*?%>.*\n?/gm, "");

    // 3. Remove any standalone lines that still contain `<% ... %>`
    fmBody = fmBody.replace(/^.*<%[\s\S]*?%>.*\n?/gm, "");

    // Clean trailing blank line inside frontmatter if created by removals
    fmBody = fmBody.replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "");

    const closing = fmMatch[2];
    const rest = normalized.slice(fmMatch[0].length);
    return `---\n${fmBody}\n---${closing}${rest}`;
}

/**
 * Renders a template string using the 3-tier fallback chain:
 *   Tier 1: Templater (`templater-obsidian`)
 *   Tier 2: Obsidian Core `Templates` plugin
 *   Tier 3: Built-in Standalone Fallback + YAML Frontmatter Sanitizer
 *
 * @param {object} app
 * @param {object|null} templateFile
 * @param {string} rawContent
 * @param {{
 *   fileName?: string,
 *   rawTitle?: string,
 *   folderPath?: string,
 *   folder?: string,
 *   now?: Date,
 *   preserveCursor?: boolean,
 *   silent?: boolean
 * }} [ctx]
 * @returns {Promise<{ content: string, engineUsed: "templater"|"core-templates"|"fallback", templaterFailed: boolean }>}
 */
async function renderTemplateContent(app, templateFile, rawContent, ctx = {}) {
    const normalizedRaw = String(rawContent || "").replace(/\r\n?/g, "\n");
    if (!normalizedRaw) {
        return { content: "", engineUsed: "fallback", templaterFailed: false };
    }

    const now = ctx.now instanceof Date ? ctx.now : new Date();
    const fileName = String(ctx.fileName || "");
    const rawTitle = String(
        ctx.rawTitle ||
        (fileName.includes(" - ") ? fileName.split(" - ").slice(1).join(" - ") : fileName)
    );
    const folderPath = String(ctx.folderPath ?? ctx.folder ?? "").replace(/^\/+|\/+$/g, "");
    const preserveCursor = Boolean(ctx.preserveCursor);
    const silent = Boolean(ctx.silent);

    const engines = detectAvailableTemplateEngines(app);
    let templaterFailed = false;

    // Protect cursor marker if caller wants to split on it after rendering
    let inputContent = normalizedRaw;
    let hadCursorMarker = false;
    if (preserveCursor && CURSOR_MARKER_REGEX.test(inputContent)) {
        hadCursorMarker = true;
        inputContent = inputContent.replace(CURSOR_MARKER_REGEX, CURSOR_SENTINEL);
    }

    // --- Tier 1: Templater (`templater-obsidian`) ---
    if (engines.hasTemplater && inputContent.includes("<%")) {
        try {
            const targetPath = folderPath ? `${folderPath}/${fileName}.md` : `${fileName}.md`;
            const parentFolder = folderPath
                ? (app?.vault?.getAbstractFileByPath?.(folderPath) || { path: folderPath, name: folderPath.split("/").pop() || "" })
                : (app?.vault?.getRoot?.() || { path: "/", name: "" });

            const virtualTargetFile = {
                basename: fileName,
                name: `${fileName}.md`,
                path: targetPath,
                extension: "md",
                parent: parentFolder,
                stat: { ctime: now.getTime(), mtime: now.getTime(), size: 0 }
            };

            const runningConfig = {
                template_file: templateFile || null,
                target_file: virtualTargetFile,
                run_mode: 0
            };

            let rendered = await engines.templater.parse_template(runningConfig, inputContent);
            rendered = String(rendered ?? "").replace(/\r\n?/g, "\n");

            // Guard against `tp.file.title.split(" - ")[1]` evaluating to "undefined" when timestamp is off
            if (!fileName.includes(" - ")) {
                rendered = rendered.replace(/^([ \t]*-[ \t]*)(["']?)undefined\2[ \t]*$/gm, `$1$2${rawTitle}$2`);
            }

            // If Core Templates is also enabled and template has hybrid `{{...}}` placeholders, resolve them too
            if (engines.hasCoreTemplates && rendered.includes("{{")) {
                rendered = resolveCoreTemplatePlaceholders(rendered, {
                    title: fileName,
                    dateFormat: engines.coreDateFormat,
                    timeFormat: engines.coreTimeFormat,
                    now
                });
            }

            // Sanitize any leftover unresolved `<%` inside frontmatter just in case
            if (rendered.includes("<%")) {
                rendered = sanitizeUnresolvedFrontmatterTemplater(rendered);
            }

            return { content: rendered, engineUsed: "templater", templaterFailed: false };
        } catch (err) {
            templaterFailed = true;
            if (typeof console !== "undefined" && console.warn) {
                console.warn("[Academic Work] Templater-Ausführung fehlgeschlagen, nutze Fallback:", err);
            }
            if (!silent && typeof Notice !== "undefined") {
                new Notice("Templater-Fehler im Template – nutze automatischen Fallback.");
            }
        }
    }

    // --- Tier 2: Obsidian Core Templates plugin ---
    if (engines.hasCoreTemplates) {
        let rendered = resolveCoreTemplatePlaceholders(inputContent, {
            title: fileName,
            dateFormat: engines.coreDateFormat,
            timeFormat: engines.coreTimeFormat,
            now
        });

        // If the template also contains Templater syntax, resolve common expressions & sanitize frontmatter
        if (rendered.includes("<%")) {
            rendered = resolveFallbackTemplaterPlaceholders(rendered, {
                fileName,
                rawTitle,
                folderPath,
                now,
                dateFormat: engines.coreDateFormat,
                timeFormat: engines.coreTimeFormat,
                preserveCursor: true // sentinel already protects cursor if needed
            });
            rendered = sanitizeUnresolvedFrontmatterTemplater(rendered);
        }

        if (!preserveCursor && hadCursorMarker) {
            rendered = rendered.replaceAll(CURSOR_SENTINEL, "");
        }

        return { content: rendered, engineUsed: "core-templates", templaterFailed };
    }

    // --- Tier 3: Built-in Standalone Fallback + YAML Sanitizer ---
    let rendered = resolveFallbackTemplaterPlaceholders(inputContent, {
        fileName,
        rawTitle,
        folderPath,
        now,
        preserveCursor: true
    });
    rendered = sanitizeUnresolvedFrontmatterTemplater(rendered);
    if (!preserveCursor && hadCursorMarker) {
        rendered = rendered.replaceAll(CURSOR_SENTINEL, "");
    }

    return { content: rendered, engineUsed: "fallback", templaterFailed };
}

/**
 * Formats an alias value safely for YAML frontmatter (quotes when special YAML chars are present).
 *
 * @param {string} alias
 * @returns {string}
 */
function formatYamlAliasValue(alias) {
    const s = String(alias || "").trim();
    if (!s) return '""';
    const needsQuotes =
        /[:#\[\]{},&*!|>'"%@`\\]/.test(s) ||
        /^(?:true|false|null|yes|no|on|off|~)$/i.test(s) ||
        /^-?\d+(?:\.\d+)?$/.test(s) ||
        /^[-?](\s|$)/.test(s);
    return needsQuotes ? JSON.stringify(s) : s;
}

/**
 * Normalizes a YAML alias value (stripping surrounding quotes) for duplicate comparison.
 *
 * @param {string} rawVal
 * @returns {string}
 */
function normalizeAliasForCompare(rawVal) {
    let s = String(rawVal || "").trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        if (s.startsWith('"')) {
            try {
                s = JSON.parse(s);
            } catch (_) {
                s = s.slice(1, -1);
            }
        } else {
            s = s.slice(1, -1).replace(/''/g, "'");
        }
    }
    return String(s).trim();
}

/**
 * Smart-merges aliases into YAML frontmatter without creating duplicates.
 * Recognizes quoted (`"Titel"`, `'Titel'`) and unquoted (`Titel`) aliases as identical,
 * cleans inline `aliases:<% ... %>` leftovers, and safely YAML-quotes new aliases when needed.
 *
 * @param {string} content
 * @param {string[]} aliases
 * @param {string} [labelField="aliases"]
 * @returns {string}
 */
function mergeAliasesIntoFrontmatter(content, aliases, labelField = "aliases") {
    if (!Array.isArray(aliases) || aliases.length === 0) return content;
    const keyName = String(labelField || "aliases").trim();
    if (!keyName) return content;
    const escapedKey = keyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const cleanAliases = aliases
        .map(a => String(a || "").trim())
        .filter(Boolean);
    if (cleanAliases.length === 0) return content;

    const normalized = String(content || "").replace(/\r\n?/g, "\n");
    const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---([ \t]*(?:\n|$))/);
    if (!fmMatch) return normalized;

    let fmBody = fmMatch[1];
    const closing = fmMatch[2];
    const rest = normalized.slice(fmMatch[0].length);

    // Match `<keyName>:` line (with optional inline value or subsequent `- ...` list lines)
    const aliasesBlockRegex = new RegExp(`^${escapedKey}:[ \\t]*([^\\n]*)(?:\\n((?:[ \\t]+-[^\\n]*(?:\\n|$))*))?`, "m");
    const match = fmBody.match(aliasesBlockRegex);

    if (match) {
        const inlineVal = (match[1] || "").trim();
        const blockLinesRaw = match[2] || "";

        const keptLines = [];
        const existingNorm = new Set();

        // Parse inline flow array e.g. `aliases: [A, "B"]` or plain scalar (ignore `[]` or `<% ... %>`)
        if (inlineVal && !inlineVal.includes("<%") && inlineVal !== "[]") {
            if (inlineVal.startsWith("[") && inlineVal.endsWith("]")) {
                const inner = inlineVal.slice(1, -1).trim();
                if (inner) {
                    const parts = inner.split(",").map(p => p.trim()).filter(Boolean);
                    for (const part of parts) {
                        const norm = normalizeAliasForCompare(part);
                        if (norm && !existingNorm.has(norm)) {
                            existingNorm.add(norm);
                            keptLines.push(`  - ${formatYamlAliasValue(norm)}`);
                        }
                    }
                }
            } else {
                const norm = normalizeAliasForCompare(inlineVal);
                if (norm && !existingNorm.has(norm)) {
                    existingNorm.add(norm);
                    keptLines.push(`  - ${formatYamlAliasValue(norm)}`);
                }
            }
        }

        // Parse existing list items
        for (const line of blockLinesRaw.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.includes("<%")) continue;
            const itemMatch = trimmed.match(/^-\s*(.*)$/);
            if (itemMatch) {
                const norm = normalizeAliasForCompare(itemMatch[1]);
                if (norm) {
                    existingNorm.add(norm);
                    keptLines.push(line);
                }
            }
        }

        // Append missing aliases
        for (const alias of cleanAliases) {
            const norm = normalizeAliasForCompare(alias);
            if (norm && !existingNorm.has(norm)) {
                existingNorm.add(norm);
                keptLines.push(`  - ${formatYamlAliasValue(norm)}`);
            }
        }

        const hadTrailingNewline = match[0].endsWith("\n");
        const replacement = keptLines.length > 0
            ? `${keyName}:\n${keptLines.join("\n")}${hadTrailingNewline ? "\n" : ""}`
            : `${keyName}:${hadTrailingNewline ? "\n" : ""}`;

        fmBody = fmBody.replace(aliasesBlockRegex, replacement);
    } else {
        const newLines = cleanAliases.map(a => `  - ${formatYamlAliasValue(a)}`).join("\n");
        fmBody = `${fmBody}\n${keyName}:\n${newLines}`;
    }

    return `---\n${fmBody}\n---${closing}${rest}`;
}

/**
 * Sets `"created date"` in YAML frontmatter ONLY if the field exists and is currently empty
 * or still contains an unresolved `<% ... %>` / `{{...}}` placeholder.
 * Preserves values already rendered by Templater or Core Templates.
 *
 * @param {string} content
 * @param {string} timestamp
 * @returns {string}
 */
function fillCreatedDateIfEmpty(content, timestamp) {
    if (!timestamp) return content;
    const normalized = String(content || "").replace(/\r\n?/g, "\n");
    const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---([ \t]*(?:\n|$))/);
    if (!fmMatch) return normalized;

    let fmBody = fmMatch[1];
    const closing = fmMatch[2];
    const rest = normalized.slice(fmMatch[0].length);

    const createdDateRegex = /^([ \t]*["']?created date:?["']?:)[ \t]*([^\n]*)$/im;
    if (createdDateRegex.test(fmBody)) {
        fmBody = fmBody.replace(createdDateRegex, (fullMatch, keyPart, valPart) => {
            const trimmedVal = String(valPart || "").trim().replace(/^["']|["']$/g, "").trim();
            if (!trimmedVal || trimmedVal.includes("<%") || trimmedVal.includes("{{")) {
                return `"created date": ${timestamp}`;
            }
            return fullMatch;
        });
    }

    return `---\n${fmBody}\n---${closing}${rest}`;
}

/**
 * Splits an already-rendered template string into `{ templateStart, templateEnd }`
 * based on a split configuration (cursor/content marker, chosen heading title, or after metadata).
 *
 * @param {string} renderedContent
 * @param {{ mode?: "marker"|"heading"|"after_metadata", headingTitle?: string|null }} [splitConfig]
 * @returns {{ templateStart: string, templateEnd: string }}
 */
function splitRenderedTemplate(renderedContent, splitConfig = {}) {
    const normalized = String(renderedContent || "").replace(/\r\n?/g, "\n");

    // 1. Cursor sentinel or explicit content marker
    if (normalized.includes(CURSOR_SENTINEL)) {
        const idx = normalized.indexOf(CURSOR_SENTINEL);
        return {
            templateStart: normalized.slice(0, idx),
            templateEnd: normalized.slice(idx + CURSOR_SENTINEL.length)
        };
    }
    const markerMatch = normalized.match(SPLIT_MARKER_REGEX);
    if (markerMatch) {
        return {
            templateStart: normalized.slice(0, markerMatch.index),
            templateEnd: normalized.slice(markerMatch.index + markerMatch[0].length)
        };
    }

    // 2. Split after YAML frontmatter
    let templateStart = "";
    let templateEnd = "";
    const fmMatch = normalized.match(/^---\n[\s\S]*?\n---[ \t]*(\n|$)/);
    if (fmMatch) {
        templateStart = fmMatch[0].endsWith("\n") ? fmMatch[0] : fmMatch[0] + "\n";
        templateEnd = normalized.slice(fmMatch[0].length);
    } else {
        templateStart = normalized;
        templateEnd = "";
    }

    // 3. Optional split directly under a chosen heading in templateEnd
    if (splitConfig && splitConfig.mode === "heading" && splitConfig.headingTitle) {
        const targetTitle = String(splitConfig.headingTitle).trim();
        let offset = 0;
        let inFence = false;
        for (const line of templateEnd.split("\n")) {
            const lineEnd = offset + line.length + 1;
            if (/^\s*(?:>\s*)*(```|~~~)/.test(line)) {
                inFence = !inFence;
            } else if (!inFence) {
                const m = line.match(/^\s*(#+)\s+(.*)$/);
                if (m && m[2].trim() === targetTitle) {
                    const cut = Math.min(lineEnd, templateEnd.length);
                    let head = templateEnd.slice(0, cut);
                    if (!head.endsWith("\n")) head += "\n";
                    return {
                        templateStart: templateStart + head,
                        templateEnd: templateEnd.slice(cut)
                    };
                }
            }
            offset = lineEnd;
        }
    }

    return { templateStart, templateEnd };
}

module.exports = {
    CURSOR_SENTINEL,
    SPLIT_MARKER_REGEX,
    detectAvailableTemplateEngines,
    formatDateWithPattern,
    resolveCoreTemplatePlaceholders,
    resolveFallbackTemplaterPlaceholders,
    sanitizeUnresolvedFrontmatterTemplater,
    renderTemplateContent,
    formatYamlAliasValue,
    normalizeAliasForCompare,
    mergeAliasesIntoFrontmatter,
    fillCreatedDateIfEmpty,
    splitRenderedTemplate
};
