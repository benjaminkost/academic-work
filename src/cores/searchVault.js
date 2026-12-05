"use strict";

/**
 * Core Module: searchVault
 *
 * Hybrid Academic Vault Search (Metadata + Lexical/Fuzzy/Stemming + LaTeX Formula +
 * Optional Local Neural Bi-Encoder / Vector DB).
 *
 * Contains zero personal paths or vault-specific identifiers. Works standalone on any
 * Obsidian vault via live in-memory indexing, and optionally attaches a local
 * vector index directory if present in the vault or configured in settings.
 */

const IGNORED_LATEX_CMDS = new Set([
    "left", "right", "bigl", "bigr", "Bigl", "Bigr", "big", "Big",
    "mathrm", "text", "mathbf", "mathit", "mathsf", "mathcal", "operatorname",
    "quad", "qquad", "displaystyle", "textstyle", "scriptstyle",
    "begin", "end", "align", "aligned", "array", "matrix",
    "underbrace", "overbrace", "color", "textcolor", "boxed",
    "hspace", "vspace", "phantom", "vphantom", "hphantom", "limits", "nolimits"
]);

const GERMAN_STOPWORDS = new Set([
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einer", "einem", "einen", "eines",
    "und", "oder", "aber", "wenn", "dann", "weil", "dass", "als", "wie", "für", "fuer", "mit",
    "von", "aus", "bei", "nach", "über", "ueber", "unter", "vor", "zwischen", "durch", "gegen",
    "ohne", "um", "an", "auf", "in", "im", "am", "zum", "zur", "vom", "beim", "ist", "sind",
    "war", "waren", "wird", "werden", "wurde", "wurden", "hat", "haben", "hatte", "kann", "können",
    "koennen", "muss", "müssen", "muessen", "soll", "sollen", "auch", "nicht", "nur", "noch",
    "schon", "so", "sich", "es", "man", "wir", "ihr", "sie", "er", "diese", "dieser", "dieses",
    "diesem", "diesen", "jede", "jeder", "jedes", "alle", "folgt", "gelten", "gilt", "sowie",
    "bzw", "dabei", "somit", "also", "hier", "dort", "immer", "sei", "seien", "welche", "welcher",
    "welches", "wann", "warum", "wieso", "woher", "gibt", "zeigen", "zeigt", "erklärt", "erklaert"
]);

function stripTimestampPrefix(title) {
    if (!title || typeof title !== "string") return "";
    return title.replace(/^\d{8,14}\s*-\s*/, "").trim();
}

function extractStructuralMathTokens(text) {
    const tokens = [];
    if (!text || typeof text !== "string") return tokens;

    let norm = text;
    norm = norm.replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr)\b/g, "");
    norm = norm.replace(/e\^\{(\s*-?\s*)j/g, "e^{$1i");
    norm = norm.replace(/\bd\\tau\b/g, "dt");
    norm = norm.replace(/2\s*\\pi\s*f\b/g, "\\omega");

    if (/\\int_\{?\s*-\\infty\s*\}?\^\{?\s*\\infty\s*\}?|\\int_\{?\s*\\mathbb\{R\}\s*\}?/.test(norm)) {
        tokens.push("STRUCT:INT_INF");
    }
    if (/\\int[\s\S]{1,80}\\int/.test(norm)) {
        tokens.push("STRUCT:DBL_INT");
    }
    if (/\\int/.test(norm)) {
        tokens.push("STRUCT:INTEGRAL");
    }
    if (/e\^\{\s*-\s*i\s*(?:\\omega|k\s*\\omega|\d)/.test(norm)) {
        tokens.push("STRUCT:FOURIER_FWD");
    }
    if (/e\^\{\s*\+?\s*i\s*(?:\\omega|k\s*\\omega|\d)/.test(norm)) {
        tokens.push("STRUCT:FOURIER_INV");
    }
    if (/\\delta\s*\(/.test(norm)) {
        tokens.push("STRUCT:DIRAC");
    }
    if (/\\partial/.test(norm)) {
        tokens.push("STRUCT:PARTIAL");
    }
    if (/\\frac\s*\{\s*\\partial\^?2?/.test(norm)) {
        tokens.push("STRUCT:PDE_DERIV");
    }
    if (/\\sum/.test(norm)) {
        tokens.push("STRUCT:SUM");
    }
    if (/\\prod/.test(norm)) {
        tokens.push("STRUCT:PROD");
    }
    if (/\\lim_\{[^}]*\\to\s*\\infty/.test(norm)) {
        tokens.push("STRUCT:LIM_INF");
    }
    if (/P\s*\([^)]*\|/.test(norm)) {
        tokens.push("STRUCT:PROB_COND");
    }
    if (/\\cap\b/.test(norm)) {
        tokens.push("STRUCT:PROB_CAP");
    }
    if (/\\cup\b/.test(norm)) {
        tokens.push("STRUCT:PROB_CUP");
    }
    if (/\\langle/.test(norm)) {
        tokens.push("STRUCT:INNER_PROD");
    }
    if (/\|\||\\\|/.test(norm)) {
        tokens.push("STRUCT:NORM");
    }
    if (/\\binom|\\begin\{pmatrix\}|\\begin\{bmatrix\}/.test(norm)) {
        tokens.push("STRUCT:MATRIX_BINOM");
    }
    if (/\\sqrt/.test(norm)) {
        tokens.push("STRUCT:SQRT");
    }
    if (/\\mathrel\{\\circ|\\mathcal\{F\}/.test(norm)) {
        tokens.push("STRUCT:FOURIER_OP");
    }

    const cmdRegex = /\\([a-zA-Z]{2,20})/g;
    let m;
    while ((m = cmdRegex.exec(norm)) !== null) {
        const cmd = m[1].toLowerCase();
        if (!IGNORED_LATEX_CMDS.has(cmd)) {
            tokens.push(`CMD:${cmd}`);
        }
    }

    const symRegex = /\b([a-zA-Z])_\{?([a-zA-Z0-9,]{1,6})\}?/g;
    while ((m = symRegex.exec(norm)) !== null) {
        const baseSym = m[1].toLowerCase();
        const subSym = m[2].toLowerCase().replace(/[^a-z0-9]/g, "");
        if (subSym) {
            tokens.push(`SYM:${baseSym}_${subSym.slice(0, 3)}`);
            tokens.push(`SYM_BASE:${baseSym}_sub`);
        }
    }

    const opRegex = /(\\int|\\sum|\\prod|\\frac|\\partial|\\delta|\\sqrt|\\lim|\\infty|\\omega|\\pi|\\cap|\\cup|\\leq|\\geq|=|\+|-)/g;
    const opSkeleton = [];
    while ((m = opRegex.exec(norm)) !== null) {
        opSkeleton.push(m[1]);
    }
    if (opSkeleton.length >= 2) {
        for (let i = 0; i < opSkeleton.length - 1; i++) {
            tokens.push(`OP2:${opSkeleton[i]}_${opSkeleton[i + 1]}`);
        }
        for (let i = 0; i < opSkeleton.length - 2; i++) {
            tokens.push(`OP3:${opSkeleton[i]}_${opSkeleton[i + 1]}_${opSkeleton[i + 2]}`);
        }
    }

    return tokens;
}

function tokenizeTextAndMath(text, isTitleOrAlias = false) {
    const counts = new Map();
    if (!text || typeof text !== "string") return counts;

    const addCount = (tok, val) => {
        counts.set(tok, (counts.get(tok) || 0) + val);
    };

    const weightMult = isTitleOrAlias ? 2.5 : 1.0;

    if (/[\\$^_={}()|<>]/.test(text)) {
        const mathTokens = extractStructuralMathTokens(text);
        for (const mt of mathTokens) {
            addCount(mt, 1.8 * weightMult);
        }
    }

    const textForWords = text.toLowerCase().replace(/\\[a-zA-Z]+/g, " ");
    const wordMatches = textForWords.match(/[a-zäöüß0-9]{2,35}/g) || [];

    let prevWord = null;
    for (const w of wordMatches) {
        if (GERMAN_STOPWORDS.has(w) || /^\d+$/.test(w)) {
            continue;
        }
        addCount(`W:${w}`, 1.0 * weightMult);

        if (prevWord !== null) {
            addCount(`BG:${prevWord}_${w}`, 0.8 * weightMult);
        }
        prevWord = w;

        if (w.length >= 5) {
            const padded = `#${w}#`;
            for (let i = 0; i <= padded.length - 4; i++) {
                addCount(`C4:${padded.slice(i, i + 4)}`, 0.35 * weightMult);
            }
            if (w.length >= 7) {
                for (let i = 0; i <= padded.length - 5; i++) {
                    addCount(`C5:${padded.slice(i, i + 5)}`, 0.35 * weightMult);
                }
            }
        }
    }

    return counts;
}

function readBalancedBraceGroup(str, openIdx) {
    if (!str || str[openIdx] !== "{") return null;
    let depth = 0;
    for (let i = openIdx; i < str.length; i++) {
        if (str[i] === "\\" && i + 1 < str.length) {
            i++;
            continue;
        }
        if (str[i] === "{") depth++;
        else if (str[i] === "}") {
            depth--;
            if (depth === 0) {
                return { content: str.slice(openIdx + 1, i), endIdx: i + 1 };
            }
        }
    }
    return null;
}

function convertLatexFracsToSlash(str) {
    if (!str || !str.includes("frac")) return str || "";
    let s = str;
    let guard = 0;
    const fracRe = /\\(?:d|t)?frac\b/;
    while (guard++ < 25) {
        const m = fracRe.exec(s);
        if (!m) break;
        let idx = m.index + m[0].length;
        while (idx < s.length && /\s/.test(s[idx])) idx++;
        const numGrp = readBalancedBraceGroup(s, idx);
        if (!numGrp) break;
        let idx2 = numGrp.endIdx;
        while (idx2 < s.length && /\s/.test(s[idx2])) idx2++;
        const denGrp = readBalancedBraceGroup(s, idx2);
        if (!denGrp) break;

        const num = convertLatexFracsToSlash(numGrp.content.trim());
        const den = convertLatexFracsToSlash(denGrp.content.trim());
        const numWrapped = /[+-]/.test(num) ? `(${num})` : num;
        const denWrapped = /[+-/*\s]/.test(den) && !/^[\\a-zA-Z0-9_^]+$/.test(den) ? `(${den})` : den;
        s = s.slice(0, m.index) + `${numWrapped}/${denWrapped}` + s.slice(denGrp.endIdx);
    }
    return s;
}

function stripLatexStyleWrappers(str) {
    if (!str) return "";
    let s = str;
    let guard = 0;
    const wrapRe = /\\(?:vec|mathbf|boldsymbol|mathrm|text|mathit|mathsf|hat|bar|overline|underline|tilde|dot|ddot|check|operatorname)\b/;
    while (guard++ < 40) {
        const m = wrapRe.exec(s);
        if (!m) break;
        let idx = m.index + m[0].length;
        while (idx < s.length && /\s/.test(s[idx])) idx++;
        if (s[idx] === "{") {
            const grp = readBalancedBraceGroup(s, idx);
            if (!grp) break;
            s = s.slice(0, m.index) + grp.content + s.slice(grp.endIdx);
        } else {
            s = s.slice(0, m.index) + s.slice(idx);
        }
    }
    return s;
}

function canonicalizeFormula(raw) {
    if (!raw || typeof raw !== "string") return "";
    let s = raw.trim();
    s = s.replace(/^\$\$?|\$\$?$/g, "").trim();
    s = s.replace(/^\{\}|\{\}$/g, "").trim();
    s = s.replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|displaystyle|textstyle|quad|qquad|,|;|!)\b/g, "");
    s = s.replace(/\\[,;!]/g, "");

    s = stripLatexStyleWrappers(s);
    s = convertLatexFracsToSlash(s);

    s = s
        .replace(/\\varepsilon\b/g, "\\epsilon")
        .replace(/\\varphi\b/g, "\\phi")
        .replace(/\\vartheta\b/g, "\\theta")
        .replace(/\\varrho\b/g, "\\rho")
        .replace(/ε/g, "\\epsilon")
        .replace(/ω/g, "\\omega")
        .replace(/Ω/g, "\\omega")
        .replace(/π/g, "\\pi")
        .replace(/μ/g, "\\mu")
        .replace(/φ/g, "\\phi")
        .replace(/ρ/g, "\\rho")
        .replace(/σ/g, "\\sigma")
        .replace(/∇/g, "\\nabla")
        .replace(/∫/g, "\\int")
        .replace(/∑/g, "\\sum")
        .replace(/∞/g, "\\infty")
        .replace(/·|×/g, "");

    s = s.replace(/\^\{([A-Za-z0-9+-]{1,3})\}/g, "^$1");
    s = s.replace(/_\{([A-Za-z0-9,]{1,3})\}/g, "_$1");
    s = s.replace(/\\sqrt\{([^}]+)\}/g, "sqrt($1)");

    s = s.replace(/e\^\{?(\s*-?\s*)j/g, "e^{$1i");
    s = s.replace(/\bd\\tau\b/g, "dt");
    s = s.replace(/\b\\tau\b/g, "t");
    s = s.replace(/2\s*\\pi\s*f\b/g, "\\omega");
    s = s.replace(/\\cdot|\\times|\*/g, "");
    s = s.replace(/\s+/g, "");
    s = s.replace(/\(([a-zA-Z0-9_\\]+)\)\//g, "$1/").replace(/\/\(([a-zA-Z0-9_\\]+)\)/g, "/$1");
    return s.toLowerCase();
}

function computeFormulaSimilarity(query, noteMeta) {
    const formulas = [];
    if (Array.isArray(noteMeta.af) && noteMeta.af.length > 0) {
        formulas.push(...noteMeta.af);
    } else if (noteMeta.f) {
        formulas.push(noteMeta.f);
    }
    if (formulas.length === 0) return { score: 0, matchedFormula: "" };

    const qCanon = canonicalizeFormula(query);
    if (qCanon.length < 3) return { score: 0, matchedFormula: formulas[0] || "" };

    const qVariants = [qCanon];
    const eqParts = qCanon.split("=");
    if (eqParts.length === 2 && eqParts[0].length >= 1 && eqParts[1].length >= 1) {
        qVariants.push(`${eqParts[1]}=${eqParts[0]}`);
    }

    const qGrams = new Set();
    for (let i = 0; i <= qCanon.length - 3; i++) {
        qGrams.add(qCanon.slice(i, i + 3));
    }

    let bestScore = 0;
    let bestFormula = formulas[0];

    for (const f of formulas) {
        const fCanon = canonicalizeFormula(f);
        if (!fCanon) continue;

        if (qVariants.includes(fCanon)) {
            return { score: 1.0, matchedFormula: f };
        }

        const fSides = fCanon.split("=").filter(Boolean);
        if (fSides.length >= 2) {
            if (!qCanon.includes("=") && fSides.includes(qCanon)) {
                bestScore = Math.max(bestScore, 0.96);
                bestFormula = f;
                continue;
            }
            for (let sIdx = 0; sIdx < fSides.length - 1; sIdx++) {
                const pairFwd = `${fSides[sIdx]}=${fSides[sIdx + 1]}`;
                const pairRev = `${fSides[sIdx + 1]}=${fSides[sIdx]}`;
                if (qVariants.includes(pairFwd) || qVariants.includes(pairRev)) {
                    return { score: 0.99, matchedFormula: f };
                }
            }
        }

        let subBoost = 0;
        for (const qv of qVariants) {
            if (fCanon.includes(qv) || qv.includes(fCanon)) {
                const minLen = Math.min(fCanon.length, qv.length);
                const maxLen = Math.max(fCanon.length, qv.length);
                subBoost = Math.max(subBoost, 0.60 + 0.38 * (minLen / Math.max(1, maxLen)));
            }
        }

        let overlap = 0;
        if (qGrams.size > 0 && fCanon.length >= 3) {
            const fGrams = new Set();
            for (let i = 0; i <= fCanon.length - 3; i++) {
                fGrams.add(fCanon.slice(i, i + 3));
            }
            for (const g of qGrams) {
                if (fGrams.has(g)) overlap++;
            }
            const unionSize = qGrams.size + fGrams.size - overlap;
            const jaccard = unionSize > 0 ? overlap / unionSize : 0;
            const containment = overlap / qGrams.size;
            const combined = Math.max(subBoost, 0.5 * jaccard + 0.5 * containment);
            if (combined > bestScore) {
                bestScore = combined;
                bestFormula = f;
            }
        } else if (subBoost > bestScore) {
            bestScore = subBoost;
            bestFormula = f;
        }
    }

    return { score: bestScore, matchedFormula: bestFormula };
}

function foldGermanText(str, loose = false) {
    if (!str) return "";
    let s = String(str)
        .toLowerCase()
        .replace(/ä/g, "ae")
        .replace(/ö/g, "oe")
        .replace(/ü/g, "ue")
        .replace(/ß/g, "ss");
    if (loose) {
        s = s
            .replace(/ae/g, "a")
            .replace(/oe/g, "o")
            .replace(/ue/g, "u")
            .replace(/ss/g, "s");
    }
    return s;
}

function germanStem(word) {
    const w = foldGermanText(word, true);
    if (w.length <= 4) return w;
    const suffixes = [
        "ungen", "heiten", "keiten", "ischen", "ischer", "isches", "ische",
        "ieren", "tionen", "ellen", "heit", "keit", "tion", "elle", "ung",
        "ell", "ern", "ten", "en", "er", "es", "em", "e", "n", "s"
    ];
    for (const suf of suffixes) {
        if (w.endsWith(suf) && w.length - suf.length >= 4) {
            return w.slice(0, -suf.length);
        }
    }
    return w;
}

function boundedLevenshtein(a, b, maxDist = 2) {
    if (a === b) return 0;
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > maxDist) return maxDist + 1;
    if (la === 0) return lb <= maxDist ? lb : maxDist + 1;
    if (lb === 0) return la <= maxDist ? la : maxDist + 1;

    let prev = new Int32Array(lb + 1);
    let curr = new Int32Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;

    for (let i = 1; i <= la; i++) {
        curr[0] = i;
        let rowMin = i;
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= lb; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
            const del = prev[j] + 1;
            const ins = curr[j - 1] + 1;
            const sub = prev[j - 1] + cost;
            const val = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
            curr[j] = val;
            if (val < rowMin) rowMin = val;
        }
        if (rowMin > maxDist) return maxDist + 1;
        const tmp = prev;
        prev = curr;
        curr = tmp;
    }
    return prev[lb] <= maxDist ? prev[lb] : maxDist + 1;
}

function computeProximityBonus(matchedTerms, haystack) {
    if (!haystack || !Array.isArray(matchedTerms) || matchedTerms.length < 2) return 0;

    const termPositions = [];
    for (const term of matchedTerms) {
        if (!term || term.length < 3) continue;
        const positions = [];
        let idx = haystack.indexOf(term);
        while (idx !== -1 && positions.length < 5) {
            positions.push(idx);
            idx = haystack.indexOf(term, idx + term.length);
        }
        if (positions.length > 0) {
            termPositions.push(positions);
        }
    }
    if (termPositions.length < 2) return 0;

    let bestSpan = Infinity;
    const anchorList = termPositions[0];
    for (const p0 of anchorList) {
        let minP = p0;
        let maxP = p0;
        for (let k = 1; k < termPositions.length; k++) {
            let closest = termPositions[k][0];
            let bestD = Math.abs(closest - p0);
            for (let m = 1; m < termPositions[k].length; m++) {
                const d = Math.abs(termPositions[k][m] - p0);
                if (d < bestD) {
                    bestD = d;
                    closest = termPositions[k][m];
                }
            }
            if (closest < minP) minP = closest;
            if (closest > maxP) maxP = closest;
        }
        const span = maxP - minP;
        if (span < bestSpan) bestSpan = span;
    }

    if (bestSpan <= 35) return 0.16;
    if (bestSpan <= 90) return 0.10;
    if (bestSpan <= 180) return 0.05;
    return 0;
}

function computeLexicalScore(query, noteMeta, vocab = null, idf = null) {
    if (!query || !noteMeta) return 0;
    const qLower = query.toLowerCase().trim();
    const qFold = foldGermanText(qLower, true);
    const titleLower = (noteMeta.t || "").toLowerCase().trim();
    const titleFold = noteMeta._tFold ?? (noteMeta._tFold = foldGermanText(titleLower, true));
    const aliasesLower = noteMeta._aLow ?? (noteMeta._aLow = (noteMeta.a || []).map(a => a.toLowerCase().trim()).filter(Boolean));
    const aliasesFold = noteMeta._aFold ?? (noteMeta._aFold = aliasesLower.map(a => foldGermanText(a, true)));

    if (titleLower === qLower || titleFold === qFold || aliasesLower.includes(qLower) || aliasesFold.includes(qFold)) {
        return 1.0;
    }

    let score = 0;

    if (titleFold.length >= 4 && (titleFold.includes(qFold) || qFold.includes(titleFold))) {
        const ratio = Math.min(titleFold.length, qFold.length) / Math.max(1, Math.max(titleFold.length, qFold.length));
        score = Math.max(score, 0.72 + 0.28 * ratio);
    }

    for (const alFold of aliasesFold) {
        if (alFold.length >= 4 && (alFold.includes(qFold) || qFold.includes(alFold))) {
            const ratio = Math.min(alFold.length, qFold.length) / Math.max(1, Math.max(alFold.length, qFold.length));
            score = Math.max(score, 0.68 + 0.28 * ratio);
        }
    }

    const qWords = (qLower.match(/[a-zäöüß0-9]{3,}/g) || []).filter(w => !GERMAN_STOPWORDS.has(w));
    if (qWords.length > 0) {
        const hayTitleFold = noteMeta._hayTitleFold ?? (noteMeta._hayTitleFold = `${titleFold} ${aliasesFold.join(" ")}`);
        const hayFullFold = noteMeta._hayFullFold ?? (
            noteMeta._hayFullFold = `${hayTitleFold} ${foldGermanText((noteMeta.u || []).join(" "), true)} ${foldGermanText(noteMeta.s || "", true)}`
        );
        const titleWordsFold = noteMeta._tWordsFold ?? (
            noteMeta._tWordsFold = (hayTitleFold.match(/[a-z0-9]{3,}/g) || [])
        );

        const getWordWeight = (w) => {
            if (vocab && idf) {
                const tid = vocab[`W:${w}`];
                if (tid !== undefined && idf[tid] !== undefined) {
                    return Math.exp(idf[tid] * 0.65);
                }
            }
            return Math.exp(3.5 + Math.min(w.length, 14) * 0.15);
        };

        let totalQueryWeight = 0;
        let titleHitWeight = 0;
        let fullHitWeight = 0;
        const matchedTermsInFull = [];

        for (const qw of qWords) {
            const w = getWordWeight(qw);
            const qwFold = foldGermanText(qw, true);
            const qwStem = germanStem(qw);
            totalQueryWeight += w;

            if (hayTitleFold.includes(qwFold)) {
                titleHitWeight += w;
                fullHitWeight += w;
                matchedTermsInFull.push(qwFold);
            } else if (qwStem.length >= 4 && hayTitleFold.includes(qwStem)) {
                titleHitWeight += w * 0.90;
                fullHitWeight += w * 0.90;
                matchedTermsInFull.push(qwStem);
            } else if (hayFullFold.includes(qwFold)) {
                fullHitWeight += w;
                matchedTermsInFull.push(qwFold);
            } else if (qwStem.length >= 4 && hayFullFold.includes(qwStem)) {
                fullHitWeight += w * 0.85;
                matchedTermsInFull.push(qwStem);
            } else if (qwFold.length >= 4 && titleWordsFold.length > 0) {
                const maxD = qwFold.length >= 7 ? 2 : 1;
                let bestDist = maxD + 1;
                for (const tw of titleWordsFold) {
                    const d = boundedLevenshtein(qwFold, tw, maxD);
                    if (d < bestDist) bestDist = d;
                    if (bestDist > 1 && tw.length >= qwFold.length + 4) {
                        const dPref1 = boundedLevenshtein(qwFold, tw.slice(0, qwFold.length), 1);
                        const dPref2 = boundedLevenshtein(qwFold, tw.slice(0, qwFold.length + 1), 1);
                        const dPref = dPref1 < dPref2 ? dPref1 : dPref2;
                        if (dPref < bestDist) bestDist = dPref;
                    }
                    if (bestDist === 1) break;
                }
                if (bestDist <= maxD) {
                    const fuzzyFactor = bestDist === 1 ? 0.84 : 0.68;
                    titleHitWeight += w * fuzzyFactor;
                    fullHitWeight += w * fuzzyFactor;
                }
            }
        }

        const titleWords = (titleLower.match(/[a-zäöüß0-9]{3,}/g) || []).filter(w => !GERMAN_STOPWORDS.has(w));
        let totalTitleWeight = 0;
        let matchedTitleWordWeight = 0;
        for (const tw of titleWords) {
            const twWeight = getWordWeight(tw);
            const twFold = foldGermanText(tw, true);
            const twStem = germanStem(tw);
            totalTitleWeight += twWeight;
            if (
                qFold.includes(twFold) ||
                (twStem.length >= 4 && qFold.includes(twStem)) ||
                qWords.some(qw => {
                    const qf = foldGermanText(qw, true);
                    if (qf.includes(twFold) || twFold.includes(qf)) return true;
                    return qf.length >= 4 && twFold.length >= 4 && boundedLevenshtein(qf, twFold, 1) <= 1;
                })
            ) {
                matchedTitleWordWeight += twWeight;
            }
        }

        if (totalQueryWeight > 0) {
            const queryRecallTitle = titleHitWeight / totalQueryWeight;
            const queryRecallFull = fullHitWeight / totalQueryWeight;
            const titlePrecision = totalTitleWeight > 0 ? (matchedTitleWordWeight / totalTitleWeight) : 0;

            const combinedLex = 0.45 * queryRecallTitle + 0.25 * queryRecallFull + 0.30 * (queryRecallTitle > 0 ? titlePrecision : 0);
            const exactTitleContained = titleWords.length > 0 && titlePrecision >= 0.99;
            const containmentBonus = exactTitleContained ? 0.18 : 0.0;
            const proxBonus = matchedTermsInFull.length >= 2
                ? computeProximityBonus(matchedTermsInFull, hayFullFold) * 0.5
                : 0;
            score = Math.max(score, Math.min(0.98, combinedLex + containmentBonus + proxBonus));
        }
    }

    return Math.min(1.0, score);
}

function computeBacklinkGraphScores(app) {
    const inCounts = new Map();
    const resolved = app?.metadataCache?.resolvedLinks;
    if (resolved && typeof resolved === "object") {
        for (const targets of Object.values(resolved)) {
            if (!targets || typeof targets !== "object") continue;
            for (const [targetPath, linkCount] of Object.entries(targets)) {
                const inc = Number(linkCount) > 0 ? 1 : 0;
                if (inc > 0) {
                    inCounts.set(targetPath, (inCounts.get(targetPath) || 0) + inc);
                }
            }
        }
    }

    let maxCount = 0;
    for (const c of inCounts.values()) {
        if (c > maxCount) maxCount = c;
    }

    const out = new Map();
    const denom = maxCount > 0 ? Math.log1p(maxCount) : 1;
    for (const [p, count] of inCounts.entries()) {
        out.set(p, {
            count,
            score: Math.log1p(count) / denom
        });
    }
    return out;
}

/**
 * Extracts formulas (`$$...$$` and `$...$`) and heading-segmented chunks from raw Markdown content.
 */
function parseMarkdownIntoChunksAndFormulas(markdown, basename = "") {
    const raw = String(markdown || "").replace(/\r\n?/g, "\n");
    const fmMatch = raw.match(/^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/);
    const fmLines = fmMatch ? fmMatch[0].split("\n").length - 1 : 0;
    const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;

    const lines = body.split("\n");
    const chunks = [];
    const allFormulas = [];

    let currentHeading = "";
    let currentStartLine = fmLines;
    let buf = [];
    let inFence = false;

    const extractFormulasFromText = (txt) => {
        const found = [];
        const re = /\$\$([\s\S]+?)\$\$|(?<!\\)\$(?!\$)([^\$\r\n]+?)\$(?!\$)/g;
        let m;
        while ((m = re.exec(txt)) !== null) {
            const f = (m[1] !== undefined ? m[1] : m[2]).replace(/^\{\}|\{\}$/g, "").trim();
            if (f.length >= 2) {
                found.push(f);
                if (allFormulas.length < 30 && !allFormulas.includes(f)) {
                    allFormulas.push(f);
                }
            }
        }
        return found;
    };

    const flush = () => {
        const text = buf.join("\n").trim();
        if (!text && !currentHeading) return;
        const formulas = extractFormulasFromText(text);
        const cleanSnippet = text
            .replace(/```[\s\S]*?```/g, " ")
            .replace(/!\[\[[^\]]+\]\]/g, " ")
            .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
            .replace(/\[\[([^\]]+)\]\]/g, "$1")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 600);

        if (cleanSnippet || formulas.length > 0 || currentHeading) {
            chunks.push({
                h: currentHeading,
                l: currentStartLine,
                x: cleanSnippet,
                f: formulas.slice(0, 10)
            });
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*(?:>\s*)*(```|~~~)/.test(line)) {
            const fence = line.match(/(```|~~~)/)[1];
            if (!line.slice(line.indexOf(fence) + fence.length).includes(fence)) {
                inFence = !inFence;
            }
            buf.push(line);
            continue;
        }
        if (!inFence) {
            const hm = line.match(/^\s*(#{1,6})\s+(.*)$/);
            if (hm) {
                flush();
                currentHeading = hm[2]
                    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
                    .replace(/\[\[([^\]]+)\]\]/g, "$1")
                    .replace(/\[\^[^\]]+\]/g, "")
                    .trim();
                currentStartLine = fmLines + i;
                buf = [];
                continue;
            }
        }
        buf.push(line);
    }
    flush();

    const summary = chunks
        .map(c => `${c.h ? c.h + ": " : ""}${c.x}`)
        .join(" ")
        .slice(0, 500);

    return {
        chunks,
        allFormulas,
        primaryFormula: allFormulas[0] || "",
        summary: summary || stripTimestampPrefix(basename)
    };
}

class MathVaultSearchEngine {
    constructor(binBuffer = null, metaJson = null) {
        this.vocab = (metaJson && metaJson.vocab) ? metaJson.vocab : {};
        this.notes = (metaJson && Array.isArray(metaJson.notes)) ? metaJson.notes : [];
        this.hasNeuralWeights = false;

        if (binBuffer) {
            const arrayBuf = binBuffer.buffer
                ? binBuffer.buffer.slice(binBuffer.byteOffset, binBuffer.byteOffset + binBuffer.byteLength)
                : binBuffer;

            const header = new Int32Array(arrayBuf, 0, 4);
            this.vocabSize = header[0];
            this.embedDim = header[1];
            this.hiddenDim = header[2];
            this.numNotes = header[3];

            let offset = 16;
            const readFloats = (count) => {
                const arr = new Float32Array(arrayBuf, offset, count);
                offset += count * 4;
                return arr;
            };

            this.idf = readFloats(this.vocabSize);
            this.gateSig = readFloats(this.vocabSize);
            this.emb = readFloats(this.vocabSize * this.embedDim);
            this.lnWeight = readFloats(this.embedDim);
            this.lnBias = readFloats(this.embedDim);
            this.fc1Weight = readFloats(this.hiddenDim * this.embedDim);
            this.fc1Bias = readFloats(this.hiddenDim);
            this.fc2Weight = readFloats(this.embedDim * this.hiddenDim);
            this.fc2Bias = readFloats(this.embedDim);
            const resScaleArr = readFloats(1);
            this.resScale = resScaleArr[0];
            this.vaultEmbs = readFloats(this.numNotes * this.embedDim);
            this.noteVecs = this.vaultEmbs;
            this.hasNeuralWeights = true;
        } else {
            this.vocabSize = 0;
            this.embedDim = 0;
            this.hiddenDim = 0;
            this.numNotes = this.notes.length;
            this.idf = null;
            this.noteVecs = null;
        }

        this.chunks = [];
        this.chunkVecs = null;
        this.hasVectorDb = false;
        this.vectorDbInfo = null;
        this.backlinkScores = new Map();
    }

    setBacklinkScores(scoreMap) {
        this.backlinkScores = scoreMap instanceof Map ? scoreMap : new Map();
    }

    attachVectorDb(dbBuffer, dbIndex) {
        const arrayBuf = dbBuffer.buffer
            ? dbBuffer.buffer.slice(dbBuffer.byteOffset, dbBuffer.byteOffset + dbBuffer.byteLength)
            : dbBuffer;
        const header = new Int32Array(arrayBuf, 0, 4);
        const [magic, dim, numNotes, numChunks] = header;
        if (magic !== 0x31424456) {
            throw new Error("Ungültige Vektordatenbank (falsche Signatur).");
        }
        if (this.hasNeuralWeights && dim !== this.embedDim) {
            throw new Error(`Vektordatenbank passt nicht zum Modell (${dim}d statt ${this.embedDim}d).`);
        }

        this.notes = dbIndex.notes || [];
        this.chunks = dbIndex.chunks || [];
        this.numNotes = numNotes;
        this.noteVecs = new Float32Array(arrayBuf, 16, numNotes * dim);
        this.chunkVecs = new Float32Array(arrayBuf, 16 + numNotes * dim * 4, numChunks * dim);

        this._prepareChunkAndNoteCaches();
        this.hasVectorDb = true;
        this.vectorDbInfo = { created: dbIndex.created || "", numNotes, numChunks };
    }

    attachLiveNotesAndChunks(notes, chunks) {
        this.notes = notes || [];
        this.chunks = chunks || [];
        this.numNotes = this.notes.length;

        // Build live IDF weights across the vault for accurate lexical rarity weighting
        const df = new Map();
        for (const n of this.notes) {
            const text = `${n.t || ""} ${(n.a || []).join(" ")} ${n.s || ""}`.toLowerCase();
            const words = new Set(text.match(/[a-zäöüß0-9]{3,}/g) || []);
            for (const w of words) {
                if (!GERMAN_STOPWORDS.has(w)) {
                    const key = `W:${w}`;
                    df.set(key, (df.get(key) || 0) + 1);
                }
            }
        }
        const vocab = {};
        const idfArr = new Float32Array(df.size);
        let idx = 0;
        const N = Math.max(1, this.notes.length);
        for (const [tok, count] of df.entries()) {
            vocab[tok] = idx;
            idfArr[idx] = Math.log((N + 1) / (count + 1)) + 1.0;
            idx++;
        }
        this.vocab = vocab;
        this.idf = idfArr;
        this.vocabSize = df.size;

        this._prepareChunkAndNoteCaches();
        this.hasVectorDb = true;
        this.vectorDbInfo = { created: "live", numNotes: this.notes.length, numChunks: this.chunks.length };
    }

    /**
     * Supplements a precomputed neural/vector_db engine with any newly created `.md` notes
     * in the vault that are not yet present in `this.notes`.
     */
    appendUnindexedLiveNotes(extraNotes, extraChunks) {
        if (!Array.isArray(extraNotes) || extraNotes.length === 0) return;
        const baseNoteIdx = this.notes.length;
        for (let i = 0; i < extraNotes.length; i++) {
            this.notes.push(extraNotes[i]);
        }
        if (Array.isArray(extraChunks) && extraChunks.length > 0) {
            for (const ch of extraChunks) {
                this.chunks.push({
                    ...ch,
                    n: ch.n + baseNoteIdx
                });
            }
        }
        this._prepareChunkAndNoteCaches();
        this.hasVectorDb = this.chunks.length > 0;
    }

    _prepareChunkAndNoteCaches() {
        // Lightweight O(chunks) reference linking; expensive string folding and formula canonicalization
        // are computed lazily on first access and cached on each chunk/note object.
        for (let i = 0; i < this.notes.length; i++) {
            const n = this.notes[i];
            if (n) n._chunks = null;
        }
        for (let c = 0; c < this.chunks.length; c++) {
            const ch = this.chunks[c];
            const nIdx = ch.n;
            if (nIdx >= 0 && nIdx < this.notes.length && this.notes[nIdx]) {
                if (!this.notes[nIdx]._chunks) this.notes[nIdx]._chunks = [];
                this.notes[nIdx]._chunks.push(ch);
            }
        }
    }

    embedTokenCounter(tokenCounts, maxLen = 64) {
        if (!this.hasNeuralWeights) return null;
        const items = [];
        for (const [tok, val] of tokenCounts.entries()) {
            const tid = this.vocab[tok];
            if (tid !== undefined) {
                const w = (1.0 + Math.log1p(val)) * this.idf[tid];
                items.push([tid, w]);
            }
        }

        if (items.length === 0) return null;
        items.sort((a, b) => b[1] - a[1]);
        const active = items.slice(0, maxLen);

        const D = this.embedDim;
        const H = this.hiddenDim;
        const h0 = new Float32Array(D);
        let denom = 0.0;

        for (let i = 0; i < active.length; i++) {
            const tid = active[i][0];
            const w = active[i][1];
            const effW = w * this.gateSig[tid];
            denom += effW;
            const rowOffset = tid * D;
            for (let d = 0; d < D; d++) {
                h0[d] += effW * this.emb[rowOffset + d];
            }
        }

        if (denom < 1e-6) denom = 1e-6;
        for (let d = 0; d < D; d++) {
            h0[d] /= denom;
        }

        let mean = 0.0;
        for (let d = 0; d < D; d++) mean += h0[d];
        mean /= D;

        let variance = 0.0;
        for (let d = 0; d < D; d++) {
            const diff = h0[d] - mean;
            variance += diff * diff;
        }
        variance /= D;
        const invStd = 1.0 / Math.sqrt(variance + 1e-5);

        const normed = new Float32Array(D);
        for (let d = 0; d < D; d++) {
            normed[d] = (h0[d] - mean) * invStd * this.lnWeight[d] + this.lnBias[d];
        }

        const hidden = new Float32Array(H);
        for (let h = 0; h < H; h++) {
            let sum = this.fc1Bias[h];
            const rowOff = h * D;
            for (let d = 0; d < D; d++) {
                sum += this.fc1Weight[rowOff + d] * normed[d];
            }
            hidden[h] = sum > 0 ? sum : 0;
        }

        const z = new Float32Array(D);
        let normSq = 0.0;
        for (let d = 0; d < D; d++) {
            let sum = this.fc2Bias[d];
            const rowOff = d * H;
            for (let h = 0; h < H; h++) {
                sum += this.fc2Weight[rowOff + h] * hidden[h];
            }
            const val = h0[d] + this.resScale * sum;
            z[d] = val;
            normSq += val * val;
        }

        const invNorm = 1.0 / Math.max(Math.sqrt(normSq), 1e-12);
        for (let d = 0; d < D; d++) {
            z[d] *= invNorm;
        }

        return z;
    }

    embedQuery(query) {
        if (!this.hasNeuralWeights) return null;
        const counts = tokenizeTextAndMath(query, true);
        return this.embedTokenCounter(counts, 64);
    }

    static combineScores(isMathHeavy, neuralSim, formulaSim, lexicalSim, hasNeural = true) {
        if (!hasNeural) {
            if (isMathHeavy) {
                return Math.max(0.75 * formulaSim + 0.25 * lexicalSim, formulaSim > 0.85 ? 0.94 * formulaSim : 0);
            }
            return lexicalSim;
        }
        let combined;
        if (isMathHeavy) {
            combined = 0.50 * neuralSim + 0.35 * formulaSim + 0.15 * lexicalSim;
            if (formulaSim > 0.85) {
                combined = Math.max(combined, 0.92 * formulaSim + 0.08 * neuralSim);
            }
        } else {
            combined = 0.60 * neuralSim + 0.40 * lexicalSim;
            if (lexicalSim > 0.85) {
                combined = Math.max(combined, 0.90 * lexicalSim + 0.10 * neuralSim);
            }
        }
        return combined;
    }

    weightedQueryWords(query) {
        const words = (query.toLowerCase().match(/[a-zäöüß0-9]{3,}/g) || [])
            .filter(w => !GERMAN_STOPWORDS.has(w));
        const unique = [...new Set(words)];
        return unique.map(w => {
            const tid = this.vocab ? this.vocab[`W:${w}`] : undefined;
            const weight = (tid !== undefined && this.idf && this.idf[tid] !== undefined)
                ? Math.exp(this.idf[tid] * 0.65)
                : Math.exp(3.5 + Math.min(w.length, 14) * 0.15);
            return {
                word: w,
                fold: foldGermanText(w, true),
                stem: germanStem(w),
                weight
            };
        });
    }

    static ensureChunkPrepared(chunk, note) {
        if (chunk._searchFold === undefined) {
            chunk._search = `${chunk.h || ""} ${chunk.x || ""}`.toLowerCase();
            chunk._searchFold = foldGermanText(chunk._search, true);
            const tRaw = note ? `${note.t || ""} ${(note.a || []).join(" ")}`.toLowerCase() : "";
            chunk._title = tRaw;
            chunk._titleFold = foldGermanText(tRaw, true);
        }
    }

    static ensureChunkFormulasPrepared(chunk) {
        if (chunk._canon === undefined) {
            chunk._canon = (chunk.f || []).map(canonicalizeFormula).filter(Boolean);
        }
        return chunk._canon;
    }

    static chunkLexicalScore(qFold, qWords, chunk, note = null) {
        if (qWords.length === 0) return 0;
        MathVaultSearchEngine.ensureChunkPrepared(chunk, note);
        const searchFold = chunk._searchFold;
        const titleFold = chunk._titleFold;

        let total = 0;
        let inChunk = 0;
        let inChunkOrTitle = 0;
        const matchedTermsInChunk = [];

        for (const item of qWords) {
            total += item.weight;
            if (searchFold.includes(item.fold)) {
                inChunk += item.weight;
                inChunkOrTitle += item.weight;
                matchedTermsInChunk.push(item.fold);
            } else if (item.stem.length >= 4 && searchFold.includes(item.stem)) {
                inChunk += item.weight * 0.88;
                inChunkOrTitle += item.weight * 0.88;
                matchedTermsInChunk.push(item.stem);
            } else if (titleFold.includes(item.fold)) {
                inChunkOrTitle += item.weight;
            } else if (item.stem.length >= 4 && titleFold.includes(item.stem)) {
                inChunkOrTitle += item.weight * 0.88;
            }
        }
        if (total <= 0) return 0;

        let score = 0.60 * (inChunk / total) + 0.40 * (inChunkOrTitle / total);
        if (qFold.length >= 8 && searchFold.includes(qFold)) {
            score += 0.25;
        } else if (matchedTermsInChunk.length >= 2) {
            const prox = computeProximityBonus(matchedTermsInChunk, searchFold);
            score += prox * (matchedTermsInChunk.length / qWords.length);
        }
        return Math.min(1.0, score);
    }

    static chunkFormulaScore(query, chunk) {
        if (!chunk.f || chunk.f.length === 0) return { score: 0, matchedFormula: "" };
        return computeFormulaSimilarity(query, { af: chunk.f });
    }

    static splitQueryTextAndFormulas(rawQuery) {
        const s = String(rawQuery || "");
        const formulaQueries = [];
        let hasInlineMath = false;

        const textOnly = s.replace(/(?<!\\)\$\$?([\s\S]*?)(?<!\\)\$\$?/g, (_, inner) => {
            hasInlineMath = true;
            const trimmed = String(inner || "").trim();
            if (trimmed) formulaQueries.push(trimmed);
            return " ";
        });

        const cleanedText = textOnly.replace(/(?<!\\)\$(.*)$/, (_, tail) => {
            hasInlineMath = true;
            const trimmed = String(tail || "").trim();
            if (trimmed) formulaQueries.push(trimmed);
            return " ";
        }).replace(/\s+/g, " ").trim();

        return {
            textQuery: cleanedText,
            formulaQueries,
            hasInlineMath
        };
    }

    search(query, topK = 15, allowedPaths = null) {
        if (!query || !String(query).trim()) return [];
        const cleanQuery = String(query).trim();
        const { textQuery, formulaQueries, hasInlineMath } = MathVaultSearchEngine.splitQueryTextAndFormulas(cleanQuery);

        const isPlainMath = !hasInlineMath && /[\\^_={}]|^[A-Za-z0-9()\\_\s]{1,12}\/[A-Za-z0-9()\\_\s]{1,12}$|\b[A-Za-z0-9]{1,3}\s*\/\s*[A-Za-z0-9]{1,3}\b|\\(?:int|sum|frac|partial|delta|omega|infty|sqrt|lim|cap|cup|langle)/.test(cleanQuery);
        const rawTextForConstraints = hasInlineMath ? textQuery : cleanQuery;
        const {
            semanticTextQuery,
            requiredTerms,
            excludedTerms
        } = extractQueryConstraints(rawTextForConstraints, { allowExcluded: !isPlainMath });

        const reqNorms = requiredTerms
            .map(t => ({ raw: t, lower: t.toLowerCase(), fold: foldGermanText(t.toLowerCase(), true) }))
            .filter(x => x.lower.length > 0);
        const excNorms = excludedTerms
            .map(t => ({ raw: t, lower: t.toLowerCase(), fold: foldGermanText(t.toLowerCase(), true) }))
            .filter(x => x.lower.length > 0);

        const activeFormulas = formulaQueries.length > 0 ? formulaQueries : (isPlainMath ? [cleanQuery] : []);
        const isMathHeavy = activeFormulas.length > 0;
        const effectiveTextQuery = semanticTextQuery;
        const isMixedQuery = hasInlineMath && effectiveTextQuery.length > 0 && activeFormulas.length > 0;

        const qLower = effectiveTextQuery.toLowerCase();
        const qFold = foldGermanText(qLower, true);
        const embedInput = hasInlineMath
            ? `${effectiveTextQuery} ${formulaQueries.join(" ")}`.trim()
            : (effectiveTextQuery || cleanQuery);
        const qEmb = (this.hasNeuralWeights && embedInput) ? this.embedQuery(embedInput) : null;
        const useNeural = Boolean(qEmb && this.noteVecs);

        const D = this.embedDim;
        const backlinkMap = this.backlinkScores instanceof Map ? this.backlinkScores : null;

        const evalBestFormula = (targetObj) => {
            let bestS = 0;
            let bestF = targetObj.f || "";
            for (const fq of activeFormulas) {
                const res = computeFormulaSimilarity(fq, targetObj);
                if (res.score > bestS) {
                    bestS = res.score;
                    bestF = res.matchedFormula || bestF;
                }
            }
            return { score: bestS, matchedFormula: bestF };
        };

        const noteResults = new Array(this.notes.length);
        for (let i = 0; i < this.notes.length; i++) {
            const note = this.notes[i];
            if (!note) continue;
            if (allowedPaths && !allowedPaths.has(note.p)) {
                continue;
            }
            if (reqNorms.length > 0 || excNorms.length > 0) {
                const { lower, fold } = getNoteFullSearchTexts(note);
                let ok = true;
                for (const req of reqNorms) {
                    if (!matchesRequiredTerm(lower, fold, req)) {
                        ok = false;
                        break;
                    }
                }
                if (!ok) continue;
                for (const exc of excNorms) {
                    if (matchesRequiredTerm(lower, fold, exc)) {
                        ok = false;
                        break;
                    }
                }
                if (!ok) continue;
            }

            let neuralSim = 0;
            const hasNoteVec = useNeural && i < this.numNotes && (i + 1) * D <= this.noteVecs.length;
            if (hasNoteVec) {
                const offset = i * D;
                let dot = 0.0;
                for (let d = 0; d < D; d++) {
                    dot += qEmb[d] * this.noteVecs[offset + d];
                }
                neuralSim = Math.max(0, dot);
            }

            const { score: formulaSim, matchedFormula } = isMathHeavy
                ? evalBestFormula(note)
                : { score: 0, matchedFormula: note.f || "" };
            const lexicalSim = effectiveTextQuery
                ? computeLexicalScore(effectiveTextQuery, note, this.vocab, this.idf)
                : 0;
            const blInfo = backlinkMap ? backlinkMap.get(note.p) : null;

            noteResults[i] = {
                note,
                score: MathVaultSearchEngine.combineScores(isMathHeavy, neuralSim, formulaSim, lexicalSim, hasNoteVec),
                neuralScore: neuralSim,
                formulaScore: formulaSim,
                lexicalScore: lexicalSim,
                bestNeural: neuralSim,
                bestFormula: formulaSim,
                bestLexical: lexicalSim,
                backlinkCount: blInfo ? blInfo.count : 0,
                backlinkScore: blInfo ? blInfo.score : 0,
                matchedFormula: matchedFormula || note.f || "",
                chunk: null,
                chunkScore: 0,
                chunkHits: 0
            };
        }

        if (this.hasVectorDb && this.chunks.length > 0) {
            const qWords = effectiveTextQuery ? this.weightedQueryWords(effectiveTextQuery) : [];
            const numChunks = this.chunks.length;
            const neural = new Float32Array(numChunks);
            const vecChunkLimit = (useNeural && this.chunkVecs && D > 0)
                ? Math.floor(this.chunkVecs.length / D)
                : 0;

            if (vecChunkLimit > 0) {
                const lim = Math.min(numChunks, vecChunkLimit);
                for (let c = 0; c < lim; c++) {
                    if (allowedPaths && !noteResults[this.chunks[c].n]) continue;
                    const offset = c * D;
                    let dot = 0.0;
                    for (let d = 0; d < D; d++) {
                        dot += qEmb[d] * this.chunkVecs[offset + d];
                    }
                    neural[c] = dot > 0 ? dot : 0;
                }
            }

            let formulaCandidates = null;
            if (isMathHeavy) {
                formulaCandidates = new Set();
                if (vecChunkLimit > 0) {
                    const order = Array.from(neural.keys()).sort((a, b) => neural[b] - neural[a]);
                    for (let k = 0; k < Math.min(400, order.length); k++) formulaCandidates.add(order[k]);
                }

                const allVariants = [];
                for (const fq of activeFormulas) {
                    const qc = canonicalizeFormula(fq);
                    if (qc.length >= 3) {
                        allVariants.push(qc);
                        const qp = qc.split("=");
                        if (qp.length === 2 && qp[0] && qp[1]) {
                            allVariants.push(`${qp[1]}=${qp[0]}`);
                        }
                    }
                }
                if (allVariants.length > 0) {
                    for (let c = 0; c < numChunks; c++) {
                        if (allowedPaths && !noteResults[this.chunks[c].n]) continue;
                        const chObj = this.chunks[c];
                        if (!chObj.f || chObj.f.length === 0) continue;
                        const canons = MathVaultSearchEngine.ensureChunkFormulasPrepared(chObj);
                        for (const fc of canons) {
                            if (allVariants.some(qv => fc.includes(qv) || (fc.length >= 4 && qv.includes(fc)))) {
                                formulaCandidates.add(c);
                                break;
                            }
                        }
                    }
                } else {
                    for (let c = 0; c < numChunks; c++) {
                        if (this.chunks[c].f && this.chunks[c].f.length > 0) formulaCandidates.add(c);
                    }
                }
            }

            for (let c = 0; c < numChunks; c++) {
                const chunk = this.chunks[c];
                const res = noteResults[chunk.n];
                if (!res) continue;

                const hasChunkVec = c < vecChunkLimit;
                const isFormulaCand = formulaCandidates && formulaCandidates.has(c);
                const lexicalSim = qWords.length > 0 ? MathVaultSearchEngine.chunkLexicalScore(qFold, qWords, chunk, res.note) : 0;
                let chunkReqHits = 0;
                if (reqNorms.length > 0) {
                    MathVaultSearchEngine.ensureChunkPrepared(chunk, res.note);
                    const chLower = chunk._search || "";
                    const chFold = chunk._searchFold || "";
                    for (const req of reqNorms) {
                        if (matchesRequiredTerm(chLower, chFold, req)) chunkReqHits++;
                    }
                }
                if (neural[c] < 0.2 && lexicalSim < 0.18 && !isFormulaCand && chunkReqHits === 0) continue;

                let formulaSim = 0;
                let matchedFormula = "";
                if (isFormulaCand) {
                    for (const fq of activeFormulas) {
                        const fs = MathVaultSearchEngine.chunkFormulaScore(fq, chunk);
                        if (fs.score > formulaSim) {
                            formulaSim = fs.score;
                            matchedFormula = fs.matchedFormula;
                        }
                    }
                }

                if (neural[c] > res.bestNeural) res.bestNeural = neural[c];
                if (lexicalSim > res.bestLexical) res.bestLexical = lexicalSim;
                if (formulaSim > res.bestFormula) res.bestFormula = formulaSim;

                const reqBonus = reqNorms.length > 0 ? 0.14 * (chunkReqHits / reqNorms.length) : 0;
                const chunkScore = Math.min(
                    1.0,
                    MathVaultSearchEngine.combineScores(isMathHeavy, neural[c], formulaSim, lexicalSim, hasChunkVec) + reqBonus
                );
                if (chunkScore > 0.45) res.chunkHits++;
                if (chunkScore > res.chunkScore) {
                    res.chunkScore = chunkScore;
                    res.chunk = chunk;
                    if (matchedFormula) res.chunkFormula = matchedFormula;
                }
            }

            for (const res of noteResults) {
                if (!res) continue;
                if (res.chunk) {
                    const multiHitBonus = 0.008 * Math.min(2, Math.max(0, res.chunkHits - 1));
                    if (res.chunkScore > res.score) {
                        res.score = res.chunkScore;
                        if (res.chunkFormula) res.matchedFormula = res.chunkFormula;
                    }
                    res.score += multiHitBonus;
                }
            }
        }

        const candidates = noteResults.filter(
            r => r && (reqNorms.length > 0 || r.score > 0.08 || r.bestNeural > 0.18 || r.bestLexical > 0.14 || r.bestFormula > 0.15)
        );
        if (candidates.length === 0) return [];
        if (reqNorms.length > 0) {
            for (const r of candidates) {
                if (r.score < 0.25) r.score = 0.25;
            }
        }

        const RRF_K = 40;
        const assignRanks = (arr, getter, threshold) => {
            const eligible = arr.filter(r => getter(r) > threshold);
            eligible.sort((a, b) => getter(b) - getter(a));
            const rankMap = new Map();
            for (let idx = 0; idx < eligible.length; idx++) {
                rankMap.set(eligible[idx], idx + 1);
            }
            return rankMap;
        };

        const neuralRanks = useNeural ? assignRanks(candidates, r => r.bestNeural, 0.10) : new Map();
        const lexicalRanks = assignRanks(candidates, r => r.bestLexical, 0.08);
        const formulaRanks = isMathHeavy ? assignRanks(candidates, r => r.bestFormula, 0.08) : null;
        const graphRanks = (backlinkMap && backlinkMap.size > 0)
            ? assignRanks(candidates, r => (r.score > 0.22 ? r.backlinkScore : 0), 0.01)
            : null;

        const wNeural = useNeural ? 1.0 : 0.0;
        const wLexical = isMixedQuery ? 1.05 : (isMathHeavy ? 0.65 : 1.15);
        const wFormula = isMixedQuery ? 1.15 : (isMathHeavy ? 1.25 : 0.0);
        const wGraph = graphRanks && graphRanks.size > 0 ? (isMathHeavy ? 0.15 : 0.22) : 0.0;
        const rrfMax = Math.max(1e-6, (wNeural + wLexical + wFormula + wGraph) / (RRF_K + 1));

        for (const r of candidates) {
            let rrfSum = 0;
            const rN = neuralRanks.get(r);
            const rL = lexicalRanks.get(r);
            const rF = formulaRanks ? formulaRanks.get(r) : undefined;
            const rG = graphRanks ? graphRanks.get(r) : undefined;

            if (rN !== undefined) rrfSum += wNeural / (RRF_K + rN);
            if (rL !== undefined) rrfSum += wLexical / (RRF_K + rL);
            if (rF !== undefined) rrfSum += wFormula / (RRF_K + rF);
            if (rG !== undefined) rrfSum += wGraph / (RRF_K + rG);

            const rrfNorm = Math.min(1.0, rrfSum / rrfMax);
            const basePeak = Math.min(1.0, r.score);
            const graphMicroBoost = r.score > 0.22 ? 0.025 * r.backlinkScore : 0;

            let fused = 0.50 * rrfNorm + 0.50 * basePeak + graphMicroBoost;
            if (r.lexicalScore >= 0.99 || r.bestFormula >= 0.96) {
                fused = Math.max(fused, 0.982 + 0.017 * rrfNorm);
            } else {
                fused = Math.min(0.975, fused);
            }

            r.rrfScore = rrfNorm;
            r.score = Math.min(0.999, fused);
            if (r.chunk && r.chunkScore < 0.28) r.chunk = null;
            delete r.chunkFormula;
        }

        candidates.sort((a, b) => b.score - a.score);
        return candidates.slice(0, topK);
    }
}

/**
 * Discovers an optional local vector index directory inside the vault generically
 * without any hardcoded vault-specific folder paths.
 */
function discoverVectorIndexDirectory(app, configuredFolder = "") {
    try {
        const baseVaultPath = app?.vault?.adapter?.getBasePath ? app.vault.adapter.getBasePath() : "";
        if (!baseVaultPath) return null;

        const req = (typeof window !== "undefined" && window.require) ? window.require : require;
        const fs = req("fs");
        const path = req("path");

        const candidates = [];
        const cleanCfg = String(configuredFolder || "").trim().replace(/^\/+|\/+$/g, "");
        if (cleanCfg) {
            candidates.push(path.isAbsolute(cleanCfg) ? cleanCfg : path.join(baseVaultPath, cleanCfg));
        }

        if (typeof app?.vault?.getAllFolders === "function") {
            for (const folder of app.vault.getAllFolders(false)) {
                if (!folder || !folder.path) continue;
                const folderName = folder.path.split("/").pop() || "";
                if (
                    folderName === "search_index" ||
                    folderName === "vector_index" ||
                    folderName.endsWith("_vault_search")
                ) {
                    candidates.push(path.join(baseVaultPath, folder.path));
                }
            }
        }

        for (const dir of candidates) {
            const binPath = path.join(dir, "model", "model_and_index.bin");
            const metaPath = path.join(dir, "model", "vault_metadata.json");
            if (fs.existsSync(binPath) && fs.existsSync(metaPath)) {
                return { rootDir: dir, fs, path };
            }
        }
    } catch (_) {}
    return null;
}

/**
 * Fast zero-I/O supplement of unindexed `.md` files using only Obsidian's in-RAM `metadataCache`.
 * Takes < 3ms even for thousands of files (no disk / iCloud reads).
 */
function buildFastMetadataDeltaFromVault(app, options = {}, existingPathSet = null) {
    const excludedFolder = String(options.templateFolder || "").trim().replace(/^\/+|\/+$/g, "");
    const mdFiles = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
        ? app.vault.getMarkdownFiles()
        : [];

    const notes = [];
    for (const file of mdFiles) {
        if (!file || !file.path) continue;
        if (excludedFolder && (file.path === excludedFolder || file.path.startsWith(excludedFolder + "/"))) {
            continue;
        }
        if (existingPathSet && existingPathSet.has(file.path)) {
            continue;
        }
        const cache = app?.metadataCache?.getFileCache?.(file) || {};
        const fm = cache.frontmatter || {};
        const aliases = flattenMetadataValues(fm.aliases ?? fm.alias);
        const upVals = flattenMetadataValues(fm.up ?? fm.parent);
        const headings = Array.isArray(cache.headings) ? cache.headings.map(h => h.heading || "").join(" ") : "";

        notes.push({
            p: file.path,
            b: file.basename,
            t: stripTimestampPrefix(file.basename),
            a: aliases,
            u: upVals,
            f: "",
            af: [],
            s: headings.slice(0, 350)
        });
    }
    return notes;
}

/**
 * Builds live note & chunk objects from `app.vault.getMarkdownFiles()` when no external
 * `vector_db` exists (reads files in parallel batches so I/O is non-blocking and fast).
 */
async function buildLiveNotesAndChunksFromVault(app, options = {}, existingPathSet = null) {
    const excludedFolder = String(options.templateFolder || "").trim().replace(/^\/+|\/+$/g, "");
    const mdFiles = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
        ? app.vault.getMarkdownFiles()
        : [];

    const readFn = typeof app?.vault?.cachedRead === "function"
        ? (f) => app.vault.cachedRead(f)
        : (typeof app?.vault?.read === "function" ? (f) => app.vault.read(f) : null);

    const targetFiles = [];
    for (const file of mdFiles) {
        if (!file || !file.path) continue;
        if (excludedFolder && (file.path === excludedFolder || file.path.startsWith(excludedFolder + "/"))) {
            continue;
        }
        if (existingPathSet && existingPathSet.has(file.path)) {
            continue;
        }
        targetFiles.push(file);
    }

    const notes = [];
    const chunks = [];
    const BATCH_SIZE = 64;

    for (let start = 0; start < targetFiles.length; start += BATCH_SIZE) {
        const batch = targetFiles.slice(start, start + BATCH_SIZE);
        const contents = readFn
            ? await Promise.all(batch.map(f => Promise.resolve(readFn(f)).catch(() => "")))
            : batch.map(() => "");

        for (let k = 0; k < batch.length; k++) {
            const file = batch[k];
            const rawMd = contents[k] || "";
            const cache = app?.metadataCache?.getFileCache?.(file) || {};
            const fm = cache.frontmatter || {};
            const aliases = flattenMetadataValues(fm.aliases ?? fm.alias);
            const upVals = flattenMetadataValues(fm.up ?? fm.parent);

            const parsed = parseMarkdownIntoChunksAndFormulas(rawMd, file.basename);
            const noteIdx = notes.length;
            notes.push({
                p: file.path,
                b: file.basename,
                t: stripTimestampPrefix(file.basename),
                a: aliases,
                u: upVals,
                f: parsed.primaryFormula,
                af: parsed.allFormulas,
                s: parsed.summary
            });

            for (const ch of parsed.chunks) {
                chunks.push({
                    n: noteIdx,
                    h: ch.h,
                    l: ch.l,
                    x: ch.x,
                    f: ch.f
                });
            }
        }
    }

    return { notes, chunks };
}

let cachedEngineState = {
    engine: null,
    metaIndex: null,
    backlinkScores: null,
    vaultId: null,
    noteCount: 0,
    builtAt: 0,
    loadingPromise: null
};

function getCachedSearchBundleSync(app, options = {}) {
    if (options.forceReload) return null;
    const mdCount = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
        ? app.vault.getMarkdownFiles().length
        : 0;
    const vaultId = app?.vault?.getName ? app.vault.getName() : "default";
    if (
        cachedEngineState.engine instanceof MathVaultSearchEngine &&
        cachedEngineState.vaultId === vaultId &&
        cachedEngineState.noteCount === mdCount
    ) {
        // Refresh metadata index only if older than 20 seconds, else reuse immediately in 0ms
        if (!cachedEngineState.metaIndex || (Date.now() - cachedEngineState.builtAt > 20000)) {
            cachedEngineState.backlinkScores = computeBacklinkGraphScores(app);
            cachedEngineState.engine.setBacklinkScores(cachedEngineState.backlinkScores);
            cachedEngineState.metaIndex = buildLiveVaultMetadataIndex(app, cachedEngineState.engine, options);
            cachedEngineState.builtAt = Date.now();
        }
        return {
            engine: cachedEngineState.engine,
            metaIndex: cachedEngineState.metaIndex
        };
    }
    return null;
}

async function getOrLoadSearchEngine(app, options = {}) {
    const syncHit = getCachedSearchBundleSync(app, options);
    if (syncHit) {
        return syncHit.engine;
    }

    if (!options.forceReload && cachedEngineState.loadingPromise) {
        return await cachedEngineState.loadingPromise;
    }

    const loadTask = (async () => {
        const mdCount = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
            ? app.vault.getMarkdownFiles().length
            : 0;
        const vaultId = app?.vault?.getName ? app.vault.getName() : "default";
        const discovered = discoverVectorIndexDirectory(app, options.searchIndexFolder);
        let engine = null;

        if (discovered) {
            const { rootDir, fs, path } = discovered;
            const binPath = path.join(rootDir, "model", "model_and_index.bin");
            const metaPath = path.join(rootDir, "model", "vault_metadata.json");
            const dbVecPath = path.join(rootDir, "vector_db", "vectors.bin");
            const dbIdxPath = path.join(rootDir, "vector_db", "index.json");
            const hasVecDb = fs.existsSync(dbVecPath) && fs.existsSync(dbIdxPath);

            const fsp = fs.promises;
            if (fsp && typeof fsp.readFile === "function") {
                const reads = [fsp.readFile(binPath), fsp.readFile(metaPath, "utf-8")];
                if (hasVecDb) {
                    reads.push(fsp.readFile(dbVecPath), fsp.readFile(dbIdxPath, "utf-8"));
                }
                const [binBuffer, metaStr, dbBuffer, dbIdxStr] = await Promise.all(reads);
                engine = new MathVaultSearchEngine(binBuffer, JSON.parse(metaStr));
                if (hasVecDb && dbBuffer && dbIdxStr) {
                    try {
                        engine.attachVectorDb(dbBuffer, JSON.parse(dbIdxStr));
                    } catch (_) {}
                }
            } else {
                const binBuffer = fs.readFileSync(binPath);
                const metaJson = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
                engine = new MathVaultSearchEngine(binBuffer, metaJson);
                if (hasVecDb) {
                    try {
                        engine.attachVectorDb(fs.readFileSync(dbVecPath), JSON.parse(fs.readFileSync(dbIdxPath, "utf-8")));
                    } catch (_) {}
                }
            }

            // Supplement unindexed vault notes purely from RAM metadataCache (0 disk reads, <3ms!)
            const indexedPaths = new Set((engine.notes || []).map(n => n?.p).filter(Boolean));
            const fastDeltaNotes = buildFastMetadataDeltaFromVault(app, options, indexedPaths);
            if (fastDeltaNotes.length > 0) {
                engine.appendUnindexedLiveNotes(fastDeltaNotes, []);
            }
        } else {
            // Standalone Pure-JS Live Engine (parallel batched cachedRead)
            engine = new MathVaultSearchEngine(null, null);
            const live = await buildLiveNotesAndChunksFromVault(app, options, null);
            engine.attachLiveNotesAndChunks(live.notes, live.chunks);
        }

        const backlinkScores = computeBacklinkGraphScores(app);
        engine.setBacklinkScores(backlinkScores);
        const metaIndex = buildLiveVaultMetadataIndex(app, engine, options);

        cachedEngineState = {
            engine,
            metaIndex,
            backlinkScores,
            vaultId,
            noteCount: mdCount,
            builtAt: Date.now(),
            loadingPromise: null
        };
        return engine;
    })();

    cachedEngineState.loadingPromise = loadTask;
    try {
        return await loadTask;
    } catch (err) {
        cachedEngineState.loadingPromise = null;
        throw err;
    }
}

async function warmUpSearchCache(app, options = {}) {
    return await getOrLoadSearchEngine(app, options);
}

async function updateSearchIndex(app, options = {}) {
    const discovered = discoverVectorIndexDirectory(app, options.searchIndexFolder);
    if (discovered) {
        const { rootDir, fs, path } = discovered;
        const scriptPath = path.join(rootDir, "build_vector_db.py");
        if (fs.existsSync(scriptPath)) {
            const req = (typeof window !== "undefined" && window.require) ? window.require : require;
            const childProcess = req("child_process");
            const pythonCandidates = [
                "/opt/homebrew/Caskroom/miniforge/base/bin/python3",
                "/opt/homebrew/bin/python3",
                "/usr/local/bin/python3",
                "python3"
            ];
            let lastErr = null;
            for (const pyBin of pythonCandidates) {
                try {
                    await new Promise((resolve, reject) => {
                        childProcess.execFile(
                            pyBin,
                            [scriptPath],
                            { timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
                            (err, stdout, stderr) => {
                                if (err) {
                                    reject(new Error(stderr || err.message));
                                    return;
                                }
                                resolve(stdout);
                            }
                        );
                    });
                    lastErr = null;
                    break;
                } catch (err) {
                    lastErr = err;
                    if (!String(err.message || "").includes("ENOENT")) break;
                }
            }
            if (lastErr) throw lastErr;
        }
    }

    return await getOrLoadSearchEngine(app, { ...options, forceReload: true });
}

function buildNoteWikilink(noteMeta, sectionHeading = "") {
    const basename = noteMeta.b || "";
    const cleanTitle = noteMeta.t || stripTimestampPrefix(basename);
    if (sectionHeading) {
        const leafHeading = sectionHeading.includes(" > ")
            ? sectionHeading.split(" > ").pop().trim()
            : sectionHeading.trim();
        if (leafHeading) {
            return `[[${basename}#${leafHeading}|${leafHeading}]]`;
        }
    }
    if (basename && cleanTitle && basename !== cleanTitle) {
        return `[[${basename}|${cleanTitle}]]`;
    }
    return `[[${basename || cleanTitle}]]`;
}

// ============================================================================
// METADATA PRE-FILTERING & QUERY CONSTRAINTS
// ============================================================================

function extractQueryConstraints(textQuery, opts = {}) {
    const s = String(textQuery || "");
    const allowExcluded = opts.allowExcluded !== false;
    const requiredTerms = [];
    const excludedTerms = [];
    const reqSeen = new Set();
    const excSeen = new Set();

    const addReq = (raw) => {
        const clean = String(raw || "").trim();
        if (!clean) return;
        const key = clean.toLowerCase();
        if (!reqSeen.has(key)) {
            reqSeen.add(key);
            requiredTerms.push(clean);
        }
    };
    const addExc = (raw) => {
        const clean = String(raw || "").trim();
        if (!clean) return;
        const key = clean.toLowerCase();
        if (!excSeen.has(key)) {
            excSeen.add(key);
            excludedTerms.push(clean);
        }
    };

    const tokenRe = /(^|\s)(?:(-)"([^"]+)"|(\+?)"([^"]+)"|\+([^\s"]+)|(-)([a-zA-ZäöüÄÖÜß][a-zA-ZäöüÄÖÜß0-9_-]*))/g;
    const semanticTextQuery = s.replace(tokenRe, (full, lead, negQ, negPhrase, posQ, reqPhrase, reqWord, negW, excWord) => {
        if (negQ && negPhrase !== undefined) {
            if (allowExcluded) {
                addExc(negPhrase);
                return lead;
            }
            return full;
        }
        if (reqPhrase !== undefined) {
            addReq(reqPhrase);
            return `${lead}${reqPhrase}`;
        }
        if (reqWord !== undefined) {
            addReq(reqWord);
            return `${lead}${reqWord}`;
        }
        if (negW && excWord !== undefined) {
            if (allowExcluded) {
                addExc(excWord);
                return lead;
            }
            return full;
        }
        return full;
    }).replace(/\s+/g, " ").trim();

    return { semanticTextQuery, requiredTerms, excludedTerms };
}

function matchesRequiredTerm(haystackLower, haystackFold, term) {
    if (!term) return true;
    const tLower = typeof term === "string" ? term.toLowerCase().trim() : term.lower;
    const tFold = typeof term === "string" ? foldGermanText(tLower, true) : term.fold;
    if (!tLower) return true;
    if (haystackLower && haystackLower.includes(tLower)) return true;
    if (tFold && haystackFold && haystackFold.includes(tFold)) return true;
    return false;
}

function getNoteFullSearchTexts(note) {
    if (!note) return { lower: "", fold: "" };
    if (typeof note._fullText === "string" && typeof note._fullTextFold === "string") {
        return { lower: note._fullText, fold: note._fullTextFold };
    }
    const chunkText = Array.isArray(note._chunks)
        ? note._chunks.map(c => `${c.h || ""} ${c.x || ""}`).join(" ")
        : "";
    const lower = [
        note.t || "",
        note.b || "",
        (note.a || []).join(" "),
        note.s || "",
        note.f || "",
        chunkText
    ].join(" ").toLowerCase();
    const fold = foldGermanText(lower, true);
    note._fullText = lower;
    note._fullTextFold = fold;
    return { lower, fold };
}

const BUILTIN_METADATA_FIELD_LABELS = {
    tag: { label: "tag", desc: "Tags (#... oder Frontmatter tags)" },
    wort: { label: "wort", desc: "Muss Wort/Text enthalten (z. B. wort:Fourier oder -wort:Archiv)" },
    created: { label: "created", desc: "Erstellungsdatum (>=, <=, >, <, .., 7d, 30d, heute)" },
    modified: { label: "modified", desc: "Änderungsdatum (>=, <=, >, <, .., 7d, 30d)" },
    ordner: { label: "ordner", desc: "Ordner / Pfad im Vault" },
    up: { label: "up", desc: "Oberthema (Frontmatter up)" },
    mytags: { label: "mytags", desc: "Modul / Thema (Frontmatter mytags)" },
    parent: { label: "parent", desc: "Parent-Notiz" },
    child: { label: "child", desc: "Child-Notiz" },
    siblings: { label: "siblings", desc: "Geschwister-Notiz" },
    requires: { label: "requires", desc: "Voraussetzung (requires)" },
    required_by: { label: "required_by", desc: "Wird benötigt von (required_by)" },
    done: { label: "done", desc: "Erledigt-Status (true / false)" },
    correct: { label: "correct", desc: "Korrekt-Status" },
    topic: { label: "topic", desc: "Thema (topic)" }
};

function flattenMetadataValues(raw) {
    if (raw === null || raw === undefined) return [];
    if (Array.isArray(raw)) {
        const out = [];
        for (const item of raw) {
            out.push(...flattenMetadataValues(item));
        }
        return out;
    }
    if (typeof raw === "boolean" || typeof raw === "number") {
        return [String(raw)];
    }
    if (typeof raw === "object") {
        if (typeof raw.display === "string" && raw.display.trim()) return [raw.display.trim()];
        if (typeof raw.path === "string" && raw.path.trim()) return [stripTimestampPrefix(raw.path.replace(/\.md$/i, ""))];
        if (typeof raw.toISO === "function") return [raw.toISO()];
        return [];
    }
    const str = String(raw).trim();
    if (!str) return [];

    const wlMatch = str.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
    if (wlMatch) {
        const alias = (wlMatch[2] || "").trim();
        const target = stripTimestampPrefix((wlMatch[1] || "").split("#")[0].trim());
        return alias && alias !== target ? [alias, target] : [alias || target].filter(Boolean);
    }
    return [str];
}

function parseFlexibleDateMs(raw, endOfDay = false) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "number" && !isNaN(raw)) return raw;
    if (raw instanceof Date && !isNaN(raw.getTime())) return raw.getTime();

    const s = String(raw).trim().toLowerCase();
    if (!s) return null;

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const DAY_MS = 24 * 60 * 60 * 1000;

    if (s === "heute" || s === "today") {
        return endOfDay ? startOfToday + DAY_MS - 1 : startOfToday;
    }
    if (s === "gestern" || s === "yesterday") {
        return endOfDay ? startOfToday - 1 : startOfToday - DAY_MS;
    }

    const relMatch = s.match(/^(\d+)\s*([dwmy])$/);
    if (relMatch) {
        const n = parseInt(relMatch[1], 10);
        const unit = relMatch[2];
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (unit === "d") d.setDate(d.getDate() - n);
        else if (unit === "w") d.setDate(d.getDate() - n * 7);
        else if (unit === "m") d.setMonth(d.getMonth() - n);
        else if (unit === "y") d.setFullYear(d.getFullYear() - n);
        return endOfDay ? d.getTime() + DAY_MS - 1 : d.getTime();
    }

    const deMatch = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (deMatch) {
        const dd = parseInt(deMatch[1], 10);
        const mm = parseInt(deMatch[2], 10) - 1;
        const yyyy = parseInt(deMatch[3], 10);
        if (deMatch[4] !== undefined) {
            return new Date(yyyy, mm, dd, parseInt(deMatch[4], 10), parseInt(deMatch[5], 10)).getTime();
        }
        return endOfDay
            ? new Date(yyyy, mm, dd, 23, 59, 59, 999).getTime()
            : new Date(yyyy, mm, dd, 0, 0, 0, 0).getTime();
    }

    const isoMatch = s.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:[t\s](\d{1,2}):(\d{2}))?/);
    if (isoMatch) {
        const yyyy = parseInt(isoMatch[1], 10);
        const hasMonth = isoMatch[2] !== undefined;
        const hasDay = isoMatch[3] !== undefined;
        const mm = hasMonth ? parseInt(isoMatch[2], 10) - 1 : (endOfDay ? 11 : 0);
        const dd = hasDay ? parseInt(isoMatch[3], 10) : (endOfDay ? new Date(yyyy, mm + 1, 0).getDate() : 1);
        if (isoMatch[4] !== undefined) {
            return new Date(yyyy, mm, dd, parseInt(isoMatch[4], 10), parseInt(isoMatch[5], 10)).getTime();
        }
        return endOfDay
            ? new Date(yyyy, mm, dd, 23, 59, 59, 999).getTime()
            : new Date(yyyy, mm, dd, 0, 0, 0, 0).getTime();
    }

    const zkMatch = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/);
    if (zkMatch) {
        return new Date(
            parseInt(zkMatch[1], 10),
            parseInt(zkMatch[2], 10) - 1,
            parseInt(zkMatch[3], 10),
            parseInt(zkMatch[4], 10),
            parseInt(zkMatch[5], 10)
        ).getTime();
    }

    return null;
}

function formatShortGermanDate(ms) {
    if (!ms || isNaN(ms)) return "";
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

function buildLiveVaultMetadataIndex(app, engine = null, options = {}) {
    const byPath = new Map();
    const fieldCounts = new Map();
    const valuesByField = new Map();
    const excludedFolder = String(options.templateFolder || "").trim().replace(/^\/+|\/+$/g, "");

    const bumpFieldValue = (fieldKey, valStr) => {
        if (!fieldKey || !valStr) return;
        fieldCounts.set(fieldKey, (fieldCounts.get(fieldKey) || 0) + 1);
        if (!valuesByField.has(fieldKey)) {
            valuesByField.set(fieldKey, new Map());
        }
        const vMap = valuesByField.get(fieldKey);
        vMap.set(valStr, (vMap.get(valStr) || 0) + 1);
    };

    const dvApi = app?.plugins?.plugins?.dataview?.api || null;
    const mdFiles = (app?.vault && typeof app.vault.getMarkdownFiles === "function")
        ? app.vault.getMarkdownFiles()
        : [];

    const engineNoteByPath = new Map();
    if (engine && Array.isArray(engine.notes)) {
        for (const n of engine.notes) {
            if (n && n.p) engineNoteByPath.set(n.p, n);
        }
    }

    for (const file of mdFiles) {
        if (!file || !file.path) continue;
        if (excludedFolder && (file.path === excludedFolder || file.path.startsWith(excludedFolder + "/"))) {
            continue;
        }

        const cache = app.metadataCache?.getFileCache?.(file) || {};
        const fm = cache.frontmatter || {};
        const folder = file.parent && file.parent.path && file.parent.path !== "/"
            ? file.parent.path
            : "";

        const tagSet = new Set();
        const rawFmTags = flattenMetadataValues(fm.tags ?? fm.tag);
        for (const t of rawFmTags) {
            const cleanT = t.replace(/^#/, "").trim();
            if (cleanT) tagSet.add(cleanT);
        }
        if (Array.isArray(cache.tags)) {
            for (const tObj of cache.tags) {
                const cleanT = String(tObj.tag || "").replace(/^#/, "").trim();
                if (cleanT) tagSet.add(cleanT);
            }
        }

        const rawCreated = fm["created date"] ?? fm.created ?? fm.date ?? null;
        let createdMs = parseFlexibleDateMs(rawCreated, false);
        if (!createdMs) {
            createdMs = parseFlexibleDateMs(file.basename, false);
        }
        if (!createdMs && file.stat?.ctime) {
            createdMs = file.stat.ctime;
        }
        const modifiedMs = file.stat?.mtime || createdMs || 0;

        const props = {};
        for (const [rawKey, rawVal] of Object.entries(fm)) {
            const k = String(rawKey).trim().toLowerCase();
            if (!k || k === "position" || k === "tags" || k === "tag" || k === "created date" || k === "created") continue;
            const vals = flattenMetadataValues(rawVal);
            if (vals.length > 0) {
                props[k] = vals;
            }
        }

        const tagsArr = Array.from(tagSet);
        const tagsLower = tagsArr.map(t => t.toLowerCase());

        for (const t of tagsArr) bumpFieldValue("tag", t);
        if (folder) bumpFieldValue("ordner", folder);
        for (const [k, vals] of Object.entries(props)) {
            for (const v of vals) {
                if (v.length <= 120) bumpFieldValue(k, v);
            }
        }

        const engNote = engineNoteByPath.get(file.path);
        byPath.set(file.path, {
            path: file.path,
            fileObj: file,
            basename: file.basename,
            title: engNote?.t || stripTimestampPrefix(file.basename),
            folder,
            folderLower: folder.toLowerCase(),
            tags: tagsArr,
            tagsLower,
            createdMs: createdMs || 0,
            modifiedMs,
            props,
            engineNote: engNote || null
        });
    }

    for (const coreKey of ["tag", "wort", "created", "modified", "ordner"]) {
        if (!fieldCounts.has(coreKey)) {
            fieldCounts.set(coreKey, byPath.size);
        }
    }

    return {
        byPath,
        fieldCounts,
        valuesByField,
        hasDataview: Boolean(dvApi)
    };
}

function parseMetadataFilterToken(rawInput) {
    let s = String(rawInput || "").trim();
    if (!s) return null;

    let negated = false;
    if (s.startsWith("-") || s.startsWith("!")) {
        negated = true;
        s = s.slice(1).trim();
    }
    if (!s) return null;

    if (s.startsWith("#")) {
        const tagVal = s.slice(1).trim();
        if (!tagVal) return null;
        return {
            key: "tag",
            op: ":",
            value: tagVal,
            negated,
            rawLabel: `${negated ? "-" : ""}#${tagVal}`
        };
    }

    const match = s.match(/^([a-zA-ZäöüÄÖÜß0-9_ -]+?)\s*(>=|<=|>|<|=|:)\s*(.+)$/);
    if (!match) return null;

    let key = match[1].trim().toLowerCase();
    let op = match[2];
    let val = match[3].trim().replace(/^["']|["']$/g, "");
    if (!val) return null;

    if (key === "tags") key = "tag";
    if (key === "word" || key === "text" || key === "contains" || key === "enthaelt" || key === "enthält" || key === "must") key = "wort";
    if (key === "folder" || key === "path" || key === "pfad") key = "ordner";
    if (key === "date" || key === "datum" || key === "created date") key = "created";
    if (key === "mtime" || key === "geändert" || key === "geaendert") key = "modified";

    if (op === ":" && /^(>=|<=|>|<)/.test(val)) {
        const innerOp = val.match(/^(>=|<=|>|<)\s*(.+)$/);
        if (innerOp) {
            op = innerOp[1];
            val = innerOp[2].trim();
        }
    }
    if ((key === "created" || key === "modified") && val.includes("..")) {
        op = "..";
    }
    if (key === "tag") {
        val = val.replace(/^#/, "");
    }

    const displayOp = op === ":" ? ": " : ` ${op} `;
    return {
        key,
        op,
        value: val,
        negated,
        rawLabel: key === "tag"
            ? `${negated ? "-" : ""}#${val}`
            : `${negated ? "-" : ""}${key}${displayOp}${val}`
    };
}

function matchesSingleMetadataFilter(meta, filter) {
    if (!meta || !filter) return true;
    const valLow = String(filter.value || "").toLowerCase();
    let matched = false;

    if (filter.key === "tag") {
        matched = meta.tagsLower.some(t => t === valLow || t.startsWith(valLow + "/") || t.includes(valLow));
    } else if (filter.key === "wort") {
        if (meta.engineNote) {
            const { lower, fold } = getNoteFullSearchTexts(meta.engineNote);
            matched = matchesRequiredTerm(lower, fold, filter.value);
        } else {
            const fallbackLower = `${meta.title || ""} ${meta.basename || ""} ${(meta.props?.aliases || []).join(" ")}`.toLowerCase();
            matched = matchesRequiredTerm(fallbackLower, foldGermanText(fallbackLower, true), filter.value);
        }
    } else if (filter.key === "ordner") {
        if (!valLow || valLow === "/" || valLow === "root") {
            matched = meta.folder === "";
        } else {
            matched = meta.folderLower === valLow
                || meta.folderLower.startsWith(valLow + "/")
                || meta.folderLower.includes(valLow);
        }
    } else if (filter.key === "created" || filter.key === "modified") {
        const targetMs = filter.key === "created" ? meta.createdMs : meta.modifiedMs;
        if (!targetMs) {
            matched = false;
        } else if (filter.op === ".." || filter.value.includes("..")) {
            const [startStr, endStr] = filter.value.split("..").map(x => x.trim());
            const startMs = parseFlexibleDateMs(startStr, false);
            const endMs = parseFlexibleDateMs(endStr, true);
            matched = (startMs === null || targetMs >= startMs) && (endMs === null || targetMs <= endMs);
        } else if (filter.op === ">=") {
            const bound = parseFlexibleDateMs(filter.value, false);
            matched = bound !== null && targetMs >= bound;
        } else if (filter.op === ">") {
            const bound = parseFlexibleDateMs(filter.value, true);
            matched = bound !== null && targetMs > bound;
        } else if (filter.op === "<=") {
            const bound = parseFlexibleDateMs(filter.value, true);
            matched = bound !== null && targetMs <= bound;
        } else if (filter.op === "<") {
            const bound = parseFlexibleDateMs(filter.value, false);
            matched = bound !== null && targetMs < bound;
        } else {
            const startMs = parseFlexibleDateMs(filter.value, false);
            const endMs = parseFlexibleDateMs(filter.value, true);
            matched = startMs !== null && endMs !== null && targetMs >= startMs && endMs >= targetMs;
        }
    } else {
        const propVals = meta.props[filter.key];
        if (Array.isArray(propVals) && propVals.length > 0) {
            if (valLow === "*" || valLow === "exists") {
                matched = true;
            } else {
                matched = propVals.some(pv => String(pv).toLowerCase().includes(valLow));
            }
        } else if (valLow === "false" || valLow === "leer" || valLow === "empty") {
            matched = filter.key === "done" || valLow === "leer" || valLow === "empty";
        }
    }

    return filter.negated ? !matched : matched;
}

function evaluateMetadataFilters(metaIndex, filters) {
    const allowedPaths = new Set();
    const matchingMeta = [];

    for (const [relPath, meta] of metaIndex.byPath.entries()) {
        let ok = true;
        for (const f of filters) {
            if (!matchesSingleMetadataFilter(meta, f)) {
                ok = false;
                break;
            }
        }
        if (ok) {
            allowedPaths.add(relPath);
            matchingMeta.push(meta);
        }
    }

    return { allowedPaths, matchingMeta };
}

// ============================================================================
// NAVIGATION, LIVE LATEX-SUITE EXPANSION & MATHJAX RENDERING
// ============================================================================

async function openNoteAtLine(app, relPath, basename = "", line = null) {
    const tfile = app.vault.getAbstractFileByPath(relPath)
        || app.metadataCache?.getFirstLinkpathDest?.(basename || relPath, "");
    if (!tfile || !app.workspace?.getLeaf) {
        if (typeof Notice !== "undefined") {
            new Notice(`Datei im Vault nicht gefunden: ${relPath}`);
        }
        return false;
    }

    const leaf = app.workspace.getLeaf(false);
    if (leaf && typeof leaf.openFile === "function") {
        await leaf.openFile(tfile);
        if (typeof line === "number" && line > 0) {
            const openedEditor = app.workspace?.activeEditor?.editor || leaf.view?.editor;
            if (openedEditor && typeof openedEditor.setCursor === "function") {
                openedEditor.setCursor({ line, ch: 0 });
                if (typeof openedEditor.scrollIntoView === "function") {
                    openedEditor.scrollIntoView(
                        { from: { line, ch: 0 }, to: { line, ch: 0 } },
                        true
                    );
                }
            }
        }
    }
    return true;
}

function sanitizeLiveLatexForPreview(rawTex) {
    if (!rawTex || typeof rawTex !== "string") return "";
    let s = rawTex.trim();
    s = s.replace(/^\$\$?|\$\$?$/g, "").trim();
    s = s.replace(/^\{\}|\{\}$/g, "").trim();
    if (!s) return "";

    s = s.replace(/\\$/g, "");
    s = s.replace(/\{\s*\}/g, "{\\square}");
    s = s.replace(/(\\(?:d|t)?frac\s*\{[^{}]*\})(?!\s*\{)/g, "$1{\\square}");

    let braceDepth = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === "\\" && i + 1 < s.length) {
            i++;
            continue;
        }
        if (s[i] === "{") braceDepth++;
        else if (s[i] === "}") {
            if (braceDepth > 0) braceDepth--;
        }
    }
    if (braceDepth > 0) {
        if (s.endsWith("{")) s += "\\square";
        s += "}".repeat(braceDepth);
    }

    const leftCount = (s.match(/\\left\b/g) || []).length;
    const rightCount = (s.match(/\\right\b/g) || []).length;
    if (leftCount > rightCount) {
        s += " \\right.".repeat(leftCount - rightCount);
    }

    return s;
}

function getObsidianModule(tp = null) {
    if (tp?.obsidian) return tp.obsidian;
    try {
        return require("obsidian");
    } catch (_) {
        return null;
    }
}

function renderInlineLatexElement(rawTex, display = false, tp = null) {
    const wrap = document.createElement("span");
    wrap.className = "math math-inline";
    wrap.style.cssText = "display: inline-flex; align-items: center; vertical-align: middle; margin: 0 2px;";

    const cleanTex = sanitizeLiveLatexForPreview(rawTex);
    if (!cleanTex) return wrap;

    const obs = getObsidianModule(tp);
    const renderMathFn = obs?.renderMath || (typeof window !== "undefined" ? window.renderMath : null);

    try {
        if (typeof renderMathFn === "function") {
            const el = renderMathFn(cleanTex, display);
            if (el) {
                wrap.appendChild(el);
                return wrap;
            }
        }
        if (typeof window !== "undefined" && window.MathJax && typeof window.MathJax.tex2chtml === "function") {
            const el = window.MathJax.tex2chtml(cleanTex, { display });
            if (el) {
                wrap.appendChild(el);
                return wrap;
            }
        }
    } catch (_) {}

    const codeEl = document.createElement("code");
    codeEl.style.cssText = "font-family: var(--font-monospace, monospace); font-size: 12px; color: var(--text-normal);";
    codeEl.textContent = cleanTex;
    wrap.appendChild(codeEl);
    return wrap;
}

function flushObsidianMathStyles(tp = null) {
    try {
        const obs = getObsidianModule(tp);
        const finishFn = obs?.finishRenderMath || (typeof window !== "undefined" ? window.finishRenderMath : null);
        if (typeof finishFn === "function") {
            finishFn();
        }
    } catch (_) {}
}

function appendTextWithRenderedMath(containerEl, rawText, tp = null) {
    if (!containerEl || !rawText) return;
    const s = String(rawText);
    if (!s.includes("$")) {
        containerEl.appendChild(document.createTextNode(s));
        return;
    }

    const re = /\$\$([\s\S]*?)\$\$|(?<!\$)\$(?!\$)([^\$\r\n]+?)\$(?!\$)/g;
    let lastIdx = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
        if (m.index > lastIdx) {
            containerEl.appendChild(document.createTextNode(s.slice(lastIdx, m.index)));
        }
        const tex = (m[1] !== undefined ? m[1] : m[2]).trim();
        if (tex) {
            containerEl.appendChild(renderInlineLatexElement(tex, false, tp));
        }
        lastIdx = re.lastIndex;
    }
    if (lastIdx < s.length) {
        containerEl.appendChild(document.createTextNode(s.slice(lastIdx)));
    }
}

function findActiveMathSpan(value, cursorPos) {
    if (!value || typeof value !== "string") return null;
    const dollars = [];
    for (let i = 0; i < value.length; i++) {
        if (value[i] === "\\" && i + 1 < value.length) {
            i++;
            continue;
        }
        if (value[i] === "$") {
            dollars.push(i);
        }
    }

    for (let p = 0; p < dollars.length; p += 2) {
        const openIdx = dollars[p];
        const closeIdx = (p + 1 < dollars.length) ? dollars[p + 1] : -1;
        const innerStart = openIdx + 1;
        const innerEnd = closeIdx !== -1 ? closeIdx : value.length;
        if (cursorPos >= innerStart && cursorPos <= innerEnd) {
            return { openIdx, closeIdx, innerStart, innerEnd };
        }
    }
    return null;
}

function applyLatexSuiteLiveExpansion(value, cursorPos) {
    const span = findActiveMathSpan(value, cursorPos);
    if (!span || cursorPos <= span.innerStart) {
        return { value, cursor: cursorPos, expanded: false };
    }

    const prefixBeforeSpan = value.slice(0, span.innerStart);
    const mathBefore = value.slice(span.innerStart, cursorPos);
    const after = value.slice(cursorPos);

    const finish = (newMathBefore, insertAfter = "") => {
        const newBefore = prefixBeforeSpan + newMathBefore;
        return {
            value: newBefore + insertAfter + after,
            cursor: newBefore.length,
            expanded: true
        };
    };

    if (mathBefore.endsWith("//")) {
        return finish(mathBefore.slice(0, -2) + "\\frac{", "}{}");
    }

    if (mathBefore.endsWith("/") && !mathBefore.endsWith("\\/")) {
        const expr = mathBefore.slice(0, -1);
        const i = expr.length - 1;
        if (i >= 0) {
            let numStart = -1;
            if (expr[i] === ")" || expr[i] === "}") {
                const closeCh = expr[i];
                const openCh = closeCh === ")" ? "(" : "{";
                let depth = 0;
                for (let j = i; j >= 0; j--) {
                    if (expr[j] === closeCh) depth++;
                    else if (expr[j] === openCh) {
                        depth--;
                        if (depth === 0) {
                            numStart = j;
                            let k = j - 1;
                            while (k >= 0 && /[a-zA-Z]/.test(expr[k])) k--;
                            if (k >= 0 && expr[k] === "\\") numStart = k;
                            break;
                        }
                    }
                }
            } else {
                let j = i;
                while (j >= 0 && !/[\s+=,;({\[]/.test(expr[j])) {
                    j--;
                }
                numStart = j + 1;
            }

            if (numStart >= 0 && numStart < expr.length) {
                let numerator = expr.slice(numStart);
                if (numerator.startsWith("(") && numerator.endsWith(")")) {
                    numerator = numerator.slice(1, -1);
                }
                if (numerator.length > 0 && !numerator.endsWith("\\")) {
                    return finish(expr.slice(0, numStart) + `\\frac{${numerator}}{`, "}");
                }
            }
        }
    }

    const STATIC_SNIPPETS = [
        ["@a", "\\alpha", ""],
        ["@b", "\\beta", ""],
        ["@g", "\\gamma", ""],
        ["@G", "\\Gamma", ""],
        ["@d", "\\delta", ""],
        ["@D", "\\Delta", ""],
        ["@e", "\\epsilon", ""],
        [":e", "\\varepsilon", ""],
        ["@z", "\\zeta", ""],
        ["@t", "\\theta", ""],
        ["@T", "\\Theta", ""],
        [":t", "\\vartheta", ""],
        ["@i", "\\iota", ""],
        ["@k", "\\kappa", ""],
        ["@l", "\\lambda", ""],
        ["@L", "\\Lambda", ""],
        ["@s", "\\sigma", ""],
        ["@S", "\\Sigma", ""],
        ["@u", "\\upsilon", ""],
        ["@U", "\\Upsilon", ""],
        ["@o", "\\omega", ""],
        ["@O", "\\Omega", ""],
        ["@p", "\\varphi", ""],
        ["ome", "\\omega", ""],
        ["Ome", "\\Omega", ""],
        ["invs", "^{-1}", ""],
        ["sr", "^{2}", ""],
        ["cb", "^{3}", ""],
        ["sq", "\\sqrt{", "}"],
        ["ee", "e^{", "}"],
        ["xx", "\\cdot", ""],
        ["**", "\\cdot", ""],
        ["ooo", "\\infty", ""],
        ["nabl", "\\nabla", ""],
        ["ddt", "\\frac{d}{dt} ", ""],
        ["infi", "\\int_{-\\infty}^{\\infty} ", ""],
        ["oinf", "\\int_{0}^{\\infty} ", ""],
        ["iiint", "\\iiint", ""],
        ["iint", "\\iint", ""],
        ["oint", "\\oint", ""],
        ["!=", "\\neq", ""],
        [">=", "\\geq", ""],
        ["<=", "\\leq", ""],
        ["->", "\\to", ""],
        ["=>", "\\implies", ""],
        ["+-", "\\pm", ""],
        ["-+", "\\mp", ""],
        ["FF", "\\mathcal{F}", ""],
        ["LL", "\\mathcal{L}", ""],
        ["HH", "\\mathcal{H}", ""],
        ["RR", "\\mathbb{R}", ""],
        ["CC", "\\mathbb{C}", ""],
        ["ZZ", "\\mathbb{Z}", ""],
        ["NN", "\\mathbb{N}", ""]
    ];

    for (const [trig, repBefore, repAfter] of STATIC_SNIPPETS) {
        if (mathBefore.endsWith(trig)) {
            const prevIdx = mathBefore.length - trig.length - 1;
            const prevCh = prevIdx >= 0 ? mathBefore[prevIdx] : "";
            if (prevCh === "\\") continue;
            if (/^[a-zA-Z]+$/.test(trig) && /^[a-zA-Z]$/.test(prevCh) && !["sr", "cb", "invs"].includes(trig)) {
                continue;
            }
            return finish(mathBefore.slice(0, -trig.length) + repBefore, repAfter);
        }
    }

    const accentMatch = mathBefore.match(/(^|[^a-zA-Z\\])([a-zA-Z])(vec|hat|bar|dot|ddot|tilde|und)$/);
    if (accentMatch) {
        const sym = accentMatch[2];
        const kind = accentMatch[3] === "und" ? "underline" : accentMatch[3];
        const cutLen = sym.length + accentMatch[3].length;
        return finish(mathBefore.slice(0, -cutLen) + `\\${kind}{${sym}}`, "");
    }

    const bareCmdRe = /(^|[^a-zA-Z\\])(alpha|beta|gamma|Gamma|delta|Delta|epsilon|varepsilon|zeta|eta|theta|vartheta|Theta|kappa|lambda|Lambda|mu|nu|xi|pi|rho|sigma|Sigma|tau|phi|varphi|Phi|chi|psi|Psi|omega|Omega|nabla|partial|infty|cdot|times|sum|prod|int|rot|div)$/;
    const bareMatch = mathBefore.match(bareCmdRe);
    if (bareMatch) {
        const word = bareMatch[2];
        const rep = (word === "rot" || word === "div") ? `\\text{${word}} ` : `\\${word}`;
        return finish(mathBefore.slice(0, -word.length) + rep, "");
    }

    const subMatch = mathBefore.match(/(^|[^\\])([A-Za-z])(\d)$/);
    if (subMatch) {
        return finish(mathBefore.slice(0, -2) + `${subMatch[2]}_{${subMatch[3]}}`, "");
    }
    const greekSubMatch = mathBefore.match(/(\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|pi|rho|sigma|phi|varphi|omega|Omega))(\d)$/);
    if (greekSubMatch) {
        return finish(mathBefore.slice(0, -1) + `_{${greekSubMatch[2]}}`, "");
    }

    return { value, cursor: cursorPos, expanded: false };
}

function handleLatexSuiteTabOut(value, cursorPos) {
    const span = findActiveMathSpan(value, cursorPos);
    if (!span) return null;

    const nextCloseBrace = value.indexOf("}", cursorPos);
    if (nextCloseBrace !== -1 && nextCloseBrace < span.innerEnd) {
        if (value[nextCloseBrace + 1] === "{") {
            return nextCloseBrace + 2;
        }
        return nextCloseBrace + 1;
    }

    if (span.closeIdx !== -1) {
        return span.closeIdx + 1;
    }
    return null;
}

// ============================================================================
// INTERACTIVE HYBRID VAULT SEARCH MODAL
// ============================================================================

function openHybridVectorSearchModal(app, engine, options = {}, tp = null) {
    return new Promise((resolve) => {
        if (typeof document === "undefined") {
            resolve(null);
            return;
        }

        let currentEngine = engine || null;
        let metaIndex = options.initialMetaIndex || (
            currentEngine
                ? (cachedEngineState.metaIndex || buildLiveVaultMetadataIndex(app, currentEngine, options))
                : { byPath: new Map(), fieldCounts: new Map(), valuesByField: new Map(), hasDataview: false }
        );
        if (currentEngine && (!currentEngine.backlinkScores || currentEngine.backlinkScores.size === 0)) {
            currentEngine.setBacklinkScores(cachedEngineState.backlinkScores || computeBacklinkGraphScores(app));
        }
        const activeFilters = [];
        let wordQuery = String(options.query || "").trim();
        let currentResults = [];
        let selectedResultIdx = 0;
        let debounceTimer = null;

        try {
            const obs = getObsidianModule(tp);
            const loadMj = obs?.loadMathJax || (typeof window !== "undefined" ? window.loadMathJax : null);
            if (typeof loadMj === "function") {
                Promise.resolve(loadMj()).then(() => {
                    updateMathPreview(wordQuery);
                }).catch(() => {});
            }
        } catch (_) {}

        const getSortedFieldSuggestions = () => {
            const priority = ["tag", "wort", "created", "ordner", "up", "mytags", "done", "modified", "parent", "child", "requires", "required_by", "topic", "correct", "siblings"];
            const allKeys = Array.from(metaIndex.fieldCounts.keys());
            allKeys.sort((a, b) => {
                const pa = priority.indexOf(a);
                const pb = priority.indexOf(b);
                if (pa !== -1 && pb !== -1) return pa - pb;
                if (pa !== -1) return -1;
                if (pb !== -1) return 1;
                return (metaIndex.fieldCounts.get(b) || 0) - (metaIndex.fieldCounts.get(a) || 0);
            });
            return allKeys.map(k => ({
                type: "field",
                key: k,
                value: `${k}:`,
                label: `${k}:`,
                desc: BUILTIN_METADATA_FIELD_LABELS[k]?.desc || `${metaIndex.fieldCounts.get(k) || 0} Einträge`
            }));
        };

        const currentYear = new Date().getFullYear();
        const getDatePresets = (fieldKey, negPrefix) => [
            { type: "filter", value: `${negPrefix}${fieldKey}:>=heute`, label: `${negPrefix}${fieldKey}:>=heute`, desc: "Heute erstellt/geändert" },
            { type: "filter", value: `${negPrefix}${fieldKey}:>=7d`, label: `${negPrefix}${fieldKey}:>=7d`, desc: "Letzte 7 Tage" },
            { type: "filter", value: `${negPrefix}${fieldKey}:>=30d`, label: `${negPrefix}${fieldKey}:>=30d`, desc: "Letzte 30 Tage" },
            { type: "filter", value: `${negPrefix}${fieldKey}:>=90d`, label: `${negPrefix}${fieldKey}:>=90d`, desc: "Letzte 3 Monate" },
            { type: "filter", value: `${negPrefix}${fieldKey}:>=${currentYear}-01-01`, label: `${negPrefix}${fieldKey}:>=${currentYear}-01-01`, desc: `Seit ${currentYear}` },
            { type: "filter", value: `${negPrefix}${fieldKey}:${currentYear}-01-01..${currentYear}-12-31`, label: `${negPrefix}${fieldKey}:${currentYear}-01-01..${currentYear}-12-31`, desc: "Zeitraum (Von..Bis)" }
        ];

        const overlay = document.createElement("div");
        overlay.style.cssText = `
            position: fixed; inset: 0; z-index: 9999;
            background: rgba(0, 0, 0, 0.5);
            font-family: var(--font-interface, -apple-system, BlinkMacSystemFont, sans-serif);
        `;

        const modal = document.createElement("div");
        modal.style.cssText = `
            position: fixed; top: 10vh; left: 50%; transform: translateX(-50%);
            margin: 0;
            width: min(720px, 94vw); max-height: 80vh;
            background: var(--background-primary, #1e1e1e);
            color: var(--text-normal, #dcddde);
            border: 1px solid var(--prompt-border-color, var(--background-modifier-border, #363636));
            border-radius: var(--radius-l, 12px);
            box-shadow: var(--shadow-l, 0 12px 32px rgba(0, 0, 0, 0.45));
            display: flex; flex-direction: column; overflow: hidden;
            box-sizing: border-box;
        `;
        overlay.appendChild(modal);

        let closed = false;
        let acDropdown = null;
        let acMatches = [];
        let acIdx = -1;

        const closeAutocomplete = () => {
            if (acDropdown && acDropdown.parentNode) {
                acDropdown.parentNode.removeChild(acDropdown);
            }
            acDropdown = null;
            acMatches = [];
            acIdx = -1;
        };

        const closeModal = (resultVal = null) => {
            if (closed) return;
            closed = true;
            closeAutocomplete();
            if (debounceTimer) clearTimeout(debounceTimer);
            document.removeEventListener("keydown", onGlobalKeyDown, true);
            document.removeEventListener("keyup", onGlobalKeyUp, true);
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            resolve(resultVal);
        };

        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) closeModal(null);
        });

        // ---- 1. PRIMARY INPUT (TOP): Query Input ----
        const wordZone = document.createElement("div");
        wordZone.className = "prompt-input-container";
        wordZone.style.cssText = `
            display: flex; align-items: center; gap: 8px;
            padding: 4px 12px 4px 11px;
            border-bottom: 1px solid var(--background-modifier-border, #333);
            border-left: 3px solid transparent;
            background: var(--background-primary);
            box-sizing: border-box;
        `;

        const wordInput = document.createElement("input");
        wordInput.className = "prompt-input";
        wordInput.type = "text";
        wordInput.value = wordQuery;
        wordInput.placeholder = "Notiz, Thema, Formel ($...$) oder +Pflichtwort suchen...";
        wordInput.style.cssText = `
            flex: 1; width: 100%; border: none; outline: none; box-shadow: none;
            background: transparent; color: var(--text-normal);
            font-size: var(--font-ui-medium, 15px);
            padding: 9px 2px; box-sizing: border-box;
        `;

        const statusCountSpan = document.createElement("span");
        statusCountSpan.style.cssText = "font-size: 11px; color: var(--text-faint, var(--text-muted)); white-space: nowrap; flex-shrink: 0;";

        wordZone.appendChild(wordInput);
        wordZone.appendChild(statusCountSpan);
        modal.appendChild(wordZone);

        // ---- 1B. LIVE LATEX-SUITE MATHJAX PREVIEW BAR ----
        const mathPreviewBar = document.createElement("div");
        mathPreviewBar.style.cssText = `
            display: none; align-items: center; justify-content: space-between; gap: 10px;
            padding: 6px 14px;
            border-bottom: 1px solid var(--background-modifier-border, #333);
            background: var(--background-secondary, rgba(255, 255, 255, 0.03));
            font-size: 13px; color: var(--text-normal);
            box-sizing: border-box; min-height: 32px;
        `;

        const mathPreviewBadge = document.createElement("span");
        mathPreviewBadge.style.cssText = "font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--interactive-accent, #7c3aed); flex-shrink: 0; user-select: none;";
        mathPreviewBadge.textContent = "LaTeX Suite";

        const mathPreviewContent = document.createElement("div");
        mathPreviewContent.style.cssText = "flex: 1; overflow-x: auto; display: flex; align-items: center; min-height: 20px;";

        const mathPreviewHint = document.createElement("span");
        mathPreviewHint.style.cssText = "font-size: 11px; color: var(--text-faint, var(--text-muted)); white-space: nowrap; flex-shrink: 0;";
        mathPreviewHint.textContent = "/ Bruch · Tab raus aus $...$";

        mathPreviewBar.appendChild(mathPreviewBadge);
        mathPreviewBar.appendChild(mathPreviewContent);
        mathPreviewBar.appendChild(mathPreviewHint);
        modal.appendChild(mathPreviewBar);

        function updateMathPreview(rawVal) {
            const val = String(rawVal || "");
            if (!val.includes("$")) {
                mathPreviewBar.style.display = "none";
                return;
            }
            mathPreviewBar.style.display = "flex";
            mathPreviewContent.innerHTML = "";

            const segments = [];
            let idx = 0;
            const re = /(?<!\\)\$([^$]*)(?:\$|$)/g;
            let m;
            while ((m = re.exec(val)) !== null) {
                if (m.index > idx) {
                    segments.push({ type: "text", content: val.slice(idx, m.index) });
                }
                segments.push({ type: "math", content: m[1].trim() });
                idx = re.lastIndex;
            }
            if (idx < val.length) {
                segments.push({ type: "text", content: val.slice(idx) });
            }

            const hasAnyFormula = segments.some(s => s.type === "math" && s.content.length > 0);
            if (!hasAnyFormula) {
                const ph = document.createElement("span");
                ph.style.cssText = "color: var(--text-faint, var(--text-muted)); font-size: 12px;";
                ph.textContent = "Formel zwischen $...$ tippen (z. B. a/b, Evec, @o, sr) — Tab springt raus";
                mathPreviewContent.appendChild(ph);
                return;
            }

            for (const seg of segments) {
                if (seg.type === "text") {
                    if (!seg.content.trim()) continue;
                    const tSpan = document.createElement("span");
                    tSpan.style.cssText = "margin: 0 4px; color: var(--text-muted); font-size: 12.5px;";
                    tSpan.textContent = seg.content.trim();
                    mathPreviewContent.appendChild(tSpan);
                } else if (seg.content) {
                    mathPreviewContent.appendChild(renderInlineLatexElement(seg.content, false, tp));
                }
            }
            flushObsidianMathStyles(tp);
        }

        // ---- 2. SECONDARY INPUT: Metadata Filter Bar ----
        const metaZone = document.createElement("div");
        metaZone.style.cssText = `
            display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
            padding: 6px 14px 6px 11px;
            border-bottom: 1px solid var(--background-modifier-border, #333);
            border-left: 3px solid transparent;
            background: var(--background-secondary, rgba(255, 255, 255, 0.02));
            box-sizing: border-box;
        `;

        const metaTagLabel = document.createElement("span");
        metaTagLabel.style.cssText = "font-size: 11px; font-weight: 600; color: var(--text-faint, var(--text-muted)); text-transform: uppercase; letter-spacing: 0.04em; user-select: none; flex-shrink: 0;";
        metaTagLabel.textContent = "Filter";

        const chipsContainer = document.createElement("div");
        chipsContainer.style.cssText = "display: flex; flex-wrap: wrap; gap: 4px; align-items: center;";

        const metaInput = document.createElement("input");
        metaInput.type = "text";
        metaInput.placeholder = "#tag, wort:Begriff, created:>=7d, up:, ordner:, -negieren...";
        metaInput.style.cssText = `
            flex: 1; min-width: 180px; border: none; outline: none; box-shadow: none;
            background: transparent; color: var(--text-normal);
            font-size: var(--font-ui-small, 13px); padding: 3px 2px;
        `;

        metaZone.appendChild(metaTagLabel);
        metaZone.appendChild(chipsContainer);
        metaZone.appendChild(metaInput);
        modal.appendChild(metaZone);

        const updateActiveZoneHighlight = (zone) => {
            if (zone === "meta") {
                metaZone.style.borderLeftColor = "var(--interactive-accent, #7c3aed)";
                wordZone.style.borderLeftColor = "transparent";
                metaTagLabel.style.color = "var(--interactive-accent, #7c3aed)";
            } else {
                wordZone.style.borderLeftColor = "var(--interactive-accent, #7c3aed)";
                metaZone.style.borderLeftColor = "transparent";
                metaTagLabel.style.color = "var(--text-faint, var(--text-muted))";
            }
        };
        metaInput.addEventListener("focus", () => {
            updateActiveZoneHighlight("meta");
            renderMetaAutocomplete();
        });
        metaInput.addEventListener("click", () => renderMetaAutocomplete());
        metaInput.addEventListener("blur", () => {
            setTimeout(() => closeAutocomplete(), 150);
        });
        wordInput.addEventListener("focus", () => {
            updateActiveZoneHighlight("word");
            closeAutocomplete();
        });

        // ---- 3. Results List ----
        const resultsList = document.createElement("div");
        resultsList.className = "prompt-results";
        resultsList.style.cssText = "flex: 1; overflow-y: auto; padding: 6px 8px; display: flex; flex-direction: column; gap: 1px;";
        modal.appendChild(resultsList);

        // ---- 4. Footer ----
        const footerBar = document.createElement("div");
        footerBar.className = "prompt-instructions";
        footerBar.style.cssText = `
            display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;
            padding: 8px 14px;
            border-top: 1px solid var(--background-modifier-border, #333);
            font-size: 12px; color: var(--text-muted);
            background: var(--background-primary);
        `;

        const hintsWrap = document.createElement("div");
        hintsWrap.style.cssText = "display: flex; align-items: center; gap: 14px; flex-wrap: wrap;";
        hintsWrap.innerHTML = `
            <span><strong style="color: var(--text-normal);">↑↓</strong> navigieren</span>
            <span><strong style="color: var(--text-normal);">↵</strong> öffnen</span>
            <span><strong style="color: var(--text-normal);">⇧</strong> Wort ↔ Filter</span>
            <span><strong style="color: var(--text-normal);">esc</strong> schließen</span>
        `;

        const btnRefreshDb = document.createElement("button");
        btnRefreshDb.type = "button";
        btnRefreshDb.textContent = "↻ Index aktualisieren";
        btnRefreshDb.title = "Suchindex für neue und geänderte Notizen aktualisieren";
        btnRefreshDb.style.cssText = "background: transparent; border: none; box-shadow: none; color: var(--text-faint, var(--text-muted)); cursor: pointer; font-size: 11px; padding: 2px 4px;";
        btnRefreshDb.addEventListener("click", async () => {
            btnRefreshDb.disabled = true;
            btnRefreshDb.textContent = "Indexiere...";
            try {
                currentEngine = await updateSearchIndex(app, options);
                currentEngine.setBacklinkScores(computeBacklinkGraphScores(app));
                metaIndex = buildLiveVaultMetadataIndex(app, currentEngine, options);
                runSearch();
                if (typeof Notice !== "undefined") {
                    new Notice(`Suchindex aktualisiert (${currentEngine.notes.length} Notizen, ${currentEngine.chunks.length} Abschnitte).`, 3500);
                }
            } catch (err) {
                if (typeof Notice !== "undefined") {
                    new Notice(`Index-Update fehlgeschlagen: ${err.message}`, 6000);
                }
            } finally {
                btnRefreshDb.disabled = false;
                btnRefreshDb.textContent = "↻ Index aktualisieren";
            }
        });

        footerBar.appendChild(hintsWrap);
        footerBar.appendChild(btnRefreshDb);
        modal.appendChild(footerBar);

        function renderChips() {
            chipsContainer.innerHTML = "";
            activeFilters.forEach((f, idx) => {
                const chip = document.createElement("span");
                const isNeg = f.negated;
                chip.style.cssText = `
                    display: inline-flex; align-items: center; gap: 4px;
                    padding: 1px 7px; border-radius: var(--radius-s, 4px);
                    font-size: 12px; font-weight: 500;
                    background: ${isNeg ? "rgba(239, 68, 68, 0.14)" : "var(--background-modifier-hover, rgba(255,255,255,0.08))"};
                    border: 1px solid ${isNeg ? "rgba(239, 68, 68, 0.35)" : "var(--background-modifier-border, #3a3a42)"};
                    color: ${isNeg ? "#f87171" : "var(--text-normal)"};
                `;
                const txt = document.createElement("span");
                txt.textContent = f.rawLabel;
                const rm = document.createElement("button");
                rm.textContent = "×";
                rm.title = "Filter entfernen";
                rm.style.cssText = "background: transparent; border: none; box-shadow: none; color: var(--text-muted); cursor: pointer; padding: 0 1px; font-size: 13px; line-height: 1;";
                rm.addEventListener("click", (e) => {
                    e.stopPropagation();
                    activeFilters.splice(idx, 1);
                    renderChips();
                    runSearch();
                    metaInput.focus();
                });
                chip.appendChild(txt);
                chip.appendChild(rm);
                chipsContainer.appendChild(chip);
            });
        }

        function commitMetaFilter(rawStr) {
            const parsed = parseMetadataFilterToken(rawStr);
            if (!parsed) return false;
            const dup = activeFilters.some(f => f.rawLabel.toLowerCase() === parsed.rawLabel.toLowerCase());
            if (!dup) {
                activeFilters.push(parsed);
            }
            metaInput.value = "";
            renderChips();
            closeAutocomplete();
            runSearch();
            return true;
        }

        function computeMetaSuggestions(rawVal) {
            const raw = String(rawVal || "");
            const trimmed = raw.trim();
            let negPrefix = "";
            let body = trimmed;
            if (body.startsWith("-") || body.startsWith("!")) {
                negPrefix = "-";
                body = body.slice(1);
            }

            if (body.startsWith("#")) {
                const qTag = body.slice(1).toLowerCase();
                const tagMap = metaIndex.valuesByField.get("tag") || new Map();
                const entries = Array.from(tagMap.entries())
                    .filter(([t]) => !qTag || t.toLowerCase().includes(qTag))
                    .sort((a, b) => {
                        const aStart = qTag && a[0].toLowerCase().startsWith(qTag) ? 0 : 1;
                        const bStart = qTag && b[0].toLowerCase().startsWith(qTag) ? 0 : 1;
                        if (aStart !== bStart) return aStart - bStart;
                        return b[1] - a[1];
                    })
                    .slice(0, 35);
                return entries.map(([t, cnt]) => ({
                    type: "filter",
                    value: `${negPrefix}#${t}`,
                    label: `${negPrefix}#${t}`,
                    desc: `${cnt} Notizen`
                }));
            }

            const kvMatch = body.match(/^([a-zA-ZäöüÄÖÜß0-9_ -]+?)\s*(>=|<=|>|<|=|:)(.*)$/);
            if (kvMatch) {
                let fKey = kvMatch[1].trim().toLowerCase();
                const op = kvMatch[2];
                const qVal = kvMatch[3].trim().toLowerCase();
                if (fKey === "tags") fKey = "tag";
                if (fKey === "word" || fKey === "text" || fKey === "contains" || fKey === "enthaelt" || fKey === "enthält" || fKey === "must") fKey = "wort";
                if (fKey === "folder" || fKey === "path" || fKey === "pfad") fKey = "ordner";
                if (fKey === "date" || fKey === "datum" || fKey === "created date") fKey = "created";
                if (fKey === "mtime") fKey = "modified";

                if (fKey === "wort") {
                    const cleanVal = kvMatch[3].trim();
                    if (!cleanVal) return [];
                    return [{
                        type: "filter",
                        value: `${negPrefix}wort:${cleanVal}`,
                        label: `${negPrefix}wort:${cleanVal}`,
                        desc: negPrefix ? "Darf dieses Wort NICHT enthalten" : "Muss dieses Wort enthalten"
                    }];
                }

                if (fKey === "created" || fKey === "modified") {
                    const presets = getDatePresets(fKey, negPrefix);
                    const filtered = presets.filter(p => !qVal || p.label.toLowerCase().includes(qVal));
                    if (qVal) {
                        filtered.unshift({
                            type: "filter",
                            value: `${negPrefix}${fKey}${op}${kvMatch[3].trim()}`,
                            label: `${negPrefix}${fKey}${op}${kvMatch[3].trim()}`,
                            desc: "Benutzerdefiniertes Datum anwenden"
                        });
                    }
                    return filtered;
                }

                const valMap = metaIndex.valuesByField.get(fKey) || new Map();
                const entries = Array.from(valMap.entries())
                    .filter(([v]) => !qVal || v.toLowerCase().includes(qVal))
                    .sort((a, b) => {
                        const aStart = qVal && a[0].toLowerCase().startsWith(qVal) ? 0 : 1;
                        const bStart = qVal && b[0].toLowerCase().startsWith(qVal) ? 0 : 1;
                        if (aStart !== bStart) return aStart - bStart;
                        return b[1] - a[1];
                    })
                    .slice(0, 35);

                const suggestions = entries.map(([v, cnt]) => ({
                    type: "filter",
                    value: fKey === "tag" ? `${negPrefix}#${v}` : `${negPrefix}${fKey}:${v}`,
                    label: fKey === "tag" ? `${negPrefix}#${v}` : `${negPrefix}${fKey}:${v}`,
                    desc: `${cnt} Notizen`
                }));

                if (fKey === "ordner" && (!qVal || "root".includes(qVal))) {
                    suggestions.unshift({
                        type: "filter",
                        value: `${negPrefix}ordner:root`,
                        label: `${negPrefix}ordner:root`,
                        desc: "Hauptverzeichnis (Vault-Root)"
                    });
                }
                return suggestions;
            }

            const qField = body.toLowerCase();
            const fields = getSortedFieldSuggestions()
                .filter(f => !qField || f.key.includes(qField) || f.desc.toLowerCase().includes(qField))
                .slice(0, 14)
                .map(f => ({
                    ...f,
                    value: `${negPrefix}${f.key}:`,
                    label: `${negPrefix}${f.key}:`
                }));

            if (qField.length >= 2) {
                const tagMap = metaIndex.valuesByField.get("tag") || new Map();
                const tagHits = Array.from(tagMap.entries())
                    .filter(([t]) => t.toLowerCase().includes(qField))
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 8)
                    .map(([t, cnt]) => ({
                        type: "filter",
                        value: `${negPrefix}#${t}`,
                        label: `${negPrefix}#${t}`,
                        desc: `Tag · ${cnt} Notizen`
                    }));
                return [...fields, ...tagHits];
            }

            return fields;
        }

        function highlightAcRow() {
            if (!acDropdown) return;
            const rows = acDropdown.querySelectorAll("[data-ac-row]");
            rows.forEach((r, idx) => {
                if (idx === acIdx) {
                    r.style.background = "var(--background-modifier-hover, rgba(255, 255, 255, 0.08))";
                    if (typeof r.scrollIntoView === "function") r.scrollIntoView({ block: "nearest" });
                } else {
                    r.style.background = "transparent";
                }
            });
        }

        function applyAcItem(item) {
            if (!item) return;
            if (item.type === "field") {
                metaInput.value = item.value;
                metaInput.focus();
                renderMetaAutocomplete();
            } else {
                commitMetaFilter(item.value);
                metaInput.focus();
            }
        }

        function renderMetaAutocomplete() {
            acMatches = computeMetaSuggestions(metaInput.value);
            if (acMatches.length === 0) {
                closeAutocomplete();
                return;
            }

            if (!acDropdown) {
                acDropdown = document.createElement("div");
                acDropdown.className = "suggestion-container";
                acDropdown.style.cssText = `
                    position: fixed; z-index: 10030;
                    max-height: 220px; overflow-y: auto;
                    background: var(--background-primary, #1e1e1e);
                    border: 1px solid var(--background-modifier-border, #363636);
                    border-radius: var(--radius-m, 8px);
                    box-shadow: var(--shadow-s, 0 6px 20px rgba(0, 0, 0, 0.4));
                    padding: 4px; box-sizing: border-box;
                    font-size: 13px;
                `;
                document.body.appendChild(acDropdown);
            }

            const rect = metaInput.getBoundingClientRect();
            const width = Math.max(rect.width, 320);
            acDropdown.style.width = `${Math.min(width, window.innerWidth - 24)}px`;
            acDropdown.style.left = `${Math.min(rect.left, window.innerWidth - width - 12)}px`;
            acDropdown.style.top = `${rect.bottom + 4}px`;

            acDropdown.innerHTML = "";
            acIdx = 0;

            acMatches.forEach((item, idx) => {
                const row = document.createElement("div");
                row.setAttribute("data-ac-row", "1");
                row.style.cssText = "display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 9px; border-radius: 5px; cursor: pointer;";

                const lbl = document.createElement("span");
                lbl.style.cssText = "font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;";
                lbl.textContent = item.label;

                const desc = document.createElement("span");
                desc.style.cssText = "font-size: 0.82em; color: var(--text-muted); white-space: nowrap; flex-shrink: 0;";
                desc.textContent = item.desc || "";

                row.appendChild(lbl);
                row.appendChild(desc);

                row.addEventListener("mouseenter", () => {
                    acIdx = idx;
                    highlightAcRow();
                });
                row.addEventListener("mousedown", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    applyAcItem(item);
                });

                acDropdown.appendChild(row);
            });

            highlightAcRow();
        }

        metaInput.addEventListener("input", () => renderMetaAutocomplete());
        metaInput.addEventListener("keydown", (e) => {
            if (e.key === "Backspace" && !metaInput.value && activeFilters.length > 0) {
                activeFilters.pop();
                renderChips();
                runSearch();
                return;
            }
            if (acDropdown && acMatches.length > 0) {
                if (e.key === "ArrowDown") {
                    e.preventDefault();
                    acIdx = (acIdx + 1) % acMatches.length;
                    highlightAcRow();
                    return;
                }
                if (e.key === "ArrowUp") {
                    e.preventDefault();
                    acIdx = (acIdx - 1 + acMatches.length) % acMatches.length;
                    highlightAcRow();
                    return;
                }
                if (e.key === "Tab" || e.key === "Enter") {
                    if (acIdx >= 0 && acIdx < acMatches.length) {
                        e.preventDefault();
                        e.stopPropagation();
                        applyAcItem(acMatches[acIdx]);
                        return;
                    }
                }
                if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    closeAutocomplete();
                    return;
                }
            }
            if (e.key === "Enter") {
                e.preventDefault();
                if (metaInput.value.trim()) {
                    commitMetaFilter(metaInput.value);
                } else if (currentResults[selectedResultIdx]) {
                    openSelectedResult(selectedResultIdx);
                }
            }
        });

        let lastWordKeyWasDelete = false;
        const scheduleWordSearch = () => {
            wordQuery = wordInput.value;
            updateMathPreview(wordQuery);
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => runSearch(), 55);
        };

        wordInput.addEventListener("input", () => {
            if (!lastWordKeyWasDelete && wordInput.value.includes("$")) {
                const pos = typeof wordInput.selectionStart === "number" ? wordInput.selectionStart : wordInput.value.length;
                const exp = applyLatexSuiteLiveExpansion(wordInput.value, pos);
                if (exp.expanded) {
                    wordInput.value = exp.value;
                    if (typeof wordInput.setSelectionRange === "function") {
                        wordInput.setSelectionRange(exp.cursor, exp.cursor);
                    }
                }
            }
            lastWordKeyWasDelete = false;
            scheduleWordSearch();
        });

        wordInput.addEventListener("keydown", (e) => {
            lastWordKeyWasDelete = (e.key === "Backspace" || e.key === "Delete");
            const val = wordInput.value;
            const start = typeof wordInput.selectionStart === "number" ? wordInput.selectionStart : val.length;
            const end = typeof wordInput.selectionEnd === "number" ? wordInput.selectionEnd : start;

            if (e.key === "$" && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                if (start === end && val[start] === "$" && findActiveMathSpan(val, start)) {
                    if (typeof wordInput.setSelectionRange === "function") {
                        wordInput.setSelectionRange(start + 1, start + 1);
                    }
                    return;
                }
                const selected = val.slice(start, end);
                wordInput.value = val.slice(0, start) + `$${selected}$` + val.slice(end);
                const newPos = start + 1 + selected.length;
                if (typeof wordInput.setSelectionRange === "function") {
                    wordInput.setSelectionRange(newPos, newPos);
                }
                scheduleWordSearch();
                return;
            }

            if (e.key === "Backspace" && start === end && start > 0 && val[start - 1] === "$" && val[start] === "$") {
                e.preventDefault();
                wordInput.value = val.slice(0, start - 1) + val.slice(start + 1);
                if (typeof wordInput.setSelectionRange === "function") {
                    wordInput.setSelectionRange(start - 1, start - 1);
                }
                scheduleWordSearch();
                return;
            }

            if (e.key === "Tab" && val.includes("$")) {
                const nextPos = handleLatexSuiteTabOut(val, start);
                if (nextPos !== null) {
                    e.preventDefault();
                    if (typeof wordInput.setSelectionRange === "function") {
                        wordInput.setSelectionRange(nextPos, nextPos);
                    }
                    return;
                }
            }

            if (e.key === "ArrowDown") {
                e.preventDefault();
                if (currentResults.length > 0) {
                    selectedResultIdx = (selectedResultIdx + 1) % currentResults.length;
                    updateActiveResultHighlight(true);
                }
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (currentResults.length > 0) {
                    selectedResultIdx = (selectedResultIdx - 1 + currentResults.length) % currentResults.length;
                    updateActiveResultHighlight(true);
                }
            } else if (e.key === "Enter") {
                e.preventDefault();
                if (currentResults[selectedResultIdx]) {
                    openSelectedResult(selectedResultIdx);
                }
            }
        });

        let shiftOnlyCandidate = false;
        const onGlobalKeyDown = (e) => {
            if (closed) return;
            if (e.key === "Shift" && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (!e.repeat) shiftOnlyCandidate = true;
            } else {
                shiftOnlyCandidate = false;
            }

            if (e.key === "Escape") {
                if (acDropdown) {
                    e.preventDefault();
                    closeAutocomplete();
                } else {
                    e.preventDefault();
                    closeModal(null);
                }
            }
        };
        const onGlobalKeyUp = (e) => {
            if (closed) return;
            if (e.key === "Shift" && shiftOnlyCandidate) {
                shiftOnlyCandidate = false;
                if (document.activeElement === metaInput) {
                    closeAutocomplete();
                    wordInput.focus();
                } else {
                    metaInput.focus();
                }
            }
        };
        document.addEventListener("keydown", onGlobalKeyDown, true);
        document.addEventListener("keyup", onGlobalKeyUp, true);

        async function openSelectedResult(idx) {
            const item = currentResults[idx];
            if (!item) return;
            const relPath = item.note.p;
            const basename = item.note.b;
            const line = (item.chunk && typeof item.chunk.l === "number") ? item.chunk.l : null;
            closeModal({
                query: wordQuery,
                filters: activeFilters,
                selectedNote: item.note,
                selectedChunk: item.chunk || null,
                action: "open"
            });
            await openNoteAtLine(app, relPath, basename, line);
        }

        function runSearch() {
            if (!currentEngine) {
                statusCountSpan.textContent = "Index lädt...";
                return;
            }
            const q = String(wordQuery || "").trim();
            const topK = options.topK || 25;

            let allowedPaths = null;
            let matchingMeta = [];

            if (activeFilters.length > 0) {
                const evalRes = evaluateMetadataFilters(metaIndex, activeFilters);
                allowedPaths = evalRes.allowedPaths;
                matchingMeta = evalRes.matchingMeta;
            }

            if (q) {
                const hits = currentEngine.search(q, topK, allowedPaths);
                currentResults = hits.map(h => ({
                    ...h,
                    meta: metaIndex.byPath.get(h.note.p) || null,
                    isMetadataOnly: false
                }));
                statusCountSpan.textContent = activeFilters.length > 0
                    ? `${currentResults.length} / ${allowedPaths.size}`
                    : `${currentResults.length} Treffer`;
            } else if (activeFilters.length > 0) {
                matchingMeta.sort((a, b) => (b.createdMs || b.modifiedMs || 0) - (a.createdMs || a.modifiedMs || 0));
                currentResults = matchingMeta.slice(0, 60).map(m => ({
                    note: m.engineNote || {
                        p: m.path,
                        b: m.basename,
                        t: m.title,
                        a: m.props.aliases || [],
                        u: m.props.up || [],
                        f: "",
                        s: ""
                    },
                    score: 1,
                    chunk: null,
                    matchedFormula: m.engineNote?.f || "",
                    meta: m,
                    isMetadataOnly: true
                }));
                statusCountSpan.textContent = `${matchingMeta.length} gefiltert`;
            } else {
                currentResults = [];
                statusCountSpan.textContent = `${metaIndex.byPath.size} Notizen`;
            }

            selectedResultIdx = 0;
            renderResults();
        }

        let resultRowEls = [];

        function updateActiveResultHighlight(scroll = false) {
            resultRowEls.forEach((r, idx) => {
                const isActive = idx === selectedResultIdx;
                r.className = isActive ? "suggestion-item mod-complex is-selected" : "suggestion-item mod-complex";
                r.style.background = isActive
                    ? "var(--background-modifier-hover, rgba(255, 255, 255, 0.08))"
                    : "transparent";
                if (isActive && scroll && typeof r.scrollIntoView === "function") {
                    r.scrollIntoView({ block: "nearest" });
                }
            });
        }

        function renderResults() {
            resultsList.innerHTML = "";
            resultRowEls = [];
            if (currentResults.length === 0) {
                const empty = document.createElement("div");
                empty.className = "suggestion-empty";
                empty.style.cssText = "padding: 20px 14px; text-align: center; color: var(--text-muted); font-size: 13px;";
                empty.textContent = (wordQuery.trim() || activeFilters.length > 0)
                    ? "Keine passenden Notizen gefunden."
                    : "Tippe ein Thema, eine Formel ($...$) oder Pflichtwörter (+Wort / \"Phrase\") — oder drücke kurz Shift für Filter (#tag, wort:, created:>=7d).";
                resultsList.appendChild(empty);
                return;
            }

            currentResults.forEach((item, idx) => {
                const isActive = idx === selectedResultIdx;
                const row = document.createElement("div");
                row.className = isActive ? "suggestion-item mod-complex is-selected" : "suggestion-item mod-complex";
                row.style.cssText = `
                    display: flex; justify-content: space-between; align-items: center; gap: 12px;
                    padding: 7px 10px; border-radius: var(--radius-s, 6px); cursor: pointer;
                    background: ${isActive ? "var(--background-modifier-hover, rgba(255, 255, 255, 0.08))" : "transparent"};
                `;

                const contentCol = document.createElement("div");
                contentCol.className = "suggestion-content";
                contentCol.style.cssText = "flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px;";

                const titleEl = document.createElement("div");
                titleEl.className = "suggestion-title";
                titleEl.style.cssText = "font-size: 14px; font-weight: 500; color: var(--text-normal); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;";
                titleEl.textContent = item.note.t || item.note.b;
                contentCol.appendChild(titleEl);

                const metaPrefixParts = [];
                if (item.meta?.folder) {
                    metaPrefixParts.push(item.meta.folder);
                }
                if (item.chunk && (item.chunk.h || item.chunk.l > 0)) {
                    metaPrefixParts.push(`§ ${item.chunk.h || "Abschnitt"} (Z. ${(item.chunk.l || 0) + 1})`);
                }
                const tags = item.meta?.tags?.slice(0, 3) || [];
                if (tags.length > 0) {
                    metaPrefixParts.push(tags.map(t => `#${t}`).join(" "));
                }

                const hasFormulaPreview = Boolean(item.matchedFormula);
                const hasChunkPreview = !hasFormulaPreview && Boolean(item.chunk?.x);

                if (metaPrefixParts.length > 0 || hasFormulaPreview || hasChunkPreview) {
                    const subEl = document.createElement("div");
                    subEl.className = "suggestion-note";
                    subEl.style.cssText = "font-size: 12px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 6px; flex-wrap: nowrap;";

                    if (metaPrefixParts.length > 0) {
                        const metaSpan = document.createElement("span");
                        metaSpan.style.cssText = "overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex-shrink: 1;";
                        metaSpan.textContent = metaPrefixParts.join("  ·  ") + ((hasFormulaPreview || hasChunkPreview) ? "  ·  " : "");
                        subEl.appendChild(metaSpan);
                    }

                    if (hasFormulaPreview) {
                        const formulaEl = renderInlineLatexElement(item.matchedFormula, false, tp);
                        formulaEl.style.flexShrink = "0";
                        subEl.appendChild(formulaEl);
                    } else if (hasChunkPreview) {
                        const snipSpan = document.createElement("span");
                        snipSpan.style.cssText = "overflow: hidden; text-overflow: ellipsis; white-space: nowrap;";
                        appendTextWithRenderedMath(snipSpan, item.chunk.x.replace(/\s+/g, " ").slice(0, 95), tp);
                        subEl.appendChild(snipSpan);
                    }

                    contentCol.appendChild(subEl);
                }

                const auxCol = document.createElement("div");
                auxCol.className = "suggestion-aux";
                auxCol.style.cssText = "display: flex; align-items: center; gap: 8px; flex-shrink: 0; font-size: 11px; color: var(--text-faint, var(--text-muted)); white-space: nowrap;";

                if (item.meta?.createdMs) {
                    const dSpan = document.createElement("span");
                    dSpan.textContent = formatShortGermanDate(item.meta.createdMs);
                    auxCol.appendChild(dSpan);
                }
                if (!item.isMetadataOnly) {
                    const pct = Math.min(99, Math.max(1, Math.round(item.score * 100)));
                    const flair = document.createElement("span");
                    flair.className = "suggestion-flair";
                    flair.style.cssText = `
                        padding: 1px 6px; border-radius: 4px; font-weight: 600; font-size: 11px;
                        background: var(--background-secondary);
                        color: ${pct >= 75 ? "var(--color-green, #10b981)" : "var(--text-muted)"};
                    `;
                    flair.textContent = `${pct}%`;
                    auxCol.appendChild(flair);
                }

                row.appendChild(contentCol);
                row.appendChild(auxCol);

                row.addEventListener("mouseenter", () => {
                    if (selectedResultIdx !== idx) {
                        selectedResultIdx = idx;
                        updateActiveResultHighlight(false);
                    }
                });
                row.addEventListener("click", () => openSelectedResult(idx));

                resultRowEls.push(row);
                resultsList.appendChild(row);
                if (isActive && typeof row.scrollIntoView === "function") {
                    row.scrollIntoView({ block: "nearest" });
                }
            });

            flushObsidianMathStyles(tp);
        }

        document.body.appendChild(overlay);
        renderChips();
        updateMathPreview(wordQuery);

        wordInput.focus();
        if (wordQuery) {
            wordInput.select();
        }

        if (currentEngine) {
            runSearch();
        } else {
            statusCountSpan.textContent = "Index lädt...";
            getOrLoadSearchEngine(app, options)
                .then((loadedEngine) => {
                    if (closed) return;
                    currentEngine = loadedEngine;
                    metaIndex = cachedEngineState.metaIndex || buildLiveVaultMetadataIndex(app, currentEngine, options);
                    runSearch();
                })
                .catch((err) => {
                    if (closed) return;
                    statusCountSpan.textContent = "Index-Fehler";
                    if (typeof Notice !== "undefined") {
                        new Notice(`Fehler beim Laden des Suchindex: ${err.message}`, 6000);
                    }
                });
        }
    });
}

function searchVault(tp, options = {}) {
    const promise = (async () => {
        const app = tp?.app || (typeof window !== "undefined" ? window.app : null);
        if (!app || !app.vault) {
            throw new Error("Obsidian App/Vault nicht verfügbar.");
        }

        const notify = (msg, duration = 5000) => {
            if (options.silent) return;
            if (typeof Notice !== "undefined") {
                new Notice(msg, duration);
            } else {
                console.log(`[Notice] ${msg}`);
            }
        };

        const activeEditor = app.workspace?.activeEditor?.editor || null;
        let initialQuery = options.query || "";
        if (!initialQuery && activeEditor && typeof activeEditor.getSelection === "function") {
            const sel = activeEditor.getSelection() || "";
            if (sel.trim()) {
                initialQuery = sel.trim();
            }
            const toPos = typeof activeEditor.getCursor === "function"
                ? activeEditor.getCursor("to")
                : null;
            if (toPos && typeof toPos.line === "number" && typeof activeEditor.setCursor === "function") {
                activeEditor.setCursor(toPos);
            }
        }

        if (options.skipPrompt || typeof document === "undefined") {
            let engine;
            try {
                engine = await getOrLoadSearchEngine(app, options);
            } catch (err) {
                notify(`Fehler beim Laden des Suchindex: ${err.message}`, 7000);
                throw err;
            }
            const metaIndex = cachedEngineState.metaIndex || buildLiveVaultMetadataIndex(app, engine, options);
            const parsedFilters = Array.isArray(options.filters)
                ? options.filters.map(f => (typeof f === "string" ? parseMetadataFilterToken(f) : f)).filter(Boolean)
                : [];

            const allowedPaths = parsedFilters.length > 0
                ? evaluateMetadataFilters(metaIndex, parsedFilters).allowedPaths
                : null;
            const topK = options.topK || 15;
            const results = engine.search(initialQuery, topK, allowedPaths);
            const topResult = results[0] || null;
            return {
                query: initialQuery,
                results,
                selectedNote: topResult ? topResult.note : null,
                selectedChunk: topResult ? (topResult.chunk || null) : null,
                wikilink: topResult ? buildNoteWikilink(topResult.note) : "",
                toString: () => "",
                valueOf: () => "",
                [Symbol.toPrimitive]: () => ""
            };
        }

        // Interactive mode: open modal immediately (<1ms) using cached bundle if ready,
        // or warming up asynchronously without blocking the UI!
        const syncBundle = getCachedSearchBundleSync(app, options);
        const modalRes = await openHybridVectorSearchModal(
            app,
            syncBundle ? syncBundle.engine : null,
            {
                ...options,
                initialMetaIndex: syncBundle ? syncBundle.metaIndex : null,
                query: initialQuery
            },
            tp
        );

        return {
            ...(modalRes || {}),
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

module.exports = searchVault;
module.exports.MathVaultSearchEngine = MathVaultSearchEngine;
module.exports.getOrLoadSearchEngine = getOrLoadSearchEngine;
module.exports.warmUpSearchCache = warmUpSearchCache;
module.exports.updateSearchIndex = updateSearchIndex;
module.exports.parseMarkdownIntoChunksAndFormulas = parseMarkdownIntoChunksAndFormulas;
module.exports.extractStructuralMathTokens = extractStructuralMathTokens;
module.exports.tokenizeTextAndMath = tokenizeTextAndMath;
module.exports.canonicalizeFormula = canonicalizeFormula;
module.exports.convertLatexFracsToSlash = convertLatexFracsToSlash;
module.exports.findActiveMathSpan = findActiveMathSpan;
module.exports.sanitizeLiveLatexForPreview = sanitizeLiveLatexForPreview;
module.exports.renderInlineLatexElement = renderInlineLatexElement;
module.exports.appendTextWithRenderedMath = appendTextWithRenderedMath;
module.exports.applyLatexSuiteLiveExpansion = applyLatexSuiteLiveExpansion;
module.exports.handleLatexSuiteTabOut = handleLatexSuiteTabOut;
module.exports.computeFormulaSimilarity = computeFormulaSimilarity;
module.exports.computeLexicalScore = computeLexicalScore;
module.exports.foldGermanText = foldGermanText;
module.exports.germanStem = germanStem;
module.exports.boundedLevenshtein = boundedLevenshtein;
module.exports.computeProximityBonus = computeProximityBonus;
module.exports.computeBacklinkGraphScores = computeBacklinkGraphScores;
module.exports.buildNoteWikilink = buildNoteWikilink;
module.exports.parseFlexibleDateMs = parseFlexibleDateMs;
module.exports.parseMetadataFilterToken = parseMetadataFilterToken;
module.exports.buildLiveVaultMetadataIndex = buildLiveVaultMetadataIndex;
module.exports.evaluateMetadataFilters = evaluateMetadataFilters;
module.exports.extractQueryConstraints = extractQueryConstraints;
module.exports.matchesRequiredTerm = matchesRequiredTerm;
module.exports.getNoteFullSearchTexts = getNoteFullSearchTexts;
module.exports.openHybridVectorSearchModal = openHybridVectorSearchModal;
