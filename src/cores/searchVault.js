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
    "mathrm", "text", "textbf", "textit", "mathbf", "mathit", "mathsf", "mathcal",
    "mathscr", "mathfrak", "mathbb", "boldsymbol", "bm", "vv",
    "vec", "overrightarrow", "overleftarrow", "underline", "overline", "hat", "bar", "tilde",
    "operatorname",
    "quad", "qquad", "displaystyle", "textstyle", "scriptstyle",
    "begin", "end", "align", "aligned", "array", "matrix",
    "underbrace", "overbrace", "color", "textcolor", "boxed",
    "hspace", "vspace", "phantom", "vphantom", "hphantom", "limits", "nolimits"
]);

const GERMAN_STOPWORDS = new Set([
    // German stopwords
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einer", "einem", "einen", "eines",
    "und", "oder", "aber", "wenn", "dann", "weil", "dass", "als", "wie", "für", "fuer", "mit",
    "von", "aus", "bei", "nach", "über", "ueber", "unter", "vor", "zwischen", "durch", "gegen",
    "ohne", "um", "an", "auf", "in", "im", "am", "zum", "zur", "vom", "beim", "ist", "sind",
    "war", "waren", "wird", "werden", "wurde", "wurden", "hat", "haben", "hatte", "kann", "können",
    "koennen", "muss", "müssen", "muessen", "soll", "sollen", "auch", "nicht", "nur", "noch",
    "schon", "so", "sich", "es", "man", "wir", "ihr", "sie", "er", "diese", "dieser", "dieses",
    "diesem", "diesen", "jede", "jeder", "jedes", "alle", "folgt", "gelten", "gilt", "sowie",
    "bzw", "dabei", "somit", "also", "hier", "dort", "immer", "sei", "seien", "welche", "welcher",
    "welches", "wann", "warum", "wieso", "woher", "gibt", "zeigen", "zeigt", "erklärt", "erklaert",
    // English stopwords
    "the", "and", "for", "with", "from", "that", "this", "these", "those", "are", "was", "were",
    "been", "being", "have", "has", "had", "can", "could", "will", "would", "shall", "should",
    "may", "might", "must", "not", "but", "into", "onto", "over", "under", "between", "through",
    "about", "above", "below", "what", "which", "when", "where", "why", "how", "each", "every",
    "some", "any", "all", "both", "such", "than", "then", "also", "only", "very", "just", "more",
    "most", "other", "its", "their", "there", "here", "they", "them", "you", "your", "our", "out",
    "off", "per", "via", "does", "did", "doing", "done", "get", "gets", "got"
]);

// Bilingual English -> German academic & STEM vocabulary (phrases + single terms) for cross-lingual search
const ENGLISH_PHRASE_TO_GERMAN = [
    ["density of states", ["zustandsdichte"]],
    ["fermi distribution", ["fermiverteilung", "fermi"]],
    ["fermi energy", ["fermienergie", "fermi"]],
    ["fermi level", ["ferminiveau", "fermienergie"]],
    ["band gap", ["bandluecke", "bandstruktur"]],
    ["band structure", ["bandstruktur"]],
    ["conduction band", ["leitungsband"]],
    ["valence band", ["valenzband"]],
    ["free electron gas", ["elektronengas", "potentialkasten"]],
    ["free electron", ["elektronengas", "elektron"]],
    ["potential well", ["potentialtopf", "potentialkasten"]],
    ["potential step", ["potentialstufe"]],
    ["wave function", ["wellenfunktion"]],
    ["wave packet", ["wellenpaket", "wellenpakete"]],
    ["wave number", ["wellenzahl"]],
    ["group velocity", ["gruppengeschwindigkeit"]],
    ["phase velocity", ["phasengeschwindigkeit"]],
    ["dispersion relation", ["dispersionsrelation", "dispersion"]],
    ["crystal structure", ["kristallstruktur"]],
    ["unit cell", ["elementarzelle", "elementarzellenarten"]],
    ["lattice vibration", ["gitterschwingung", "phonon", "phononen"]],
    ["specific heat", ["spezifische", "waerme"]],
    ["heat capacity", ["waermekapazitaet"]],
    ["thermal conductivity", ["waermeleitfaehigkeit"]],
    ["electrical conductivity", ["elektrische", "leitfaehigkeit"]],
    ["effective mass", ["effektive", "masse"]],
    ["angular momentum", ["drehimpuls", "bahndrehimpuls"]],
    ["quantum number", ["quantenzahl", "quantenzahlen"]],
    ["spin quantum number", ["spinquantenzahl", "spin"]],
    ["pauli exclusion", ["pauli", "ausschliessungsprinzip"]],
    ["energy level", ["energieniveau", "energieeigenwerte"]],
    ["metallic bond", ["metallische", "bindung"]],
    ["covalent bond", ["kovalente", "bindung"]],
    ["ionic bond", ["ionenbindung"]],
    ["dipole bond", ["dipolbindung"]],
    ["pn junction", ["pn", "uebergang"]],
    ["space charge", ["raumladung", "raumladungszone"]],
    ["sampling theorem", ["abtasttheorem", "abtastung", "nyquist"]],
    ["fourier transform", ["fouriertransformation", "fourier"]],
    ["fourier series", ["fourierreihe", "fourieranalysis"]],
    ["laplace transform", ["laplacetransformation", "laplace"]],
    ["z transform", ["ztransformation", "transformation"]],
    ["transfer function", ["uebertragungsfunktion"]],
    ["impulse response", ["impulsantwort"]],
    ["step response", ["sprungantwort"]],
    ["frequency response", ["frequenzgang"]],
    ["low pass", ["tiefpass"]],
    ["high pass", ["hochpass"]],
    ["band pass", ["bandpass"]],
    ["band stop", ["bandsperre"]],
    ["state space", ["zustandsraum"]],
    ["differential equation", ["differentialgleichung"]],
    ["ordinary differential equation", ["gewoehnliche", "differentialgleichung"]],
    ["partial differential equation", ["partielle", "differentialgleichung"]],
    ["partial derivative", ["partielle", "ableitung"]],
    ["total derivative", ["totale", "differenzierbarkeit", "ableitung"]],
    ["directional derivative", ["richtungsableitung"]],
    ["chain rule", ["kettenregel"]],
    ["product rule", ["produktregel"]],
    ["quotient rule", ["quotientenregel"]],
    ["mean value theorem", ["mittelwertsatz"]],
    ["fundamental theorem", ["hauptsatz"]],
    ["integration by parts", ["partielle", "integration"]],
    ["improper integral", ["uneigentliches", "integral"]],
    ["line integral", ["kurvenintegral"]],
    ["surface integral", ["flaechenintegral"]],
    ["volume integral", ["volumenintegral", "bereichsintegral"]],
    ["divergence theorem", ["gauss", "integralsatz"]],
    ["stokes theorem", ["stokes", "integralsatz"]],
    ["power series", ["potenzreihe"]],
    ["taylor series", ["taylorreihe", "taylorentwicklung"]],
    ["geometric series", ["geometrische", "reihe"]],
    ["inverse function", ["umkehrfunktion"]],
    ["implicit function", ["implizite", "funktion"]],
    ["polar form", ["polardarstellung"]],
    ["complex number", ["komplexe", "zahl", "zahlen"]],
    ["binomial coefficient", ["binomialkoeffizient"]],
    ["mathematical induction", ["vollstaendige", "induktion"]],
    ["vector space", ["vektorraum"]],
    ["inner product", ["skalarprodukt"]],
    ["dot product", ["skalarprodukt"]],
    ["cross product", ["kreuzprodukt"]],
    ["characteristic polynomial", ["charakteristisches", "polynom"]],
    ["linear map", ["lineare", "abbildung"]],
    ["linear transformation", ["lineare", "abbildung"]],
    ["singular value", ["singulaerwert", "singulaerwertzerlegung"]],
    ["least squares", ["kleinste", "quadrate"]],
    ["random variable", ["zufallsvariable"]],
    ["expected value", ["erwartungswert"]],
    ["standard deviation", ["standardabweichung"]],
    ["probability density", ["wahrscheinlichkeitsdichte", "dichtefunktion"]],
    ["cumulative distribution", ["verteilungsfunktion"]],
    ["normal distribution", ["normalverteilung"]],
    ["gaussian distribution", ["normalverteilung", "gauss"]],
    ["binomial distribution", ["binomialverteilung"]],
    ["poisson distribution", ["poissonverteilung"]],
    ["exponential distribution", ["exponentialverteilung"]],
    ["uniform distribution", ["gleichverteilung"]],
    ["conditional probability", ["bedingte", "wahrscheinlichkeit"]],
    ["law of large numbers", ["gesetz", "grossen", "zahlen"]],
    ["central limit theorem", ["zentraler", "grenzwertsatz"]],
    ["electric field", ["elektrisches", "feld", "feldstaerke"]],
    ["magnetic field", ["magnetfeld", "magnetisches", "feld"]],
    ["magnetic flux", ["magnetischer", "fluss"]],
    ["electric flux", ["elektrischer", "fluss"]],
    ["charge density", ["ladungsdichte"]],
    ["current density", ["stromdichte"]],
    ["vector potential", ["vektorpotential"]],
    ["scalar potential", ["skalarpotential"]],
    ["boundary condition", ["randbedingung", "randbedingungen"]],
    ["active power", ["wirkleistung"]],
    ["reactive power", ["blindleistung"]],
    ["apparent power", ["scheinleistung"]],
    ["truth table", ["wahrheitstabelle"]],
    ["harmonic oscillator", ["harmonischer", "oszillator"]],
    ["delta function", ["deltafunktion", "dirac"]],
    ["heaviside step", ["heaviside", "sprungfunktion"]],
    ["generalized function", ["verallgemeinerte", "funktion", "distribution"]]
];

const ENGLISH_TO_GERMAN_VOCAB = {
    // Analysis & Calculus
    "derivative": ["ableitung", "differenzierbarkeit"],
    "differentiation": ["ableitung", "differentiation"],
    "differentiable": ["differenzierbar", "differenzierbarkeit"],
    "integral": ["integral", "integration"],
    "integration": ["integration", "integral"],
    "antiderivative": ["stammfunktion"],
    "limit": ["grenzwert", "limes"],
    "sequence": ["folge", "folgen"],
    "series": ["reihe", "reihen"],
    "convergence": ["konvergenz"],
    "convergent": ["konvergent", "konvergenz"],
    "divergence": ["divergenz"],
    "divergent": ["divergent", "divergenz"],
    "continuity": ["stetigkeit"],
    "continuous": ["stetig", "stetigkeit"],
    "discontinuity": ["unstetigkeit", "sprungstelle"],
    "monotonic": ["monoton", "monotonie"],
    "monotonicity": ["monotonie"],
    "convex": ["konvex"],
    "concave": ["konkav"],
    "extremum": ["extremstelle", "extremum"],
    "extrema": ["extremstellen", "extremwertaufgaben"],
    "inflection": ["wendepunkt"],
    "curvature": ["kruemmung"],
    "curve": ["kurve", "kurven"],
    "tangent": ["tangente"],
    "gradient": ["gradient"],
    "curl": ["rotation"],
    "laplacian": ["laplace"],
    "jacobian": ["jacobi", "jacobimatrix"],
    "hessian": ["hesse", "hessematrix"],
    "constraint": ["nebenbedingung", "nebenbedingungen"],
    "constraints": ["nebenbedingungen"],
    "approximation": ["naeherung", "approximation"],
    "error": ["fehler"],
    "polynomial": ["polynom"],
    "root": ["nullstelle", "wurzel"],
    "zero": ["nullstelle"],
    "inverse": ["umkehrfunktion", "inverse"],
    "exponential": ["exponential", "exponentialfunktion"],
    "logarithm": ["logarithmus"],
    "trigonometric": ["trigonometrisch"],
    "factorial": ["fakultaet"],
    "binomial": ["binomial", "binomialkoeffizient"],
    "set": ["menge"],
    "subset": ["teilmenge"],
    "intersection": ["durchschnitt", "schnittmenge"],
    "union": ["vereinigung"],
    "complement": ["komplement"],
    "open": ["offen"],
    "closed": ["abgeschlossen"],
    "compact": ["kompakt"],
    "bounded": ["beschraenkt"],
    "mapping": ["abbildung"],
    "function": ["funktion", "funktionen"],
    "functional": ["funktional"],
    "injective": ["injektiv"],
    "surjective": ["surjektiv"],
    "bijective": ["bijektiv"],
    "theorem": ["satz"],
    "proof": ["beweis"],
    "induction": ["induktion"],
    "real": ["reell", "reelle"],
    "complex": ["komplex", "komplexe"],
    "rational": ["rational", "rationale"],
    "integer": ["ganze", "zahlen"],
    "natural": ["natuerlich", "natuerliche"],
    "spherical": ["kugel", "kugelkoordinaten"],
    "cylindrical": ["zylinder", "zylinderkoordinaten"],
    "cartesian": ["kartesisch"],
    "coordinates": ["koordinaten"],
    "plane": ["ebene"],
    "surface": ["flaeche", "oberflaeche"],
    "volume": ["volumen"],

    // Linear Algebra
    "eigenvalue": ["eigenwert", "eigenwerte"],
    "eigenvector": ["eigenvektor", "eigenvektoren"],
    "eigenfunction": ["eigenfunktion", "eigenfunktionen"],
    "eigenspace": ["eigenraum"],
    "eigenstate": ["eigenzustand"],
    "matrix": ["matrix", "matrizen"],
    "matrices": ["matrizen", "matrix"],
    "vector": ["vektor", "vektoren"],
    "scalar": ["skalar"],
    "subspace": ["unterraum", "unterraeume"],
    "kernel": ["kern"],
    "nullspace": ["kern"],
    "image": ["bild"],
    "range": ["bild"],
    "rank": ["rang"],
    "trace": ["spur"],
    "determinant": ["determinante"],
    "orthogonal": ["orthogonal", "orthogonalitaet"],
    "orthogonality": ["orthogonalitaet"],
    "orthonormal": ["orthonormal"],
    "diagonalizable": ["diagonalisierbar", "diagonalisierbarkeit"],
    "diagonalization": ["diagonalisierbarkeit"],
    "basis": ["basis", "basen"],
    "dimension": ["dimension"],
    "norm": ["norm", "betrag"],
    "magnitude": ["betrag"],
    "symmetry": ["symmetrie"],
    "symmetric": ["symmetrisch"],
    "definite": ["definit", "definitheit"],

    // Signals, Systems & Stochastics
    "convolution": ["faltung"],
    "correlation": ["korrelation"],
    "autocorrelation": ["autokorrelation"],
    "sampling": ["abtastung", "abtast", "abtasttheorem"],
    "aliasing": ["aliasing", "abtastung"],
    "spectrum": ["spektrum", "spektralfunktion"],
    "frequency": ["frequenz", "kreisfrequenz"],
    "bandwidth": ["bandbreite"],
    "phase": ["phase", "phasengang"],
    "amplitude": ["amplitude"],
    "filter": ["filter"],
    "lowpass": ["tiefpass"],
    "highpass": ["hochpass"],
    "bandpass": ["bandpass"],
    "linearity": ["linearitaet", "linear"],
    "causality": ["kausalitaet", "kausal"],
    "causal": ["kausal", "kausalitaet"],
    "stability": ["stabilitaet", "stabil"],
    "stable": ["stabil", "stabilitaet"],
    "unstable": ["instabil", "instabilitaet"],
    "shift": ["verschiebung"],
    "scaling": ["skalierung"],
    "modulation": ["modulation"],
    "noise": ["rauschen"],
    "signal": ["signal", "signale"],
    "system": ["system", "systeme"],
    "feedback": ["rueckkopplung"],
    "gain": ["verstaerkung"],
    "attenuation": ["daempfung"],
    "damping": ["daempfung"],
    "resonance": ["resonanz"],
    "probability": ["wahrscheinlichkeit"],
    "distribution": ["verteilung", "verteilungsfunktion"],
    "density": ["dichte", "dichtefunktion"],
    "expectation": ["erwartungswert"],
    "mean": ["mittelwert", "erwartungswert"],
    "variance": ["varianz"],
    "covariance": ["kovarianz"],
    "stochastic": ["stochastisch"],
    "random": ["zufall", "zufallsvariable", "stochastisch"],
    "independent": ["unabhaengig", "unabhaengigkeit"],
    "independence": ["unabhaengigkeit"],
    "conditional": ["bedingt", "bedingte"],
    "event": ["ereignis"],
    "sample": ["stichprobe", "abtastwert"],
    "combinatorics": ["kombinatorik"],

    // Electromagnetism & Circuits
    "electric": ["elektrisch", "elektrisches", "elektro"],
    "magnetic": ["magnetisch", "magnetisches", "magnet"],
    "electromagnetic": ["elektromagnetisch"],
    "field": ["feld", "felder"],
    "flux": ["fluss"],
    "charge": ["ladung", "ladungen"],
    "current": ["strom", "stroeme"],
    "voltage": ["spannung"],
    "potential": ["potential"],
    "resistance": ["widerstand"],
    "resistor": ["widerstand"],
    "conductance": ["leitwert"],
    "conductivity": ["leitfaehigkeit"],
    "capacitance": ["kapazitaet"],
    "capacitor": ["kondensator"],
    "inductance": ["induktivitaet"],
    "inductor": ["spule"],
    "coil": ["spule"],
    "impedance": ["impedanz"],
    "admittance": ["admittanz"],
    "power": ["leistung"],
    "energy": ["energie"],
    "work": ["arbeit"],
    "force": ["kraft"],
    "polarization": ["polarisation"],
    "permeability": ["permeabilitaet"],
    "permittivity": ["permittivitaet"],
    "susceptibility": ["suszeptibilitaet"],
    "displacement": ["verschiebung", "verschiebungsstrom"],
    "induction": ["induktion"],
    "dipole": ["dipol"],
    "monopole": ["monopol"],
    "multipole": ["multipol"],
    "source": ["quelle"],
    "sink": ["senke"],
    "vortex": ["wirbel"],
    "eddy": ["wirbel", "wirbelstrom"],
    "boundary": ["rand", "grenzflaeche"],
    "interface": ["grenzflaeche"],
    "circuit": ["schaltung", "netzwerk"],
    "network": ["netzwerk"],
    "loop": ["masche", "schleife"],
    "node": ["knoten"],
    "amplifier": ["verstaerker"],
    "diode": ["diode", "pn"],
    "transistor": ["transistor"],

    // Solid-State, Semiconductor & Quantum Physics
    "solid": ["festkoerper"],
    "semiconductor": ["halbleiter"],
    "conductor": ["leiter"],
    "insulator": ["isolator"],
    "metal": ["metall", "metallisch"],
    "metallic": ["metallisch", "metall"],
    "doping": ["dotierung"],
    "donor": ["donator"],
    "acceptor": ["akzeptor"],
    "carrier": ["ladungstraeger"],
    "electron": ["elektron", "elektronen"],
    "hole": ["loch", "loecher"],
    "phonon": ["phonon", "phononen"],
    "photon": ["photon", "lichtquanten"],
    "crystal": ["kristall", "kristallstruktur"],
    "lattice": ["gitter"],
    "band": ["band", "bandstruktur"],
    "bandgap": ["bandluecke"],
    "quantum": ["quanten", "quantenphysik"],
    "wave": ["welle", "wellen"],
    "wavelength": ["wellenlaenge"],
    "oscillation": ["schwingung"],
    "particle": ["teilchen"],
    "momentum": ["impuls"],
    "mass": ["masse"],
    "velocity": ["geschwindigkeit"],
    "speed": ["geschwindigkeit"],
    "acceleration": ["beschleunigung"],
    "pressure": ["druck"],
    "temperature": ["temperatur"],
    "heat": ["waerme"],
    "thermal": ["thermisch", "waerme"],
    "entropy": ["entropie"],
    "equilibrium": ["gleichgewicht"],
    "state": ["zustand", "zustaende"],
    "states": ["zustaende", "zustand"],
    "occupation": ["besetzung", "besetzungswahrscheinlichkeit"],
    "scattering": ["streuung"],
    "reflection": ["reflexion", "reflektion"],
    "refraction": ["brechung"],
    "diffraction": ["beugung"],
    "interference": ["interferenz"],
    "transmission": ["transmission", "transmissionswahrscheinlichkeit"],
    "superposition": ["superposition"],
    "measurement": ["messung"],
    "commutator": ["kommutator", "kommutatoren"],
    "hamiltonian": ["hamiltonoperator"],
    "operator": ["operator", "operatoren"],
    "orbital": ["orbital", "orbitale"],
    "shell": ["schale", "schalenmodell"],
    "bond": ["bindung", "bindungen"],
    "bonding": ["bindung", "bindungen"],
    "covalent": ["kovalent", "kovalente"],
    "ionic": ["ionenbindung", "ionisch"],
    "elasticity": ["elastizitaet", "elastizitaetstheorie"],
    "strain": ["dehnung", "verformung"],
    "stress": ["spannung"],
    "deformation": ["verformung"],
    "acoustic": ["akustisch"],
    "optical": ["optisch"],
    "transverse": ["transversal"],
    "longitudinal": ["longitudinal"],

    // Digital Logic & Computer Science
    "recursion": ["rekursion"],
    "recursive": ["rekursiv", "rekursion"],
    "sorting": ["sortieren"],
    "search": ["suche", "suchen"],
    "tree": ["baum"],
    "graph": ["graph", "graphen"],
    "complexity": ["komplexitaet", "laufzeit"],
    "runtime": ["laufzeit"],
    "algorithm": ["algorithmus", "algorithmen"],
    "gate": ["gatter"],
    "logic": ["logik"],
    "memory": ["speicher"],
    "counter": ["zaehler"],
    "register": ["register"]
};

function englishStem(word) {
    if (!word || word.length < 4) return word;
    let w = word.toLowerCase();
    if (w.endsWith("ies") && w.length >= 5) return w.slice(0, -3) + "y";
    if (w.endsWith("ves") && w.length >= 5) return w.slice(0, -3) + "f";
    if (w.endsWith("ing") && w.length >= 6) return w.slice(0, -3);
    if (w.endsWith("ed") && w.length >= 5) return w.slice(0, -2);
    if (w.endsWith("es") && w.length >= 5) return w.slice(0, -2);
    if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is") && w.length >= 4) {
        return w.slice(0, -1);
    }
    return w;
}

const ENGLISH_TO_GERMAN_LOOKUP = (() => {
    const map = new Map();
    const addEntry = (key, arr) => {
        if (!key) return;
        const existing = map.get(key) || [];
        for (const item of arr) {
            if (!existing.includes(item)) existing.push(item);
        }
        map.set(key, existing);
    };
    for (const [k, arr] of Object.entries(ENGLISH_TO_GERMAN_VOCAB)) {
        addEntry(k, arr);
        const kFold = foldGermanText(k, true);
        if (kFold !== k) addEntry(kFold, arr);
        const kStem = englishStem(k);
        if (kStem !== k) {
            addEntry(kStem, arr);
            const ksFold = foldGermanText(kStem, true);
            if (ksFold !== kStem) addEntry(ksFold, arr);
        }
    }
    return map;
})();

function getEnglishTranslations(rawWord) {
    if (!rawWord) return [];
    const w = rawWord.toLowerCase().trim();
    if (!w) return [];
    const out = [];
    const addList = (arr) => {
        if (!arr) return;
        for (const item of arr) {
            const folded = foldGermanText(item, true);
            if (folded && !out.includes(folded)) out.push(folded);
        }
    };
    addList(ENGLISH_TO_GERMAN_LOOKUP.get(w));
    const st = englishStem(w);
    if (st !== w) {
        addList(ENGLISH_TO_GERMAN_LOOKUP.get(st));
    }
    if (w.endsWith("s") && w.length >= 4) {
        addList(ENGLISH_TO_GERMAN_LOOKUP.get(w.slice(0, -1)));
    }
    return out;
}

function extractEnglishPhraseTranslations(textQuery) {
    if (!textQuery || typeof textQuery !== "string") return [];
    const normalized = textQuery.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
    if (!normalized) return [];
    const padded = ` ${normalized} `;
    const out = [];
    for (const [phrase, targets] of ENGLISH_PHRASE_TO_GERMAN) {
        if (padded.includes(` ${phrase} `)) {
            for (const t of targets) {
                const folded = foldGermanText(t, true);
                if (folded && !out.includes(folded)) out.push(folded);
            }
        }
    }
    return out;
}

function expandEnglishQueryForEmbedding(textQuery) {
    if (!textQuery || typeof textQuery !== "string") return textQuery;
    const additions = [];
    const seen = new Set();
    const add = (t) => {
        if (t && !seen.has(t)) {
            seen.add(t);
            additions.push(t);
        }
    };
    for (const pt of extractEnglishPhraseTranslations(textQuery)) add(pt);
    const words = textQuery.toLowerCase().match(/[a-z]{3,}/g) || [];
    for (const w of words) {
        if (GERMAN_STOPWORDS.has(w)) continue;
        for (const tr of getEnglishTranslations(w)) add(tr);
    }
    if (additions.length === 0) return textQuery;
    return `${textQuery} ${additions.join(" ")}`;
}

// Core folded German academic & STEM morphemes for reliable compound word splitting (Komposita-Zerlegung)
const ACADEMIC_GERMAN_MORPHEMES = new Set([
    "feld", "magnet", "elektr", "elektro", "ladung", "dichte", "fluss", "strom", "spannung",
    "widerstand", "leit", "leiter", "leitwert", "schleife", "spule", "kondensator", "kapazitaet",
    "indukt", "induktion", "induktivitaet", "welle", "wellen", "schwingung", "frequenz", "spektrum",
    "fourier", "laplace", "transformation", "integral", "ableitung", "differential", "gleichung",
    "vektor", "skalar", "tensor", "potential", "rotation", "divergenz", "gradient", "kraft",
    "energie", "leistung", "arbeit", "impuls", "dreh", "moment", "masse", "teilchen", "elektron",
    "elektronen", "loch", "loecher", "phonon", "phononen", "photon", "halbleiter", "dotier",
    "dotierung", "band", "baender", "gitter", "kristall", "optisch", "akustisch", "zweig", "kette",
    "grenz", "grenze", "flaeche", "flaechen", "raum", "linie", "linien", "punkt", "volumen",
    "rand", "bedingung", "bedingungen", "uebergang", "satz", "gesetz", "regel", "formel",
    "funktion", "funktionen", "reihe", "reihen", "folge", "folgen", "grenzwert", "konvergenz",
    "matrix", "matrizen", "eigen", "wert", "werte", "wahrscheinlichkeit", "verteilung",
    "erwartung", "varianz", "kovarianz", "stochastisch", "signal", "signale", "filter", "system",
    "systeme", "zeit", "bereich", "phase", "phasen", "amplitude", "winkel", "koordinate",
    "koordinaten", "zylinder", "kugel", "ebene", "achse", "symmetrie", "staerke", "polarisation",
    "verschiebung", "permeabilitaet", "permittivitaet", "suszeptibilitaet", "leitfaehigkeit",
    "geschwindigkeit", "beschleunigung", "druck", "temperatur", "waerme", "entropie", "zustand",
    "zustaende", "quanten", "spin", "fermi", "bose", "boltzmann", "gauss", "stokes", "maxwell",
    "coulomb", "ampere", "faraday", "lorentz", "biot", "savart", "helmholtz", "poisson", "dirac",
    "heaviside", "faltung", "korrelation", "abtast", "abtastung", "nyquist", "bandbreite",
    "daempfung", "resonanz", "impedanz", "admittanz", "blind", "wirk", "schein", "netzwerk",
    "quelle", "senke", "wirbel", "dipol", "multipol", "monopol", "kern", "atom", "bindung"
]);

function stripTimestampPrefix(title) {
    if (!title || typeof title !== "string") return "";
    return title.replace(/^\d{8,14}\s*-\s*/, "").trim();
}

/**
 * Normalizes vector-calculus operators (\nabla \times <-> rot/curl, \nabla \cdot <-> div,
 * \operatorname{grad} <-> \nabla, \nabla^2 <-> \Delta) and time/partial derivative notations
 * (\dot{x} <-> dx/dt, \ddot{x} <-> d^2x/dt^2, \partial_t x <-> \partial x/\partial t)
 * BEFORE style-wrapper stripping so differential operators are never conflated or lost.
 */
function normalizeMathOperatorsAndDerivatives(rawStr) {
    if (!rawStr) return "";
    let s = rawStr;

    // 1. Expand \ddot{...} -> d^2(...)/dt^2 and \dot{...} -> d(...)/dt
    const expandTimeDots = (input, cmd, order) => {
        let out = input;
        const re = new RegExp(`\\\\${cmd}\\b`);
        let guard = 0;
        while (guard++ < 20) {
            const m = re.exec(out);
            if (!m) break;
            let idx = m.index + m[0].length;
            while (idx < out.length && /\s/.test(out[idx])) idx++;
            let inner = "";
            let endIdx = idx;
            if (out[idx] === "{") {
                const grp = readBalancedBraceGroup(out, idx);
                if (!grp) break;
                inner = grp.content.trim();
                endIdx = grp.endIdx;
            } else if (idx < out.length) {
                const tokM = out.slice(idx).match(/^(\\[a-zA-Z]+|[a-zA-Z0-9])/);
                if (!tokM) break;
                inner = tokM[1];
                endIdx = idx + tokM[1].length;
            } else {
                break;
            }
            const repl = order === 2 ? `(d^2${inner}/dt^2)` : `(d${inner}/dt)`;
            out = out.slice(0, m.index) + repl + out.slice(endIdx);
        }
        return out;
    };
    s = expandTimeDots(s, "ddot", 2);
    s = expandTimeDots(s, "dot", 1);

    // 2. Convert TeX {a \over b} to \frac{a}{b}
    s = s.replace(/\{([^{}]+?)\\over\b([^{}]+?)\}/g, "\\frac{$1}{$2}");

    // 3. Unify differential d: \mathrm{d}x, \text{d}x, \operatorname{d}x -> dx
    s = s.replace(/\\(?:mathrm|text|operatorname)\s*\{\s*d\s*\}\s*(?=[a-zA-Z\\])/g, "d");

    // 4. Normalize vector calculus operators BEFORE generic wrapper stripping & \cdot/\times removal
    // Laplace: \nabla^2 or \nabla^{2} or \Delta (when followed by operand/space/paren)
    s = s.replace(/(?:\\nabla|∇)\s*\^\s*(?:\{\s*2\s*\}|2)/g, " \\opLaplace ");
    s = s.replace(/\\Delta\b(?=\s*(?:[\(\[\{\\a-zA-Z]))/g, " \\opLaplace ");

    // Curl / Rotation: \nabla \times, \nabla \wedge, \operatorname{rot}, \mathrm{rot}, \text{rot}, \rot, rot(...)
    s = s.replace(/(?:\\nabla|∇)\s*(?:\\times|\\wedge|×)/g, " \\opRot ");
    s = s.replace(/\\(?:operatorname|mathrm|text|textbf|mathbf)\s*\{\s*(?:rot|curl)\s*\}/gi, " \\opRot ");
    s = s.replace(/\\(?:rot|curl)\b/gi, " \\opRot ");
    s = s.replace(/\b(?:rot|curl)\b(?=\s*(?:\(|\\(?:vec|mathbf|boldsymbol|bm|underline|hat|left)|[A-Za-z]))/g, " \\opRot ");

    // Divergence: \nabla \cdot, \operatorname{div}, \mathrm{div}, \text{div}, div(...)
    s = s.replace(/(?:\\nabla|∇)\s*(?:\\cdot|·)/g, " \\opDiv ");
    s = s.replace(/\\(?:operatorname|mathrm|text|textbf|mathbf)\s*\{\s*div\s*\}/gi, " \\opDiv ");
    s = s.replace(/\bdiv\b(?=\s*(?:\(|\\(?:vec|mathbf|boldsymbol|bm|underline|hat|left)|[A-Za-z]))/g, " \\opDiv ");

    // Gradient: \operatorname{grad}, \mathrm{grad}, \text{grad}, grad(...) -> \nabla
    s = s.replace(/\\(?:operatorname|mathrm|text|textbf|mathbf)\s*\{\s*grad\s*\}/gi, " \\nabla ");
    s = s.replace(/\\grad\b/gi, " \\nabla ");
    s = s.replace(/\bgrad\b(?=\s*(?:\(|\\|[A-Za-z]))/g, " \\nabla ");

    // 5. Operator-form derivatives:
    // \frac{\partial}{\partial x} f -> \frac{\partial f}{\partial x}
    s = s.replace(
        /\\(?:d|t|c)?frac\s*\{\s*\\partial\s*\}\s*\{\s*\\partial\s*([a-zA-Z0-9\\]+)\s*\}\s*(\\[a-zA-Z]+\s*\{[^{}]+\}|\\[a-zA-Z]+|[a-zA-Z0-9]+)/g,
        "\\frac{\\partial $2}{\\partial $1}"
    );
    // \frac{d}{dt} f -> \frac{df}{dt}
    s = s.replace(
        /\\(?:d|t|c)?frac\s*\{\s*d\s*\}\s*\{\s*d\s*([a-zA-Z0-9\\]+)\s*\}\s*(\\[a-zA-Z]+\s*\{[^{}]+\}|\\[a-zA-Z]+|[a-zA-Z0-9]+)/g,
        "\\frac{d $2}{d $1}"
    );
    // Shorthand partial derivative \partial_t B or \partial_{t} \vec{B} -> \frac{\partial B}{\partial t}
    s = s.replace(
        /\\partial_\{?\s*([a-zA-Z0-9])\s*\}?\s*(\\(?:vec|mathbf|boldsymbol|bm|underline|hat)\s*\{[^{}]+\}|\\[a-zA-Z]+|[a-zA-Z])/g,
        "\\frac{\\partial $2}{\\partial $1}"
    );

    return s;
}

function extractStructuralMathTokens(text) {
    const tokens = [];
    if (!text || typeof text !== "string") return tokens;

    let norm = normalizeMathOperatorsAndDerivatives(text);
    norm = norm.replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr)\b/g, "");
    norm = norm.replace(/e\^\{(\s*-?\s*)j/g, "e^{$1i");
    norm = norm.replace(/\bd\\tau\b/g, "dt");
    norm = norm.replace(/2\s*\\pi\s*f\b/g, "\\omega");

    if (/\\opRot\b/.test(norm)) tokens.push("STRUCT:VEC_ROT");
    if (/\\opDiv\b/.test(norm)) tokens.push("STRUCT:VEC_DIV");
    if (/\\opLaplace\b/.test(norm)) tokens.push("STRUCT:VEC_LAPLACE");
    if (/\\oii?nt\b|[∮∯∰]/.test(norm)) tokens.push("STRUCT:CLOSED_INT");
    if (/\\int_\{?\s*-\\infty\s*\}?\^\{?\s*\\infty\s*\}?|\\int_\{?\s*\\mathbb\{R\}\s*\}?/.test(norm)) {
        tokens.push("STRUCT:INT_INF");
    }
    if (/\\ii+nt\b|\\oii+nt\b|\\int[\s\S]{1,80}\\int/.test(norm)) {
        tokens.push("STRUCT:DBL_INT");
    }
    if (/\\o?i*nt\b|[∫∬∭∮]/.test(norm)) {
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

    const symRegex = /\b([a-zA-Z])_\{?([a-zA-Z0-9,]{1,10})\}?/g;
    while ((m = symRegex.exec(norm)) !== null) {
        const baseSym = m[1].toLowerCase();
        const subSym = m[2].toLowerCase().replace(/[^a-z0-9]/g, "");
        if (subSym) {
            tokens.push(`SYM:${baseSym}_${subSym.slice(0, 3)}`);
            tokens.push(`SYM_BASE:${baseSym}_sub`);
        }
    }

    const opRegex = /(\\opRot|\\opDiv|\\opLaplace|\\oint|\\iint|\\int|\\sum|\\prod|\\frac|\\partial|\\delta|\\sqrt|\\lim|\\infty|\\omega|\\pi|\\cap|\\cup|\\leq|\\geq|=|\+|-)/g;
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

const ACADEMIC_MORPHEMES_LOOSE = (() => {
    const set = new Set();
    for (const m of ACADEMIC_GERMAN_MORPHEMES) {
        const folded = foldGermanText(m, true);
        if (folded.length >= 4) {
            set.add(folded);
            const st = germanStem(folded);
            if (st.length >= 4) set.add(st);
        }
    }
    return set;
})();

const COMPOUND_FUGEN = ["", "s", "es", "n", "en", "er", "e"];
const GLOBAL_COMPOUND_CACHE = new Map();
const LEXICON_COMPOUND_CACHES = new WeakMap();

function isKnownCompoundMorpheme(partFold, extraLexicon = null) {
    if (!partFold || partFold.length < 4) return false;
    if (ACADEMIC_MORPHEMES_LOOSE.has(partFold)) return true;
    if (extraLexicon && extraLexicon.has(partFold)) return true;
    const stem = germanStem(partFold);
    if (stem.length >= 4) {
        if (ACADEMIC_MORPHEMES_LOOSE.has(stem)) return true;
        if (extraLexicon && extraLexicon.has(stem)) return true;
    }
    if (ACADEMIC_MORPHEMES_LOOSE.has(partFold + "e")) return true;
    if (extraLexicon && extraLexicon.has(partFold + "e")) return true;
    return false;
}

/**
 * Splits German compound words (Komposita, e.g. "Leiterschleife" -> ["leiter", "schleife"],
 * "Flächenladungsdichte" -> ["flache", "ladungsdichte", "ladung", "dichte"],
 * "Magnetfeldstärke" -> ["magnet", "feldstarke", "magnetfeld", "feld", "starke"])
 * using Fugenlaut-aware recursive splitting against built-in STEM morphemes + live vault lexicon.
 */
function decomposeGermanCompound(rawWord, extraLexicon = null) {
    const w = foldGermanText(rawWord, true).replace(/[^a-z0-9-]/g, "");
    if (w.length < 8) {
        if (w.includes("-")) {
            return w.split("-").filter(p => p.length >= 3);
        }
        return [];
    }

    if (w.includes("-")) {
        const hyParts = w.split("-").filter(p => p.length >= 3);
        const out = [...hyParts];
        for (const hp of hyParts) {
            if (hp.length >= 8) {
                for (const sub of decomposeGermanCompound(hp, extraLexicon)) {
                    if (!out.includes(sub)) out.push(sub);
                }
            }
        }
        return out;
    }

    let activeCache = GLOBAL_COMPOUND_CACHE;
    if (extraLexicon && typeof extraLexicon === "object") {
        activeCache = LEXICON_COMPOUND_CACHES.get(extraLexicon);
        if (!activeCache) {
            activeCache = new Map();
            LEXICON_COMPOUND_CACHES.set(extraLexicon, activeCache);
        }
    }
    if (activeCache.has(w)) {
        return activeCache.get(w);
    }

    const deadSub = new Set();
    const splitRecursive = (str, depth) => {
        if (depth <= 0 || str.length < 8) return null;
        const deadKey = `${str}:${depth}`;
        if (deadSub.has(deadKey)) return null;
        for (let cut = 4; cut <= str.length - 4; cut++) {
            const left = str.slice(0, cut);
            if (!isKnownCompoundMorpheme(left, extraLexicon)) continue;

            for (const fuge of COMPOUND_FUGEN) {
                const rStart = cut + fuge.length;
                if (rStart > str.length - 4) continue;
                if (fuge && str.slice(cut, rStart) !== fuge) continue;
                // If `left + fuge` is itself a known word (e.g. "leit" + "er" = "leiter", "flach" + "e" = "flache"),
                // let the outer `cut` advance to `cut + fuge.length` so the full word "leiter" / "flache" is preserved!
                if (fuge && (ACADEMIC_MORPHEMES_LOOSE.has(left + fuge) || (extraLexicon && extraLexicon.has(left + fuge)))) {
                    continue;
                }
                const right = str.slice(rStart);

                if (isKnownCompoundMorpheme(right, extraLexicon)) {
                    // Check if `right` itself is a 2-part compound so 3-part compounds yield all sub-parts
                    const deeper = (depth > 1 && right.length >= 8) ? splitRecursive(right, depth - 1) : null;
                    if (deeper) {
                        return {
                            atoms: [left, ...deeper.atoms],
                            subCompounds: [right, `${left}${fuge}${deeper.atoms[0]}`, ...deeper.subCompounds]
                        };
                    }
                    return { atoms: [left, right], subCompounds: [] };
                }

                if (right.length >= 8 && depth > 1) {
                    const deeper = splitRecursive(right, depth - 1);
                    if (deeper) {
                        return {
                            atoms: [left, ...deeper.atoms],
                            subCompounds: [right, `${left}${fuge}${deeper.atoms[0]}`, ...deeper.subCompounds]
                        };
                    }
                }
            }
        }
        deadSub.add(deadKey);
        return null;
    };

    // depth=2 splits up to 3-part compounds (A + (B + C)) cleanly without exponential 4-way backtracking
    const res = splitRecursive(w, 2);
    let parts = [];
    if (res) {
        const seen = new Set([w]);
        for (const item of [...res.atoms, ...res.subCompounds]) {
            if (item && item.length >= 4 && !seen.has(item)) {
                seen.add(item);
                parts.push(item);
            }
            const st = germanStem(item);
            if (st && st.length >= 4 && !seen.has(st)) {
                seen.add(st);
                parts.push(st);
            }
        }
    }

    if (activeCache.size > 20000) activeCache.clear();
    activeCache.set(w, parts);
    return parts;
}

function tokenizeTextAndMath(text, isTitleOrAlias = false) {
    const counts = new Map();
    if (!text || typeof text !== "string") return counts;

    const addCount = (tok, val) => {
        counts.set(tok, (counts.get(tok) || 0) + val);
    };

    const weightMult = isTitleOrAlias ? 2.5 : 1.0;

    if (/[\\$^_={}()|<>∇∫∮∑]/.test(text)) {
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

        if (w.length >= 8) {
            const compParts = decomposeGermanCompound(w);
            for (const cp of compParts) {
                addCount(`W:${cp}`, 0.58 * weightMult);
            }
        }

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
    const fracRe = /\\(?:d|t|c)?frac\b/;
    while (guard++ < 30) {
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
        const denWrapped = (/[+-/*\s]/.test(den) && !/^(?:\\[a-zA-Z]+|[a-zA-Z0-9])(?:_[a-zA-Z0-9]+|\^[a-zA-Z0-9]+)*$/.test(den))
            ? `(${den})`
            : den;
        s = s.slice(0, m.index) + `${numWrapped}/${denWrapped}` + s.slice(denGrp.endIdx);
    }
    return s;
}

function stripLatexStyleWrappers(str) {
    if (!str) return "";
    let s = str;
    let guard = 0;
    const wrapRe = /\\(?:vec|overrightarrow|overleftarrow|vv|mathbf|boldsymbol|bm|mathrm|text|textbf|textit|mathit|mathsf|mathcal|mathscr|mathfrak|mathbb|hat|bar|overline|underline|tilde|check|operatorname)\b/;
    while (guard++ < 50) {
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

function canonicalizeFormula(raw, opts = {}) {
    if (!raw || typeof raw !== "string") return "";
    let s = raw.trim();
    s = s.replace(/^\$\$?|\$\$?$/g, "").trim();
    s = s.replace(/^\{\}|\{\}$/g, "").trim();
    s = s.replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|big|Big|displaystyle|textstyle|scriptstyle|quad|qquad|limits|nolimits)\b/g, "");
    s = s.replace(/\\[,;!]/g, "");

    // 1. Normalize differential & vector calculus operators first (\nabla\times <-> rot, \dot{x} <-> dx/dt, ...)
    s = normalizeMathOperatorsAndDerivatives(s);

    // 2. Unwrap vector/bold/font style wrappers (\vec{B} = \mathbf{B} = \underline{B} = B)
    s = stripLatexStyleWrappers(s);

    // 3. Convert fractions (\frac, \dfrac, \tfrac, \cfrac) to canonical slash notation
    s = convertLatexFracsToSlash(s);

    // 4. Normalize Greek variants, Unicode symbols & relational operators
    s = s
        .replace(/\\varepsilon\b/g, "\\epsilon")
        .replace(/\\varphi\b/g, "\\phi")
        .replace(/\\vartheta\b/g, "\\theta")
        .replace(/\\varrho\b/g, "\\rho")
        .replace(/\\varsigma\b/g, "\\sigma")
        .replace(/\\varkappa\b/g, "\\kappa")
        .replace(/[εϵ]/g, "\\epsilon")
        .replace(/[ωΩ]/g, "\\omega")
        .replace(/π/g, "\\pi")
        .replace(/μ/g, "\\mu")
        .replace(/[φϕ]/g, "\\phi")
        .replace(/[θϑ]/g, "\\theta")
        .replace(/[ρϱ]/g, "\\rho")
        .replace(/[σς]/g, "\\sigma")
        .replace(/∇/g, "\\nabla")
        .replace(/[∮∯∰]/g, "\\oint")
        .replace(/∭/g, "\\iiint")
        .replace(/∬/g, "\\iint")
        .replace(/∫/g, "\\int")
        .replace(/∑/g, "\\sum")
        .replace(/∏/g, "\\prod")
        .replace(/∞/g, "\\infty")
        .replace(/partial/g, (m, off, full) => (off > 0 && full[off - 1] === "\\" ? "partial" : m))
        .replace(/∂/g, "\\partial")
        .replace(/\\(?:leq|le)\b|≤/g, "<=")
        .replace(/\\(?:geq|ge)\b|≥/g, ">=")
        .replace(/\\(?:neq|ne)\b|≠/g, "!=")
        .replace(/\\approx\b|≈/g, "~=")
        .replace(/\\(?:implies|Rightarrow)\b|⇒/g, "=>")
        .replace(/\\(?:iff|Leftrightarrow)\b|⇔/g, "<=>");

    if (opts.unifyIntegrals) {
        s = s.replace(/\\(?:oii+nt|oint|ii+nt)\b/g, "\\int");
    }

    // 5. Normalize braces around 1-char subscripts/superscripts (_{0} -> _0, ^{2} -> ^2) while keeping braces on 2+ char labels (_{max}) so `_0i` never merges!
    s = s.replace(/\^\{\s*([A-Za-z0-9])\s*\}/g, "^$1");
    s = s.replace(/_\{\s*([A-Za-z0-9])\s*\}/g, "_$1");
    s = s.replace(/\^\{\s*([A-Za-z0-9+-]{2,12})\s*\}/g, "^{$1}");
    s = s.replace(/_\{\s*([A-Za-z0-9,+-]{2,12})\s*\}/g, "_{$1}");

    // 6. Canonicalize subscript/superscript ordering: x^2_i -> x_i^2, x^{2}_{max} -> x_{max}^2
    s = s.replace(
        /(\\[a-zA-Z]+|[A-Za-z0-9)\]])\^(\{[^{}]+\}|[A-Za-z0-9])_(?:\{([^{}]+)\}|([A-Za-z0-9]))/g,
        (_full, base, sup, subBraced, subPlain) => {
            const cleanSub = (subBraced !== undefined ? subBraced : subPlain).trim();
            const subToken = cleanSub.length === 1 ? `_${cleanSub}` : `_{${cleanSub}}`;
            return `${base}${subToken}^${sup}`;
        }
    );

    // 7. Normalize negative powers x^{-1} -> 1/x (standalone) or *x^{-n} -> /x^n
    s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, "sqrt($1)");
    s = s.replace(/e\^\{?(\s*-?\s*)j\b/g, "e^{$1i");
    s = s.replace(/\bd\\tau\b/g, "dt");
    s = s.replace(/\b\\tau\b/g, "t");
    s = s.replace(/2\s*\\pi\s*f\b/g, "\\omega");

    // Preserve vector cross product (\times / ×) as \times; turn scalar dot product (\cdot / · / *) into space first
    // so `\omega \cdot t` and `\omega t` both preserve the command boundary `\omega·t` instead of gluing into `\omegat`!
    s = s.replace(/×/g, " \\times ");
    s = s.replace(/\\cdot\b|·|\*/g, " ");
    s = s.replace(/(\\[a-zA-Z]+)\s+(?=[a-zA-Z])/g, "$1·");
    s = s.replace(/\s+/g, "");

    // Convert multiplicative inverse factors: A B^{-1} -> A/B, A B^{-2} -> A/B^2, standalone B^{-1} -> 1/B
    s = s.replace(
        /(^|[=+(])(\\[a-zA-Z]+(?:_[a-zA-Z0-9]+)?|[a-zA-Z0-9]+(?:_[a-zA-Z0-9]+)?)\^(?:\{-1\}|-1)(?=$|[=+)\/-])/g,
        "$11/$2"
    );
    s = s.replace(
        /(^|[=+(])(\\[a-zA-Z]+(?:_[a-zA-Z0-9]+)?|[a-zA-Z0-9]+(?:_[a-zA-Z0-9]+)?)\^(?:\{-([2-9])\}|-([2-9]))(?=$|[=+)\/-])/g,
        (_m, pfx, sym, n1, n2) => `${pfx}1/${sym}^${n1 || n2}`
    );
    s = s.replace(
        /([a-zA-Z0-9)\]])(\\[a-zA-Z]+(?:_[a-zA-Z0-9]+)?|[a-zA-Z](?:_[a-zA-Z0-9]+)?)\^(?:\{-1\}|-1)/g,
        "$1/$2"
    );

    s = s.replace(/\(([a-zA-Z0-9_\\^]+)\)\//g, "$1/").replace(/\/\(([a-zA-Z0-9_\\^]+)\)/g, "/$1");
    // Unwrap redundant parentheses around simple fractions like (dq/dt)=i or -(d\phi/dt) unless preceded by / or ^
    s = s.replace(/(^|[=+<>~(-])\(([a-zA-Z0-9_\\^]+\/[a-zA-Z0-9_\\^]+)\)(?=$|[=+<>~)+-])/g, "$1$2");
    // Unwrap redundant outer parentheses around clean expressions: (dq/dt) -> dq/dt
    while (/^\([a-zA-Z0-9_\\^/*]+\)$/.test(s)) {
        s = s.slice(1, -1);
    }
    return s.toLowerCase();
}

/**
 * Extracts order-independent mathematical atoms (operators, Greek symbols, subscripted variables,
 * exponents, fractions) from a canonicalized formula so reordered products/sums like
 * `\frac{\mu_0 I}{4\pi r}` and `\frac{\mu_0}{4\pi} \frac{I}{r}` achieve high similarity.
 */
function extractFormulaAtoms(canonStr) {
    if (!canonStr) return [];
    const atoms = [];
    const re = /\\[a-z]+(?:_(?:\{[a-z0-9,+-]+\}|[a-z0-9]))?|[a-z](?:_(?:\{[a-z0-9,+-]+\}|[a-z0-9]))|\^(?:\{[a-z0-9+-]+\}|[a-z0-9])|sqrt|[0-9]+|[a-z]|[\/=<>~]/g;
    let m;
    while ((m = re.exec(canonStr)) !== null) {
        atoms.push(m[0]);
    }
    return atoms;
}

function prepareFormulaCacheEntries(rawFormulas) {
    const out = [];
    for (const raw of rawFormulas) {
        const canon = canonicalizeFormula(raw);
        if (!canon) continue;
        const relaxed = canonicalizeFormula(raw, { unifyIntegrals: true });
        const grams = new Set();
        for (let i = 0; i <= canon.length - 3; i++) {
            grams.add(canon.slice(i, i + 3));
        }
        const sides = canon.split("=").filter(Boolean);
        const relaxedSides = relaxed.split("=").filter(Boolean);
        const buildAtomEntry = (expr) => {
            const list = extractFormulaAtoms(expr);
            const counts = new Map();
            for (const a of list) counts.set(a, (counts.get(a) || 0) + 1);
            return { len: list.length, counts };
        };
        const atomCandidates = [buildAtomEntry(relaxed)];
        if (relaxedSides.length >= 2) {
            for (const rs of relaxedSides) atomCandidates.push(buildAtomEntry(rs));
        }
        out.push({
            raw,
            canon,
            relaxed,
            sides,
            relaxedSides,
            grams,
            atomCandidates
        });
    }
    return out;
}

function prepareQueryFormulaSpec(query) {
    const qCanon = canonicalizeFormula(query);
    if (qCanon.length < 2) return null;
    const qRelaxed = canonicalizeFormula(query, { unifyIntegrals: true });
    const qVariants = [qCanon];
    const eqParts = qCanon.split("=");
    if (eqParts.length === 2 && eqParts[0].length >= 1 && eqParts[1].length >= 1) {
        qVariants.push(`${eqParts[1]}=${eqParts[0]}`);
    }
    const qGrams = new Set();
    for (let i = 0; i <= qCanon.length - 3; i++) {
        qGrams.add(qCanon.slice(i, i + 3));
    }
    const qAtoms = extractFormulaAtoms(qRelaxed);
    const qAtomCounts = new Map();
    for (const a of qAtoms) qAtomCounts.set(a, (qAtomCounts.get(a) || 0) + 1);
    return { qCanon, qRelaxed, qVariants, eqParts, qGrams, qAtoms, qAtomCounts };
}

function computeFormulaSimilarity(query, noteMeta, precomputedSpec = null) {
    let entries = noteMeta._preparedFormulas;
    if (!entries) {
        const formulas = [];
        if (Array.isArray(noteMeta.af) && noteMeta.af.length > 0) {
            formulas.push(...noteMeta.af);
        } else if (noteMeta.f) {
            formulas.push(noteMeta.f);
        }
        if (formulas.length === 0) return { score: 0, matchedFormula: "" };
        entries = prepareFormulaCacheEntries(formulas);
        noteMeta._preparedFormulas = entries;
    }
    if (entries.length === 0) return { score: 0, matchedFormula: "" };

    const spec = precomputedSpec || prepareQueryFormulaSpec(query);
    if (!spec) return { score: 0, matchedFormula: entries[0].raw || "" };
    const { qCanon, qRelaxed, qVariants, eqParts, qGrams, qAtoms, qAtomCounts } = spec;

    let bestScore = 0;
    let bestFormula = entries[0].raw;

    for (const entry of entries) {
        const { raw: f, canon: fCanon, relaxed: fRelaxed, sides: fSides, relaxedSides: fRelaxedSides, grams: fGrams, atomCandidates } = entry;

        if (qVariants.includes(fCanon)) {
            return { score: 1.0, matchedFormula: f };
        }

        if (fRelaxed && (fRelaxed === qRelaxed || (eqParts.length === 2 && fRelaxed === `${eqParts[1]}=${eqParts[0]}`))) {
            bestScore = Math.max(bestScore, 0.97);
            bestFormula = f;
            continue;
        }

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
            if (!qRelaxed.includes("=") && fRelaxedSides.includes(qRelaxed)) {
                bestScore = Math.max(bestScore, 0.94);
                bestFormula = f;
                continue;
            }
        }

        let subBoost = 0;
        for (const qv of qVariants) {
            if (fCanon.includes(qv) || qv.includes(fCanon)) {
                const minLen = Math.min(fCanon.length, qv.length);
                const maxLen = Math.max(fCanon.length, qv.length);
                subBoost = Math.max(subBoost, 0.62 + 0.36 * (minLen / Math.max(1, maxLen)));
            }
        }
        if (subBoost === 0 && qRelaxed.length >= 3 && (fRelaxed.includes(qRelaxed) || qRelaxed.includes(fRelaxed))) {
            const minLen = Math.min(fRelaxed.length, qRelaxed.length);
            const maxLen = Math.max(fRelaxed.length, qRelaxed.length);
            subBoost = Math.max(subBoost, 0.58 + 0.35 * (minLen / Math.max(1, maxLen)));
        }

        let gramSim = 0;
        if (qGrams.size > 0 && fGrams.size > 0) {
            let overlap = 0;
            for (const g of qGrams) {
                if (fGrams.has(g)) overlap++;
            }
            const unionSize = qGrams.size + fGrams.size - overlap;
            const jaccard = unionSize > 0 ? overlap / unionSize : 0;
            const containment = overlap / qGrams.size;
            gramSim = 0.5 * jaccard + 0.5 * containment;
        }

        let atomSim = 0;
        if (qAtoms.length >= 2) {
            const maxIdx = (!qRelaxed.includes("=") && atomCandidates.length > 1) ? atomCandidates.length : 1;
            for (let cIdx = 0; cIdx < maxIdx; cIdx++) {
                const cand = atomCandidates[cIdx];
                if (cand.len < 2) continue;
                let inter = 0;
                let distinctInter = 0;
                for (const [tok, qc] of qAtomCounts.entries()) {
                    const fc = cand.counts.get(tok) || 0;
                    if (fc > 0) {
                        inter += Math.min(qc, fc);
                        distinctInter++;
                    }
                }
                const union = qAtoms.length + cand.len - inter;
                const atomJaccard = union > 0 ? inter / union : 0;
                const distinctContain = qAtomCounts.size > 0 ? distinctInter / qAtomCounts.size : 0;
                const candSim = (0.50 * atomJaccard + 0.50 * distinctContain) * 0.94;
                if (candSim > atomSim) atomSim = candSim;
            }
        }

        const combined = Math.max(subBoost, gramSim, atomSim >= 0.72 ? atomSim : (0.45 * gramSim + 0.55 * atomSim));
        if (combined > bestScore) {
            bestScore = combined;
            bestFormula = f;
        }
    }

    return { score: bestScore, matchedFormula: bestFormula };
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

function computeLexicalScore(query, noteMeta, vocab = null, idf = null, extraLexicon = null) {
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
        const titleCompoundParts = noteMeta._tCompSet ?? (() => {
            const set = new Set();
            for (const tw of titleWordsFold) {
                if (tw.length >= 8) {
                    for (const cp of decomposeGermanCompound(tw, extraLexicon)) set.add(cp);
                }
            }
            noteMeta._tCompSet = set;
            return set;
        })();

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
            } else if (titleCompoundParts.has(qwFold) || (qwStem.length >= 4 && titleCompoundParts.has(qwStem))) {
                titleHitWeight += w * 0.92;
                fullHitWeight += w * 0.92;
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
            } else {
                // Check English -> German academic vocabulary translations (e.g. "convolution" -> "faltung")
                let enMatched = false;
                const enTranslations = getEnglishTranslations(qw);
                if (enTranslations.length > 0) {
                    for (const tr of enTranslations) {
                        const trStem = germanStem(tr);
                        if (hayTitleFold.includes(tr)) {
                            titleHitWeight += w * 0.90;
                            fullHitWeight += w * 0.90;
                            matchedTermsInFull.push(tr);
                            enMatched = true;
                            break;
                        } else if (trStem.length >= 4 && hayTitleFold.includes(trStem)) {
                            titleHitWeight += w * 0.84;
                            fullHitWeight += w * 0.84;
                            matchedTermsInFull.push(trStem);
                            enMatched = true;
                            break;
                        } else if (hayFullFold.includes(tr)) {
                            fullHitWeight += w * 0.86;
                            matchedTermsInFull.push(tr);
                            enMatched = true;
                            break;
                        } else if (trStem.length >= 4 && hayFullFold.includes(trStem)) {
                            fullHitWeight += w * 0.80;
                            matchedTermsInFull.push(trStem);
                            enMatched = true;
                            break;
                        }
                    }
                }

                // Check decompounded query word parts (e.g. query "Leiterschleife" matching note about "Leiter" + "Schleife")
                let compMatched = enMatched;
                if (!compMatched && qwFold.length >= 8) {
                    const qParts = decomposeGermanCompound(qwFold, extraLexicon).filter(p => p.length >= 4);
                    if (qParts.length >= 2) {
                        let tHits = 0;
                        let fHits = 0;
                        for (const qp of qParts) {
                            if (hayTitleFold.includes(qp)) {
                                tHits++;
                                fHits++;
                            } else if (hayFullFold.includes(qp)) {
                                fHits++;
                            }
                        }
                        if (fHits > 0) {
                            const fracF = Math.min(1, fHits / Math.min(2, qParts.length));
                            const fracT = Math.min(1, tHits / Math.min(2, qParts.length));
                            titleHitWeight += w * 0.76 * fracT;
                            fullHitWeight += w * 0.78 * fracF;
                            compMatched = true;
                        }
                    }
                }

                if (!compMatched && qwFold.length >= 5 && titleWordsFold.length > 0) {
                    const maxD = qwFold.length >= 7 ? 2 : 1;
                    let bestDist = maxD + 1;
                    for (const tw of titleWordsFold) {
                        // Guard against short-word false collisions like "biot" -> "boot": require matching initial letter (or swapped first 2 letters)
                        if (tw[0] !== qwFold[0] && !(tw.length >= 2 && qwFold.length >= 2 && tw[0] === qwFold[1] && tw[1] === qwFold[0])) {
                            continue;
                        }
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
                        const fuzzyFactor = bestDist === 1 ? 0.80 : 0.64;
                        titleHitWeight += w * fuzzyFactor;
                        fullHitWeight += w * fuzzyFactor;
                    }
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
            } else if (twFold.length >= 8) {
                const twParts = decomposeGermanCompound(twFold, extraLexicon);
                const hitCount = twParts.filter(p => qFold.includes(p)).length;
                if (hitCount > 0) {
                    matchedTitleWordWeight += twWeight * Math.min(0.88, 0.52 * hitCount);
                }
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
 * Extracts a clean, math-safe snippet centered around the first matched query term in `rawText`
 * without slicing inline `$...$` or `$$...$$` formulas in half.
 */
function extractMatchCenteredSnippet(rawText, queryWords = [], maxLen = 115) {
    const clean = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    if (clean.length <= maxLen || !Array.isArray(queryWords) || queryWords.length === 0) {
        return clean.slice(0, maxLen);
    }

    const folded = foldGermanText(clean, true);
    let hitPos = -1;
    for (const qw of queryWords) {
        const needle = typeof qw === "string" ? foldGermanText(qw, true) : (qw.fold || qw.stem || "");
        if (!needle || needle.length < 3) continue;
        const idx = folded.indexOf(needle);
        if (idx !== -1 && (hitPos === -1 || idx < hitPos)) {
            hitPos = idx;
        }
    }
    if (hitPos <= 30) {
        return clean.slice(0, maxLen);
    }

    // Approximate character offset in original string
    const ratio = clean.length / Math.max(1, folded.length);
    let start = Math.max(0, Math.round(hitPos * ratio) - 28);
    // Snap backward to whitespace and avoid starting mid-$...$ math span
    const spaceBefore = clean.lastIndexOf(" ", start);
    if (spaceBefore >= start - 18 && spaceBefore > 0) {
        start = spaceBefore + 1;
    }

    // Count unescaped `$` before `start`; if odd, back up to the opening `$`
    let dollarCount = 0;
    let lastDollarIdx = -1;
    for (let i = 0; i < start; i++) {
        if (clean[i] === "$" && (i === 0 || clean[i - 1] !== "\\")) {
            dollarCount++;
            lastDollarIdx = i;
        }
    }
    if (dollarCount % 2 === 1 && lastDollarIdx !== -1 && start - lastDollarIdx <= 60) {
        start = lastDollarIdx;
    }

    let end = Math.min(clean.length, start + maxLen);
    // Avoid cutting inside an open inline `$...$` span at the end
    let innerDollars = 0;
    for (let i = start; i < end; i++) {
        if (clean[i] === "$" && (i === 0 || clean[i - 1] !== "\\")) innerDollars++;
    }
    if (innerDollars % 2 === 1) {
        const closingDollar = clean.indexOf("$", end);
        if (closingDollar !== -1 && closingDollar - end <= 45) {
            end = closingDollar + 1;
        }
    }

    const prefix = start > 0 ? "… " : "";
    const suffix = end < clean.length ? " …" : "";
    return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

/**
 * Extracts formulas (`$$...$$` and `$...$`) and heading/paragraph-segmented chunks from raw Markdown content.
 * Preserves full section text (splitting extra-long sections at paragraph breaks with exact line numbers)
 * so every paragraph and formula in long lecture notes is indexed by BM25 and formula search.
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
    let bufLineOffsets = [];
    let inFence = false;

    const extractFormulasFromText = (txt) => {
        const found = [];
        const re = /\$\$([\s\S]+?)\$\$|(?<!\\)\$(?!\$)([^\$\r\n]+?)\$(?!\$)/g;
        let m;
        while ((m = re.exec(txt)) !== null) {
            const f = (m[1] !== undefined ? m[1] : m[2]).replace(/^\{\}|\{\}$/g, "").trim();
            if (f.length >= 2) {
                found.push(f);
                if (allFormulas.length < 80 && !allFormulas.includes(f)) {
                    allFormulas.push(f);
                }
            }
        }
        return found;
    };

    const cleanChunkMarkdown = (txt) => txt
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/~~~[\s\S]*?~~~/g, " ")
        .replace(/!\[\[[^\]]+\]\]/g, " ")
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
        .replace(/\[\[([^\]]+)\]\]/g, (_, target) => stripTimestampPrefix(String(target).split("#")[0]))
        .replace(/\[\^[^\]]+\]/g, "")
        .replace(/^\s*>\s?(?:\[![a-zA-Z0-9_-]+\][-+]?\s*)?/gm, "")
        .replace(/\s+/g, " ")
        .trim();

    const emitSubChunk = (subText, startLine) => {
        const formulas = extractFormulasFromText(subText);
        const cleanSnippet = cleanChunkMarkdown(subText).slice(0, 3200);
        if (cleanSnippet || formulas.length > 0 || currentHeading) {
            chunks.push({
                h: currentHeading,
                l: startLine,
                x: cleanSnippet,
                f: formulas.slice(0, 20)
            });
        }
    };

    const flush = () => {
        if (buf.length === 0 && !currentHeading) return;
        const fullText = buf.join("\n").trim();
        if (!fullText && !currentHeading) return;

        // If section is modest in size, keep as a single cohesive chunk; otherwise split by paragraph blocks
        if (fullText.length <= 1300) {
            emitSubChunk(fullText, currentStartLine);
            return;
        }

        let paraLines = [];
        let paraStartLine = bufLineOffsets[0] ?? currentStartLine;
        let inMathBlock = false;

        for (let k = 0; k < buf.length; k++) {
            const ln = buf[k];
            const lnNo = bufLineOffsets[k] ?? currentStartLine;
            const trimmed = ln.trim();
            const dblDollars = (ln.match(/(?<!\\)\$\$/g) || []).length;
            if (dblDollars % 2 === 1) inMathBlock = !inMathBlock;

            if (!inMathBlock && trimmed === "" && paraLines.join("\n").length >= 650) {
                emitSubChunk(paraLines.join("\n"), paraStartLine);
                paraLines = [];
                paraStartLine = bufLineOffsets[k + 1] ?? lnNo;
            } else {
                if (paraLines.length === 0) paraStartLine = lnNo;
                paraLines.push(ln);
            }
        }
        if (paraLines.length > 0) {
            emitSubChunk(paraLines.join("\n"), paraStartLine);
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const absLine = fmLines + i;
        if (/^\s*(?:>\s*)*(```|~~~)/.test(line)) {
            const fence = line.match(/(```|~~~)/)[1];
            if (!line.slice(line.indexOf(fence) + fence.length).includes(fence)) {
                inFence = !inFence;
            }
            buf.push(line);
            bufLineOffsets.push(absLine);
            continue;
        }
        if (!inFence) {
            const hm = line.match(/^\s*(#{1,6})\s+(.*)$/);
            if (hm) {
                flush();
                currentHeading = hm[2]
                    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
                    .replace(/\[\[([^\]]+)\]\]/g, (_, t) => stripTimestampPrefix(String(t).split("#")[0]))
                    .replace(/\[\^[^\]]+\]/g, "")
                    .trim();
                currentStartLine = absLine;
                buf = [];
                bufLineOffsets = [];
                continue;
            }
        }
        buf.push(line);
        bufLineOffsets.push(absLine);
    }
    flush();

    const summary = chunks
        .map(c => `${c.h ? c.h + ": " : ""}${c.x}`)
        .join(" ")
        .slice(0, 1200);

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
        this.baseVecChunkLimit = 0;
        this.hasVectorDb = false;
        this.vectorDbInfo = null;
        this.backlinkScores = new Map();

        // Live path lookup & Full-Text Inverted BM25 + Trigram Fuzzy Structures
        this._pathToNoteIdx = new Map();
        this._vaultLexicon = new Set();
        this._trigramVocab = new Map();
        this._wordDocFreq = new Map();
        this._notePostings = new Map();
        this._chunkPostings = new Map();
        this._bm25Idf = new Map();
        this._avgNoteLen = 1;
        this._avgChunkLen = 1;
        this._activeNoteCount = 0;
        this._deletedTailChunks = 0;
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
        this.baseVecChunkLimit = numChunks;

        this._prepareChunkAndNoteCaches();
        this._activeNoteCount = 0;
        this._bm25BuildRunning = false;
        this.hasVectorDb = true;
        this.vectorDbInfo = { created: dbIndex.created || "", numNotes, numChunks };
    }

    attachLiveNotesAndChunks(notes, chunks) {
        this.notes = notes || [];
        this.chunks = chunks || [];
        this.numNotes = this.notes.length;
        this.baseVecChunkLimit = 0;

        this._prepareChunkAndNoteCaches();
        this._rebuildBm25Index();
        this._syncStandaloneVocabIdf();

        this.hasVectorDb = true;
        this.vectorDbInfo = { created: "live", numNotes: this.notes.length, numChunks: this.chunks.length };
    }

    _syncStandaloneVocabIdf() {
        if (this.hasNeuralWeights) return;
        const vocab = {};
        const idfArr = new Float32Array(this._wordDocFreq.size);
        let idx = 0;
        const N = Math.max(1, this._activeNoteCount);
        for (const [wFold, count] of this._wordDocFreq.entries()) {
            vocab[`W:${wFold}`] = idx;
            idfArr[idx] = Math.log((N + 1) / (count + 1)) + 1.0;
            idx++;
        }
        this.vocab = vocab;
        this.idf = idfArr;
        this.vocabSize = this._wordDocFreq.size;
    }

    /**
     * Supplements a precomputed neural/vector_db engine with any newly created `.md` notes
     * in the vault that are not yet present in `this.notes`, without invalidating an existing BM25 index.
     */
    appendUnindexedLiveNotes(extraNotes, extraChunks) {
        if (!Array.isArray(extraNotes) || extraNotes.length === 0) return;
        const baseNoteIdx = this.notes.length;
        const baseChunkIdx = this.chunks.length;
        for (let i = 0; i < extraNotes.length; i++) {
            const n = extraNotes[i];
            const nIdx = baseNoteIdx + i;
            n._chunks = [];
            this.notes.push(n);
            if (n && n.p) this._pathToNoteIdx.set(n.p, nIdx);
        }
        if (Array.isArray(extraChunks) && extraChunks.length > 0) {
            for (const ch of extraChunks) {
                const mapped = {
                    ...ch,
                    n: ch.n + baseNoteIdx
                };
                this.chunks.push(mapped);
                const parent = this.notes[mapped.n];
                if (parent) parent._chunks.push(mapped);
            }
        }
        this.hasVectorDb = this.chunks.length > 0;

        // If BM25 is already built, incrementally index only the new notes/chunks in < 1 ms!
        if (this._activeNoteCount > 0) {
            const N = Math.max(1, this._activeNoteCount + extraNotes.length);
            for (let i = baseNoteIdx; i < this.notes.length; i++) {
                const n = this.notes[i];
                if (!n) continue;
                const segs = [
                    [n.t || "", 3.5],
                    [(n.a || []).join(" "), 2.8],
                    [(n.u || []).join(" "), 1.5]
                ];
                if (Array.isArray(n._chunks) && n._chunks.length > 0) {
                    for (const ch of n._chunks) {
                        if (ch.h) segs.push([ch.h, 2.2]);
                        if (ch.x) segs.push([ch.x, 1.0]);
                    }
                } else if (n.s) {
                    segs.push([n.s, 1.2]);
                }
                const tokRes = this._tokenizeFieldsForBm25(segs);
                n._bm25Map = tokRes.map;
                n._bm25Len = tokRes.len;
                for (const [term, tf] of n._bm25Map.entries()) {
                    let list = this._notePostings.get(term);
                    if (!list) {
                        list = [];
                        this._notePostings.set(term, list);
                    }
                    list.push(i, tf);
                    if (!this._bm25Idf.has(term)) {
                        this._bm25Idf.set(term, Math.log(1.0 + (N - 1 + 0.5) / 1.5));
                    }
                }
                this._activeNoteCount++;
            }
            for (let c = baseChunkIdx; c < this.chunks.length; c++) {
                const ch = this.chunks[c];
                const parentNote = ch ? this.notes[ch.n] : null;
                if (!parentNote) continue;
                const segs = [
                    [ch.h || "", 2.4],
                    [ch.x || "", 1.0],
                    [`${parentNote.t || ""} ${(parentNote.a || []).join(" ")}`, 0.7]
                ];
                const tokRes = this._tokenizeFieldsForBm25(segs);
                ch._bm25Map = tokRes.map;
                ch._bm25Len = tokRes.len;
                for (const [term, tf] of ch._bm25Map.entries()) {
                    let list = this._chunkPostings.get(term);
                    if (!list) {
                        list = [];
                        this._chunkPostings.set(term, list);
                    }
                    list.push(c, tf);
                }
            }
        }
    }

    _prepareChunkAndNoteCaches() {
        this._pathToNoteIdx.clear();
        for (let i = 0; i < this.notes.length; i++) {
            const n = this.notes[i];
            if (n) {
                n._chunks = [];
                if (n.p) this._pathToNoteIdx.set(n.p, i);
            }
        }
        for (let c = 0; c < this.chunks.length; c++) {
            const ch = this.chunks[c];
            if (!ch || ch._deleted) continue;
            const nIdx = ch.n;
            if (nIdx >= 0 && nIdx < this.notes.length && this.notes[nIdx]) {
                this.notes[nIdx]._chunks.push(ch);
            }
        }
    }

    static _extractFoldedWords(text) {
        if (!text) return [];
        const noCmd = String(text).toLowerCase().replace(/\\[a-zA-Z]+/g, " ");
        const raw = noCmd.match(/[a-zäöüß0-9]{2,35}/g) || [];
        const out = [];
        for (const w of raw) {
            if (GERMAN_STOPWORDS.has(w) || /^\d+$/.test(w)) continue;
            const f = foldGermanText(w, true);
            if (f.length >= 2) out.push(f);
        }
        return out;
    }

    _tokenizeFieldsForBm25(weightedSegments) {
        const map = new Map();
        let len = 0;
        const add = (tok, val) => {
            map.set(tok, (map.get(tok) || 0) + val);
        };
        for (const [txt, mult] of weightedSegments) {
            if (!txt) continue;
            const words = MathVaultSearchEngine._extractFoldedWords(txt);
            for (const wf of words) {
                len += mult;
                add(wf, mult);
                const st = germanStem(wf);
                if (st.length >= 4 && st !== wf) {
                    add(`S:${st}`, mult * 0.85);
                } else if (wf.length >= 4) {
                    add(`S:${wf}`, mult * 0.45);
                }
                if (wf.length >= 8) {
                    // Use the globally-cached built-in academic morpheme lexicon for ~10x faster BM25 indexing
                    const parts = decomposeGermanCompound(wf, null);
                    for (const cp of parts) {
                        add(cp, mult * 0.66);
                        const cpStem = germanStem(cp);
                        if (cpStem.length >= 4 && cpStem !== cp) {
                            add(`S:${cpStem}`, mult * 0.56);
                        }
                    }
                }
            }
        }
        return { map, len: Math.max(1, len) };
    }

    /**
     * Builds the Full-Text Inverted Okapi BM25 index across all notes and sections/chunks,
     * plus the vault lexicon for German compound decomposition and 3-gram fuzzy lookup.
     */
    _rebuildBm25Index() {
        // 1. Collect live vault lexicon (4..18 char words) for accurate domain compound splitting & fuzzy search
        const lexicon = new Set();
        const wordDf = new Map();

        for (let i = 0; i < this.notes.length; i++) {
            const n = this.notes[i];
            if (!n) continue;
            if (!n._rawWords) {
                const segs = [
                    n.t || "",
                    (n.a || []).join(" "),
                    (n.u || []).join(" "),
                    n.s || ""
                ];
                if (Array.isArray(n._chunks)) {
                    for (const ch of n._chunks) {
                        if (ch && !ch._deleted) segs.push(ch.h || "", ch.x || "");
                    }
                }
                n._rawWords = Array.from(new Set(MathVaultSearchEngine._extractFoldedWords(segs.join(" "))));
            }
            for (const wf of n._rawWords) {
                wordDf.set(wf, (wordDf.get(wf) || 0) + 1);
                if (wf.length >= 4 && wf.length <= 18) {
                    lexicon.add(wf);
                }
            }
        }

        const lexiconChanged = lexicon.size !== this._vaultLexicon.size;
        this._vaultLexicon = lexicon;
        this._wordDocFreq = wordDf;

        // Build 3-gram index over distinct vault words (>= 4 chars) for <0.5ms vault-wide fuzzy typo search
        const trigramVocab = new Map();
        for (const wf of wordDf.keys()) {
            if (wf.length < 4) continue;
            const padded = `#${wf}`;
            const seenG = new Set();
            for (let k = 0; k <= padded.length - 3; k++) {
                const g = padded.slice(k, k + 3);
                if (seenG.has(g)) continue;
                seenG.add(g);
                let arr = trigramVocab.get(g);
                if (!arr) {
                    arr = [];
                    trigramVocab.set(g, arr);
                }
                arr.push(wf);
            }
        }
        this._trigramVocab = trigramVocab;

        // 2. Build inverted postings for notes & chunks (reusing cached _bm25Map on unchanged items)
        const notePostings = new Map();
        const chunkPostings = new Map();
        const termDocFreq = new Map();

        let activeNotes = 0;
        let totalNoteLen = 0;
        for (let i = 0; i < this.notes.length; i++) {
            const n = this.notes[i];
            if (!n) continue;
            activeNotes++;
            if (!n._bm25Map || lexiconChanged) {
                const segs = [
                    [n.t || "", 3.5],
                    [(n.a || []).join(" "), 2.8],
                    [(n.u || []).join(" "), 1.5]
                ];
                if (Array.isArray(n._chunks) && n._chunks.length > 0) {
                    for (const ch of n._chunks) {
                        if (!ch || ch._deleted) continue;
                        if (ch.h) segs.push([ch.h, 2.2]);
                        if (ch.x) segs.push([ch.x, 1.0]);
                    }
                } else if (n.s) {
                    segs.push([n.s, 1.2]);
                }
                const tokRes = this._tokenizeFieldsForBm25(segs);
                n._bm25Map = tokRes.map;
                n._bm25Len = tokRes.len;
            }
            totalNoteLen += n._bm25Len;
            for (const [term, tf] of n._bm25Map.entries()) {
                let list = notePostings.get(term);
                if (!list) {
                    list = [];
                    notePostings.set(term, list);
                }
                list.push(i, tf);
                termDocFreq.set(term, (termDocFreq.get(term) || 0) + 1);
            }
        }

        let activeChunks = 0;
        let totalChunkLen = 0;
        for (let c = 0; c < this.chunks.length; c++) {
            const ch = this.chunks[c];
            if (!ch || ch._deleted) continue;
            const parentNote = this.notes[ch.n];
            if (!parentNote) continue;
            activeChunks++;
            if (!ch._bm25Map || lexiconChanged) {
                const segs = [
                    [ch.h || "", 2.4],
                    [ch.x || "", 1.0],
                    [`${parentNote.t || ""} ${(parentNote.a || []).join(" ")}`, 0.7]
                ];
                const tokRes = this._tokenizeFieldsForBm25(segs);
                ch._bm25Map = tokRes.map;
                ch._bm25Len = tokRes.len;
            }
            totalChunkLen += ch._bm25Len;
            for (const [term, tf] of ch._bm25Map.entries()) {
                let list = chunkPostings.get(term);
                if (!list) {
                    list = [];
                    chunkPostings.set(term, list);
                }
                list.push(c, tf);
            }
        }

        const bm25Idf = new Map();
        const N = Math.max(1, activeNotes);
        for (const [term, df] of termDocFreq.entries()) {
            // Smooth non-negative Okapi BM25 IDF
            bm25Idf.set(term, Math.log(1.0 + (N - df + 0.5) / (df + 0.5)));
        }

        this._notePostings = notePostings;
        this._chunkPostings = chunkPostings;
        this._bm25Idf = bm25Idf;
        this._activeNoteCount = activeNotes;
        this._avgNoteLen = activeNotes > 0 ? (totalNoteLen / activeNotes) : 1;
        this._avgChunkLen = activeChunks > 0 ? (totalChunkLen / activeChunks) : 1;
    }

    /**
     * Builds the Full-Text BM25 + 3-gram fuzzy index asynchronously in small non-blocking
     * time slices (<= 10 ms per slice) so neither Obsidian startup nor typing ever freezes.
     */
    startBackgroundBm25Build() {
        if (this._activeNoteCount > 0 || this._bm25BuildRunning) return;
        if (!Array.isArray(this.notes) || this.notes.length === 0) return;
        this._bm25BuildRunning = true;

        const nowMs = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
        const SLICE_BUDGET_MS = 10;

        const wordDf = new Map();
        const notePostings = new Map();
        const chunkPostings = new Map();
        const termDocFreq = new Map();

        let phase = 0; // 0 = notes, 1 = chunks, 2 = trigrams + commit
        let noteIdx = 0;
        let chunkIdx = 0;
        let activeNotes = 0;
        let totalNoteLen = 0;
        let activeChunks = 0;
        let totalChunkLen = 0;

        const runSlice = () => {
            const sliceStart = nowMs();

            if (phase === 0) {
                while (noteIdx < this.notes.length) {
                    const i = noteIdx++;
                    const n = this.notes[i];
                    if (n) {
                        activeNotes++;
                        const segs = [
                            [n.t || "", 3.5],
                            [(n.a || []).join(" "), 2.8],
                            [(n.u || []).join(" "), 1.5]
                        ];
                        if (Array.isArray(n._chunks) && n._chunks.length > 0) {
                            for (const ch of n._chunks) {
                                if (!ch || ch._deleted) continue;
                                if (ch.h) segs.push([ch.h, 2.2]);
                                if (ch.x) segs.push([ch.x, 1.0]);
                            }
                        } else if (n.s) {
                            segs.push([n.s, 1.2]);
                        }
                        const tokRes = this._tokenizeFieldsForBm25(segs);
                        n._bm25Map = tokRes.map;
                        n._bm25Len = tokRes.len;
                        totalNoteLen += n._bm25Len;

                        for (const [term, tf] of n._bm25Map.entries()) {
                            let list = notePostings.get(term);
                            if (!list) {
                                list = [];
                                notePostings.set(term, list);
                            }
                            list.push(i, tf);
                            termDocFreq.set(term, (termDocFreq.get(term) || 0) + 1);
                            if (!term.startsWith("S:")) {
                                wordDf.set(term, (wordDf.get(term) || 0) + 1);
                            }
                        }
                    }
                    if ((noteIdx & 31) === 0 && (nowMs() - sliceStart) >= SLICE_BUDGET_MS) {
                        setTimeout(runSlice, 4);
                        return;
                    }
                }
                phase = 1;
            }

            if (phase === 1) {
                while (chunkIdx < this.chunks.length) {
                    const c = chunkIdx++;
                    const ch = this.chunks[c];
                    if (ch && !ch._deleted) {
                        const parentNote = this.notes[ch.n];
                        if (parentNote) {
                            activeChunks++;
                            const segs = [
                                [ch.h || "", 2.4],
                                [ch.x || "", 1.0],
                                [`${parentNote.t || ""} ${(parentNote.a || []).join(" ")}`, 0.7]
                            ];
                            const tokRes = this._tokenizeFieldsForBm25(segs);
                            ch._bm25Map = tokRes.map;
                            ch._bm25Len = tokRes.len;
                            totalChunkLen += ch._bm25Len;
                            for (const [term, tf] of ch._bm25Map.entries()) {
                                let list = chunkPostings.get(term);
                                if (!list) {
                                    list = [];
                                    chunkPostings.set(term, list);
                                }
                                list.push(c, tf);
                            }
                        }
                    }
                    if ((chunkIdx & 63) === 0 && (nowMs() - sliceStart) >= SLICE_BUDGET_MS) {
                        setTimeout(runSlice, 4);
                        return;
                    }
                }
                phase = 2;
            }

            // Phase 2: Build 3-gram vocab + IDF and commit atomically
            const trigramVocab = new Map();
            for (const wf of wordDf.keys()) {
                if (wf.length < 4) continue;
                const padded = `#${wf}`;
                const seenG = new Set();
                for (let k = 0; k <= padded.length - 3; k++) {
                    const g = padded.slice(k, k + 3);
                    if (seenG.has(g)) continue;
                    seenG.add(g);
                    let arr = trigramVocab.get(g);
                    if (!arr) {
                        arr = [];
                        trigramVocab.set(g, arr);
                    }
                    arr.push(wf);
                }
            }

            const bm25Idf = new Map();
            const N = Math.max(1, activeNotes);
            for (const [term, df] of termDocFreq.entries()) {
                bm25Idf.set(term, Math.log(1.0 + (N - df + 0.5) / (df + 0.5)));
            }

            this._wordDocFreq = wordDf;
            this._trigramVocab = trigramVocab;
            this._notePostings = notePostings;
            this._chunkPostings = chunkPostings;
            this._bm25Idf = bm25Idf;
            this._activeNoteCount = activeNotes;
            this._avgNoteLen = activeNotes > 0 ? (totalNoteLen / activeNotes) : 1;
            this._avgChunkLen = activeChunks > 0 ? (totalChunkLen / activeChunks) : 1;
            this._bm25BuildRunning = false;
        };

        setTimeout(runSlice, 8);
    }

    /**
     * Finds fuzzy (typo distance <= 1..2) and prefix expansions across the entire vault vocabulary
     * in < 0.5 ms using the 3-gram candidate table.
     */
    _findFuzzyVaultTerms(qWordFold) {
        if (!qWordFold || qWordFold.length < 4 || this._trigramVocab.size === 0) return [];
        const padded = `#${qWordFold}`;
        const candHits = new Map();
        for (let i = 0; i <= padded.length - 3; i++) {
            const g = padded.slice(i, i + 3);
            const list = this._trigramVocab.get(g);
            if (!list) continue;
            for (let k = 0; k < list.length; k++) {
                const w = list[k];
                if (w === qWordFold) continue;
                candHits.set(w, (candHits.get(w) || 0) + 1);
            }
        }

        const maxDist = qWordFold.length >= 7 ? 2 : 1;
        const minShared = qWordFold.length >= 6 ? 2 : 1;
        const matches = [];

        for (const [cand, shared] of candHits.entries()) {
            if (shared < minShared) continue;
            if (qWordFold.length >= 4 && cand.startsWith(qWordFold) && cand.length <= qWordFold.length + 10) {
                matches.push({ term: cand, boost: 0.78, df: this._wordDocFreq.get(cand) || 1 });
                continue;
            }
            // Require >= 5 chars and matching first letter (or swapped first two chars) for Levenshtein typo tolerance
            if (
                qWordFold.length >= 5 &&
                Math.abs(cand.length - qWordFold.length) <= maxDist &&
                (cand[0] === qWordFold[0] || (cand.length >= 2 && cand[0] === qWordFold[1] && cand[1] === qWordFold[0]))
            ) {
                const d = boundedLevenshtein(qWordFold, cand, maxDist);
                if (d <= maxDist) {
                    matches.push({
                        term: cand,
                        boost: d === 1 ? 0.82 : 0.66,
                        df: this._wordDocFreq.get(cand) || 1
                    });
                }
            }
        }

        matches.sort((a, b) => (b.boost - a.boost) || (b.df - a.df));
        return matches.slice(0, 5);
    }

    /**
     * Evaluates Okapi BM25 across all notes & chunks using the inverted index, expanding
     * query terms with stems, German compound decompositions, and vault-wide fuzzy/prefix matches.
     */
    _evaluateBm25(textQuery) {
        const rawWords = MathVaultSearchEngine._extractFoldedWords(textQuery);
        const phraseTerms = extractEnglishPhraseTranslations(textQuery);
        if (rawWords.length === 0 && phraseTerms.length === 0) {
            return { noteScores: null, chunkScores: null };
        }
        if (this._activeNoteCount === 0) {
            return { noteScores: null, chunkScores: null };
        }

        const uniqueWords = Array.from(new Set(rawWords));
        // If multi-word English phrases match (e.g. "density of states" -> "zustandsdichte"),
        // append them as high-signal query groups when not already present.
        for (const pt of phraseTerms) {
            if (!uniqueWords.includes(pt)) {
                uniqueWords.push(pt);
            }
        }
        // Each query group represents one user query word + its stem/compound/fuzzy variants
        // Taking max/saturated contribution per group prevents fuzzy fan-out from overwhelming exact terms.
        const noteAcc = new Float32Array(this.notes.length);
        const chunkAcc = new Float32Array(this.chunks.length);
        const noteMatchedGroups = new Uint16Array(this.notes.length);
        const K1 = 1.5;
        const B_NOTE = 0.68;
        const B_CHUNK = 0.72;
        const avgN = this._avgNoteLen;
        const avgC = this._avgChunkLen;

        let idealNoteMax = 0;
        let idealChunkMax = 0;
        const groupNoteTmp = new Map();
        const groupChunkTmp = new Map();

        for (const qw of uniqueWords) {
            groupNoteTmp.clear();
            groupChunkTmp.clear();

            const variants = [{ term: qw, weight: 1.0 }];
            const stem = germanStem(qw);
            if (stem.length >= 4) {
                variants.push({ term: `S:${stem}`, weight: 0.84 });
            }
            const enSt = englishStem(qw);
            if (enSt !== qw && enSt.length >= 4) {
                variants.push({ term: enSt, weight: 0.86 });
            }
            const enTrans = getEnglishTranslations(qw);
            for (const tr of enTrans) {
                variants.push({ term: tr, weight: 0.90 });
                const trStem = germanStem(tr);
                if (trStem.length >= 4) {
                    variants.push({ term: `S:${trStem}`, weight: 0.78 });
                }
            }
            if (qw.length >= 8) {
                const comp = decomposeGermanCompound(qw, this._vaultLexicon);
                for (const cp of comp) {
                    variants.push({ term: cp, weight: 0.64 });
                }
            }

            const exactDf = this._wordDocFreq.get(qw) || 0;
            if (exactDf <= 2 && qw.length >= 4) {
                const fuzzy = this._findFuzzyVaultTerms(qw);
                for (const fz of fuzzy) {
                    variants.push({ term: fz.term, weight: fz.boost * (exactDf === 0 ? 1.0 : 0.75) });
                }
            }

            const baseIdf = this._bm25Idf.get(qw)
                ?? this._bm25Idf.get(`S:${stem}`)
                ?? Math.log(1.0 + (this._activeNoteCount + 0.5) / 1.5);
            // Reference score if the term appears once in a concise title (tf=3.5, len=avgN*0.6)
            const refTf = 3.5;
            const refNoteNorm = (refTf * (K1 + 1)) / (refTf + K1 * (1 - B_NOTE + B_NOTE * 0.6));
            idealNoteMax += baseIdf * refNoteNorm;
            const refChunkTf = 2.4;
            const refChunkNorm = (refChunkTf * (K1 + 1)) / (refChunkTf + K1 * (1 - B_CHUNK + B_CHUNK * 0.7));
            idealChunkMax += baseIdf * refChunkNorm;

            for (const v of variants) {
                const idf = this._bm25Idf.get(v.term);
                if (!idf) continue;
                const effIdf = Math.min(idf, baseIdf * 1.25) * v.weight;

                const nPost = this._notePostings.get(v.term);
                if (nPost) {
                    for (let p = 0; p < nPost.length; p += 2) {
                        const nIdx = nPost[p];
                        const tf = nPost[p + 1];
                        const note = this.notes[nIdx];
                        if (!note) continue;
                        const dl = note._bm25Len || avgN;
                        const s = effIdf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B_NOTE + B_NOTE * (dl / avgN))));
                        const prev = groupNoteTmp.get(nIdx) || 0;
                        // Keep strongest variant + small bonus for compound multi-part hits
                        groupNoteTmp.set(nIdx, s > prev ? s + prev * 0.22 : prev + s * 0.22);
                    }
                }

                const cPost = this._chunkPostings.get(v.term);
                if (cPost) {
                    for (let p = 0; p < cPost.length; p += 2) {
                        const cIdx = cPost[p];
                        const tf = cPost[p + 1];
                        const ch = this.chunks[cIdx];
                        if (!ch || ch._deleted) continue;
                        const dl = ch._bm25Len || avgC;
                        const s = effIdf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B_CHUNK + B_CHUNK * (dl / avgC))));
                        const prev = groupChunkTmp.get(cIdx) || 0;
                        groupChunkTmp.set(cIdx, s > prev ? s + prev * 0.22 : prev + s * 0.22);
                    }
                }
            }

            for (const [nIdx, gScore] of groupNoteTmp.entries()) {
                noteAcc[nIdx] += gScore;
                noteMatchedGroups[nIdx]++;
            }
            for (const [cIdx, gScore] of groupChunkTmp.entries()) {
                chunkAcc[cIdx] += gScore;
            }
        }

        const normDenomN = Math.max(1e-6, idealNoteMax);
        const normDenomC = Math.max(1e-6, idealChunkMax);
        const numGroups = uniqueWords.length;

        for (let i = 0; i < noteAcc.length; i++) {
            if (noteAcc[i] <= 0) continue;
            const rawRatio = noteAcc[i] / normDenomN;
            const coverage = noteMatchedGroups[i] / numGroups;
            // Smooth saturation into [0, 0.96] rewarding full multi-word query coverage
            noteAcc[i] = Math.min(0.96, (rawRatio / (rawRatio + 0.55)) * (0.68 + 0.32 * coverage) * 1.18);
        }
        for (let c = 0; c < chunkAcc.length; c++) {
            if (chunkAcc[c] <= 0) continue;
            const rawRatio = chunkAcc[c] / normDenomC;
            chunkAcc[c] = Math.min(0.96, (rawRatio / (rawRatio + 0.52)) * 1.15);
        }

        return { noteScores: noteAcc, chunkScores: chunkAcc };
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
        const expanded = expandEnglishQueryForEmbedding(query);
        const counts = tokenizeTextAndMath(expanded, true);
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
            combined = 0.48 * neuralSim + 0.37 * formulaSim + 0.15 * lexicalSim;
            if (formulaSim > 0.85) {
                combined = Math.max(combined, 0.93 * formulaSim + 0.07 * neuralSim);
            }
        } else {
            combined = 0.56 * neuralSim + 0.44 * lexicalSim;
            if (lexicalSim > 0.85) {
                combined = Math.max(combined, 0.90 * lexicalSim + 0.10 * neuralSim);
            }
        }
        return combined;
    }

    weightedQueryWords(query) {
        const expanded = expandEnglishQueryForEmbedding(query);
        const words = (expanded.toLowerCase().match(/[a-zäöüß0-9]{3,}/g) || [])
            .filter(w => !GERMAN_STOPWORDS.has(w));
        const unique = [...new Set(words)];
        return unique.map(w => {
            const wFold = foldGermanText(w, true);
            const tid = this.vocab ? (this.vocab[`W:${w}`] ?? this.vocab[`W:${wFold}`]) : undefined;
            const weight = (tid !== undefined && this.idf && this.idf[tid] !== undefined)
                ? Math.exp(this.idf[tid] * 0.65)
                : Math.exp(3.5 + Math.min(w.length, 14) * 0.15);
            return {
                word: w,
                fold: wFold,
                stem: germanStem(w),
                compounds: wFold.length >= 8 ? decomposeGermanCompound(wFold, this._vaultLexicon) : [],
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
            chunk._canon = (chunk.f || []).map(f => canonicalizeFormula(f)).filter(Boolean);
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
            } else if (Array.isArray(item.compounds) && item.compounds.length >= 2) {
                let cHits = 0;
                for (const cp of item.compounds) {
                    if (cp.length >= 4 && searchFold.includes(cp)) {
                        cHits++;
                        matchedTermsInChunk.push(cp);
                    }
                }
                if (cHits > 0) {
                    const frac = Math.min(1, cHits / Math.min(2, item.compounds.length));
                    inChunk += item.weight * 0.76 * frac;
                    inChunkOrTitle += item.weight * 0.76 * frac;
                } else if (titleFold.includes(item.fold)) {
                    inChunkOrTitle += item.weight;
                }
            } else if (titleFold.includes(item.fold)) {
                inChunkOrTitle += item.weight;
            } else if (item.stem.length >= 4 && titleFold.includes(item.stem)) {
                inChunkOrTitle += item.weight * 0.88;
            }
        }
        if (total <= 0) return 0;

        let score = 0.62 * (inChunk / total) + 0.38 * (inChunkOrTitle / total);
        if (qFold.length >= 8 && searchFold.includes(qFold)) {
            score += 0.25;
        } else if (matchedTermsInChunk.length >= 2) {
            const prox = computeProximityBonus(matchedTermsInChunk, searchFold);
            score += prox * Math.min(1, matchedTermsInChunk.length / qWords.length);
        }
        return Math.min(1.0, score);
    }

    static chunkFormulaScore(query, chunk, precomputedSpec = null) {
        if (!chunk.f || chunk.f.length === 0) return { score: 0, matchedFormula: "" };
        if (!chunk._formulaHolder) {
            chunk._formulaHolder = { af: chunk.f };
        }
        return computeFormulaSimilarity(query, chunk._formulaHolder, precomputedSpec);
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
        if (this._activeNoteCount === 0 && this.notes.some(Boolean)) {
            if (this.hasNeuralWeights) {
                // Never block typing on the UI thread when neural embeddings are already loaded;
                // build BM25 silently in 10ms background slices while answering immediately!
                this.startBackgroundBm25Build();
            } else {
                this._prepareChunkAndNoteCaches();
                this._rebuildBm25Index();
            }
        }

        const cleanQuery = String(query).trim();
        const { textQuery, formulaQueries, hasInlineMath } = MathVaultSearchEngine.splitQueryTextAndFormulas(cleanQuery);

        const isPlainMath = !hasInlineMath && (
            /[\\^_={}]|[∇∫∮∑∏∂]/.test(cleanQuery) ||
            /^[A-Za-z0-9()\\_\s]{1,14}\/[A-Za-z0-9()\\_\s]{1,14}$/.test(cleanQuery) ||
            /\b[A-Za-z0-9]{1,3}\s*\/\s*[A-Za-z0-9]{1,3}\b/.test(cleanQuery) ||
            /\\(?:int|oint|iint|sum|prod|frac|dfrac|partial|nabla|Delta|vec|mathbf|operatorname|delta|omega|varepsilon|epsilon|mu|rho|sigma|phi|varphi|theta|infty|sqrt|lim|cap|cup|langle)/.test(cleanQuery) ||
            /\b(?:rot|div|grad|curl)\s*\(/.test(cleanQuery)
        );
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
        const useNeural = Boolean(qEmb && (this.noteVecs || this.hasNeuralWeights));

        const D = this.embedDim;
        const backlinkMap = this.backlinkScores instanceof Map ? this.backlinkScores : null;

        // Evaluate Full-Text Inverted BM25 (including stems, compounds & vault-wide fuzzy/prefix expansion)
        const bm25 = effectiveTextQuery
            ? this._evaluateBm25(effectiveTextQuery)
            : { noteScores: null, chunkScores: null };

        const preparedFormulaSpecs = isMathHeavy
            ? activeFormulas.map(fq => ({ raw: fq, spec: prepareQueryFormulaSpec(fq) })).filter(x => x.spec)
            : [];

        const evalBestFormula = (targetObj) => {
            let bestS = 0;
            let bestF = "";
            for (const { raw, spec } of preparedFormulaSpecs) {
                const res = computeFormulaSimilarity(raw, targetObj, spec);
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
            let hasNoteVec = false;
            if (useNeural) {
                if (note._vec && note._vec.length === D) {
                    hasNoteVec = true;
                    let dot = 0.0;
                    for (let d = 0; d < D; d++) dot += qEmb[d] * note._vec[d];
                    neuralSim = Math.max(0, dot);
                } else if (this.noteVecs && i < this.numNotes && (i + 1) * D <= this.noteVecs.length) {
                    hasNoteVec = true;
                    const offset = i * D;
                    let dot = 0.0;
                    for (let d = 0; d < D; d++) dot += qEmb[d] * this.noteVecs[offset + d];
                    neuralSim = Math.max(0, dot);
                }
            }

            const { score: formulaSim, matchedFormula } = isMathHeavy
                ? evalBestFormula(note)
                : { score: 0, matchedFormula: "" };
            const bm25Note = (bm25.noteScores && i < bm25.noteScores.length) ? bm25.noteScores[i] : 0;
            // Fast BM25 inverted-index gate: only run detailed string-level lexical scoring on candidate notes!
            const directLex = (effectiveTextQuery && (bm25Note > 0 || neuralSim >= 0.20 || !bm25.noteScores))
                ? computeLexicalScore(effectiveTextQuery, note, this.vocab, this.idf, this._vaultLexicon)
                : 0;
            const lexicalSim = directLex >= 0.98
                ? directLex
                : Math.max(directLex, bm25Note, 0.55 * directLex + 0.45 * bm25Note);
            const blInfo = backlinkMap ? backlinkMap.get(note.p) : null;

            noteResults[i] = {
                note,
                score: MathVaultSearchEngine.combineScores(isMathHeavy, neuralSim, formulaSim, lexicalSim, hasNoteVec),
                neuralScore: neuralSim,
                formulaScore: formulaSim,
                lexicalScore: lexicalSim,
                bm25Score: bm25Note,
                bestNeural: neuralSim,
                bestFormula: formulaSim,
                bestLexical: lexicalSim,
                backlinkCount: blInfo ? blInfo.count : 0,
                backlinkScore: blInfo ? blInfo.score : 0,
                matchedFormula: isMathHeavy ? (matchedFormula || note.f || "") : "",
                chunk: null,
                chunkScore: 0,
                chunkHits: 0,
                matchSnippet: ""
            };
        }

        const qWords = effectiveTextQuery ? this.weightedQueryWords(effectiveTextQuery) : [];

        if (this.hasVectorDb && this.chunks.length > 0) {
            const numChunks = this.chunks.length;
            const neural = new Float32Array(numChunks);
            const hasChunkVecArr = new Uint8Array(numChunks);
            const vecChunkLimit = (useNeural && this.chunkVecs && D > 0)
                ? Math.min(this.baseVecChunkLimit || Infinity, Math.floor(this.chunkVecs.length / D))
                : 0;

            if (useNeural && D > 0) {
                for (let c = 0; c < numChunks; c++) {
                    const ch = this.chunks[c];
                    if (!ch || ch._deleted) continue;
                    if (!noteResults[ch.n]) continue;
                    if (ch._vec && ch._vec.length === D) {
                        hasChunkVecArr[c] = 1;
                        let dot = 0.0;
                        for (let d = 0; d < D; d++) dot += qEmb[d] * ch._vec[d];
                        neural[c] = dot > 0 ? dot : 0;
                    } else if (c < vecChunkLimit) {
                        hasChunkVecArr[c] = 1;
                        const offset = c * D;
                        let dot = 0.0;
                        for (let d = 0; d < D; d++) dot += qEmb[d] * this.chunkVecs[offset + d];
                        neural[c] = dot > 0 ? dot : 0;
                    }
                }
            }

            let formulaCandidates = null;
            if (isMathHeavy) {
                formulaCandidates = new Set();
                // Check ALL chunks that contain at least one formula (typically < 1500 chunks, takes < 1.5 ms
                // and guarantees newly edited/live chunks and reordered-atom formulas are never missed!)
                for (let c = 0; c < numChunks; c++) {
                    const chObj = this.chunks[c];
                    if (!chObj || chObj._deleted || !noteResults[chObj.n]) continue;
                    if (chObj.f && chObj.f.length > 0) {
                        formulaCandidates.add(c);
                    }
                }
            }

            for (let c = 0; c < numChunks; c++) {
                const chunk = this.chunks[c];
                if (!chunk || chunk._deleted) continue;
                const res = noteResults[chunk.n];
                if (!res) continue;

                const hasChunkVec = hasChunkVecArr[c] === 1;
                const isFormulaCand = formulaCandidates && formulaCandidates.has(c);
                const bm25Chunk = (bm25.chunkScores && c < bm25.chunkScores.length) ? bm25.chunkScores[c] : 0;

                // Fast inverted-index gate: only run string-level chunkLexicalScore on chunks with BM25/neural/required activity!
                if (bm25Chunk < 0.04 && neural[c] < 0.18 && !isFormulaCand && reqNorms.length === 0) continue;

                const subLex = (qWords.length > 0 && (bm25Chunk >= 0.04 || neural[c] >= 0.24 || reqNorms.length > 0))
                    ? MathVaultSearchEngine.chunkLexicalScore(qFold, qWords, chunk, res.note)
                    : 0;
                const lexicalSim = Math.max(subLex, bm25Chunk, 0.50 * subLex + 0.50 * bm25Chunk);

                let chunkReqHits = 0;
                if (reqNorms.length > 0) {
                    MathVaultSearchEngine.ensureChunkPrepared(chunk, res.note);
                    const chLower = chunk._search || "";
                    const chFold = chunk._searchFold || "";
                    for (const req of reqNorms) {
                        if (matchesRequiredTerm(chLower, chFold, req)) chunkReqHits++;
                    }
                }
                if (neural[c] < 0.18 && lexicalSim < 0.14 && !isFormulaCand && chunkReqHits === 0) continue;

                let formulaSim = 0;
                let matchedFormula = "";
                if (isFormulaCand) {
                    for (const { raw, spec } of preparedFormulaSpecs) {
                        const fs = MathVaultSearchEngine.chunkFormulaScore(raw, chunk, spec);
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
                if (chunkScore > 0.42) res.chunkHits++;
                if (chunkScore > res.chunkScore) {
                    res.chunkScore = chunkScore;
                    res.chunk = chunk;
                    if (isMathHeavy && matchedFormula) res.chunkFormula = matchedFormula;
                }
            }

            for (const res of noteResults) {
                if (!res) continue;
                if (res.chunk) {
                    const multiHitBonus = 0.01 * Math.min(3, Math.max(0, res.chunkHits - 1));
                    if (res.chunkScore > res.score) {
                        res.score = res.chunkScore;
                    }
                    if (isMathHeavy && res.chunkFormula) {
                        res.matchedFormula = res.chunkFormula;
                    }
                    res.score += multiHitBonus;
                }
                // Fallback formula preview only when there is no matching text chunk or query is math-heavy
                if (!res.matchedFormula && !res.chunk && res.note.f) {
                    res.matchedFormula = res.note.f;
                }
            }
        }

        const candidates = noteResults.filter(
            r => r && (reqNorms.length > 0 || r.score > 0.08 || r.bestNeural > 0.18 || r.bestLexical > 0.12 || r.bestFormula > 0.15)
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
        const lexicalRanks = assignRanks(candidates, r => r.bestLexical, 0.06);
        const bm25Ranks = effectiveTextQuery ? assignRanks(candidates, r => r.bm25Score || 0, 0.06) : null;
        const formulaRanks = isMathHeavy ? assignRanks(candidates, r => r.bestFormula, 0.08) : null;
        const graphRanks = (backlinkMap && backlinkMap.size > 0)
            ? assignRanks(candidates, r => (r.score > 0.22 ? r.backlinkScore : 0), 0.01)
            : null;

        const wNeural = useNeural ? 0.95 : 0.0;
        const wLexical = isMixedQuery ? 0.85 : (isMathHeavy ? 0.50 : 0.95);
        const wBm25 = bm25Ranks && bm25Ranks.size > 0 ? (isMathHeavy ? 0.25 : 0.55) : 0.0;
        const wFormula = isMixedQuery ? 1.20 : (isMathHeavy ? 1.30 : 0.0);
        const wGraph = graphRanks && graphRanks.size > 0 ? (isMathHeavy ? 0.15 : 0.20) : 0.0;
        const rrfMax = Math.max(1e-6, (wNeural + wLexical + wBm25 + wFormula + wGraph) / (RRF_K + 1));

        for (const r of candidates) {
            let rrfSum = 0;
            const rN = neuralRanks.get(r);
            const rL = lexicalRanks.get(r);
            const rB = bm25Ranks ? bm25Ranks.get(r) : undefined;
            const rF = formulaRanks ? formulaRanks.get(r) : undefined;
            const rG = graphRanks ? graphRanks.get(r) : undefined;

            if (rN !== undefined) rrfSum += wNeural / (RRF_K + rN);
            if (rL !== undefined) rrfSum += wLexical / (RRF_K + rL);
            if (rB !== undefined) rrfSum += wBm25 / (RRF_K + rB);
            if (rF !== undefined) rrfSum += wFormula / (RRF_K + rF);
            if (rG !== undefined) rrfSum += wGraph / (RRF_K + rG);

            const rrfNorm = Math.min(1.0, rrfSum / rrfMax);
            const basePeak = Math.min(1.0, r.score);
            const graphMicroBoost = r.score > 0.22 ? 0.025 * r.backlinkScore : 0;

            let fused = 0.48 * rrfNorm + 0.52 * basePeak + graphMicroBoost;
            if (r.lexicalScore >= 0.99 || r.bestFormula >= 0.96) {
                fused = Math.max(fused, 0.982 + 0.017 * rrfNorm);
            } else {
                fused = Math.min(0.975, fused);
            }

            r.rrfScore = rrfNorm;
            r.score = Math.min(0.999, fused);
            if (r.chunk && r.chunkScore < 0.20) r.chunk = null;
            delete r.chunkFormula;
        }

        candidates.sort((a, b) => b.score - a.score);
        const topResults = candidates.slice(0, topK);
        for (const r of topResults) {
            if (r.chunk && r.chunk.x) {
                r.matchSnippet = extractMatchCenteredSnippet(r.chunk.x, qWords, 115);
            }
        }
        return topResults;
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
    metaRefreshScheduled: false,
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
        cachedEngineState.vaultId === vaultId
    ) {
        // Keep the loaded engine & BM25 cache alive even when notes are added/deleted:
        // supplement any new notes purely from in-RAM metadataCache (<3ms, 0 disk reads).
        const countChanged = cachedEngineState.noteCount !== mdCount;
        if (countChanged) {
            const existingPaths = new Set((cachedEngineState.engine.notes || []).map(n => n?.p).filter(Boolean));
            const fastDelta = buildFastMetadataDeltaFromVault(app, options, existingPaths);
            if (fastDelta.length > 0) {
                cachedEngineState.engine.appendUnindexedLiveNotes(fastDelta, []);
            }
            cachedEngineState.noteCount = mdCount;
        }

        // Return cached metaIndex immediately (<1ms); refresh stale metadata (>20s or count change) asynchronously
        if (!cachedEngineState.metaIndex) {
            cachedEngineState.backlinkScores = computeBacklinkGraphScores(app);
            cachedEngineState.engine.setBacklinkScores(cachedEngineState.backlinkScores);
            cachedEngineState.metaIndex = buildLiveVaultMetadataIndex(app, cachedEngineState.engine, options);
            cachedEngineState.builtAt = Date.now();
        } else if ((countChanged || (Date.now() - cachedEngineState.builtAt > 20000)) && !cachedEngineState.metaRefreshScheduled) {
            cachedEngineState.metaRefreshScheduled = true;
            setTimeout(() => {
                cachedEngineState.metaRefreshScheduled = false;
                if (cachedEngineState.engine instanceof MathVaultSearchEngine && cachedEngineState.vaultId === vaultId) {
                    cachedEngineState.backlinkScores = computeBacklinkGraphScores(app);
                    cachedEngineState.engine.setBacklinkScores(cachedEngineState.backlinkScores);
                    cachedEngineState.metaIndex = buildLiveVaultMetadataIndex(app, cachedEngineState.engine, options);
                    cachedEngineState.builtAt = Date.now();
                }
            }, 0);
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
            // Pre-build BM25 + 3-gram index silently in 10ms non-blocking background slices
            engine.startBackgroundBm25Build();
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
            metaRefreshScheduled: false,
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
        ? note._chunks.filter(c => c && !c._deleted).map(c => `${c.h || ""} ${c.x || ""}`).join(" ")
        : "";
    const lower = [
        note.t || "",
        note.b || "",
        (note.a || []).join(" "),
        note.s || "",
        note.f || "",
        (note.af || []).join(" "),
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
            debounceTimer = setTimeout(() => runSearch(), 25);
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
                        appendTextWithRenderedMath(
                            snipSpan,
                            (item.matchSnippet || item.chunk.x).replace(/\s+/g, " ").slice(0, 115),
                            tp
                        );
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
module.exports.decomposeGermanCompound = decomposeGermanCompound;
module.exports.normalizeMathOperatorsAndDerivatives = normalizeMathOperatorsAndDerivatives;
module.exports.extractFormulaAtoms = extractFormulaAtoms;
module.exports.extractMatchCenteredSnippet = extractMatchCenteredSnippet;

