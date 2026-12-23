// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Element data for molVUE: CPK/Jmol colours, covalent radii (Cordero et al.
// 2008, Å) and van der Waals radii (Bondi 1964 + extensions, Å).
//
// Table rows: [symbol, colour, covalentRadius, vdwRadius]
// Colours follow the Jmol/CPK convention used by most publication tools.

const TABLE = [
    ['H',  '#FFFFFF', 0.31, 1.20],
    ['He', '#D9FFFF', 0.28, 1.40],
    ['Li', '#CC80FF', 1.28, 1.82],
    ['Be', '#C2FF00', 0.96, 1.53],
    ['B',  '#FFB5B5', 0.84, 1.92],
    ['C',  '#909090', 0.76, 1.70],
    ['N',  '#3050F8', 0.71, 1.55],
    ['O',  '#FF0D0D', 0.66, 1.52],
    ['F',  '#90E050', 0.57, 1.47],
    ['Ne', '#B3E3F5', 0.58, 1.54],
    ['Na', '#AB5CF2', 1.66, 2.27],
    ['Mg', '#8AFF00', 1.41, 1.73],
    ['Al', '#BFA6A6', 1.21, 1.84],
    ['Si', '#F0C8A0', 1.11, 2.10],
    ['P',  '#FF8000', 1.07, 1.80],
    ['S',  '#FFFF30', 1.05, 1.80],
    ['Cl', '#1FF01F', 1.02, 1.75],
    ['Ar', '#80D1E3', 1.06, 1.88],
    ['K',  '#8F40D4', 2.03, 2.75],
    ['Ca', '#3DFF00', 1.76, 2.31],
    ['Sc', '#E6E6E6', 1.70, 2.11],
    ['Ti', '#BFC2C7', 1.60, 2.00],
    ['V',  '#A6A6AB', 1.53, 2.00],
    ['Cr', '#8A99C7', 1.39, 2.00],
    ['Mn', '#9C7AC7', 1.39, 2.00],
    ['Fe', '#E06633', 1.32, 2.00],
    ['Co', '#F090A0', 1.26, 2.00],
    ['Ni', '#50D050', 1.24, 1.63],
    ['Cu', '#C88033', 1.32, 1.40],
    ['Zn', '#7D80B0', 1.22, 1.39],
    ['Ga', '#C28F8F', 1.22, 1.87],
    ['Ge', '#668F8F', 1.20, 2.11],
    ['As', '#BD80E3', 1.19, 1.85],
    ['Se', '#FFA100', 1.20, 1.90],
    ['Br', '#A62929', 1.20, 1.85],
    ['Kr', '#5CB8D1', 1.16, 2.02],
    ['Rb', '#702EB0', 2.20, 3.03],
    ['Sr', '#00FF00', 1.95, 2.49],
    ['Y',  '#94FFFF', 1.90, 2.32],
    ['Zr', '#94E0E0', 1.75, 2.23],
    ['Nb', '#73C2C9', 1.64, 2.18],
    ['Mo', '#54B5B5', 1.54, 2.17],
    ['Tc', '#3B9E9E', 1.47, 2.16],
    ['Ru', '#248F8F', 1.46, 2.13],
    ['Rh', '#0A7D8C', 1.42, 2.10],
    ['Pd', '#006985', 1.39, 2.10],
    ['Ag', '#C0C0C0', 1.45, 2.11],
    ['Cd', '#FFD98F', 1.44, 2.18],
    ['In', '#A67573', 1.42, 2.30],
    ['Sn', '#668080', 1.39, 2.27],
    ['Sb', '#9E63B5', 1.39, 2.06],
    ['Te', '#D47A00', 1.38, 2.06],
    ['I',  '#940094', 1.39, 1.98],
    ['Xe', '#429EB0', 1.40, 2.16],
    ['Cs', '#57178F', 2.44, 3.43],
    ['Ba', '#00C900', 2.15, 2.68],
    ['La', '#70D4FF', 2.07, 2.43],
    ['Ce', '#FFFFC7', 2.04, 2.42],
    ['Pr', '#D9FFC7', 2.03, 2.40],
    ['Nd', '#C7FFC7', 2.01, 2.39],
    ['Pm', '#A3FFC7', 1.99, 2.38],
    ['Sm', '#8FFFC7', 1.98, 2.36],
    ['Eu', '#61FFC7', 1.98, 2.35],
    ['Gd', '#45FFC7', 1.96, 2.34],
    ['Tb', '#30FFC7', 1.94, 2.33],
    ['Dy', '#1FFFC7', 1.92, 2.31],
    ['Ho', '#00FF9C', 1.92, 2.30],
    ['Er', '#00E675', 1.89, 2.29],
    ['Tm', '#00D452', 1.90, 2.27],
    ['Yb', '#00BF38', 1.87, 2.26],
    ['Lu', '#00AB24', 1.87, 2.24],
    ['Hf', '#4DC2FF', 1.75, 2.23],
    ['Ta', '#4DA6FF', 1.70, 2.22],
    ['W',  '#2194D6', 1.62, 2.18],
    ['Re', '#267DAB', 1.51, 2.16],
    ['Os', '#266696', 1.44, 2.16],
    ['Ir', '#175487', 1.41, 2.13],
    ['Pt', '#D0D0E0', 1.36, 2.13],
    ['Au', '#FFD123', 1.36, 2.14],
    ['Hg', '#B8B8D0', 1.32, 2.23],
    ['Tl', '#A6544D', 1.45, 2.30],
    ['Pb', '#575961', 1.46, 2.46],
    ['Bi', '#9E4FB5', 1.48, 2.44],
    ['Po', '#AB5C00', 1.40, 2.30],
    ['At', '#754F45', 1.50, 2.30],
    ['Rn', '#428296', 1.50, 2.40],
    ['Fr', '#420066', 2.60, 3.48],
    ['Ra', '#007D00', 2.21, 2.83],
    ['Ac', '#70ABFA', 2.15, 2.60],
    ['Th', '#00BAFF', 2.06, 2.45],
    ['Pa', '#00A1FF', 2.00, 2.43],
    ['U',  '#008FFF', 1.96, 2.41],
    ['Np', '#0080FF', 1.90, 2.39],
    ['Pu', '#006BFF', 1.87, 2.43],
    ['Am', '#545CF2', 1.80, 2.44],
    ['Cm', '#785CE3', 1.69, 2.45],
];

const FALLBACK = { color: '#FF69B4', cov: 1.5, vdw: 2.0 };

export class ElementData {
    static #map = new Map(TABLE.map(([s, c, cov, vdw]) => [s, { color: c, cov, vdw }]));

    static color(element) {
        const e = this.#map.get(element);
        return e ? e.color : FALLBACK.color;
    }

    // Covalent radius in Å (bond detection + ball radii).
    static covalent(element) {
        const e = this.#map.get(element);
        return e ? e.cov : FALLBACK.cov;
    }

    // van der Waals radius in Å (space-fill representation).
    static vdw(element) {
        const e = this.#map.get(element);
        return e ? e.vdw : FALLBACK.vdw;
    }

    static known(element) {
        return this.#map.has(element);
    }
}

// --- colour helpers (hex in, hex out) ---------------------------------------

export function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r, g, b) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${c(r)}${c(g)}${c(b)}`;
}

// Mix a colour toward black (f<0) or white (f>0). f in [-1, 1].
export function shadeColor(hex, f) {
    const [r, g, b] = hexToRgb(hex);
    const t = f < 0 ? 0 : 255;
    const k = Math.abs(f);
    return rgbToHex(r + (t - r) * k, g + (t - g) * k, b + (t - b) * k);
}

// Perceived luminance 0..1 — used to pick label/outline contrasts.
export function luminance(hex) {
    const [r, g, b] = hexToRgb(hex);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

// --- colour-space conversion (for the vivid / pastel schemes) ----------------

// hex → [h, s, l], all in 0..1.
function hexToHsl(hex) {
    const [r, g, b] = hexToRgb(hex).map(v => v / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
    }
    return [h, s, l];
}

// [h, s, l] (0..1) → hex.
function hslToHex(h, s, l) {
    let r, g, b;
    if (s === 0) {
        r = g = b = l;
    } else {
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
    }
    return rgbToHex(r * 255, g * 255, b * 255);
}

// Spectrum sweep for the 'rainbow' scheme — the protein-cartoon convention:
// t = 0 blue (N-terminus end), t = 1 red (C-terminus end).
export function rainbowColor(t) {
    const u = Math.max(0, Math.min(1, t));
    return hslToHex((1 - u) * 240 / 360, 0.9, 0.5);
}

// --- colour schemes ----------------------------------------------------------

// Saturated, electric take on CPK: heteroatom hues pushed to full chroma and
// pulled toward mid lightness (where colour reads strongest); carbon becomes a
// rich charcoal so the skeleton still contrasts; hydrogen stays clean white.
function vividColor(element, hex) {
    if (element === 'H') return '#FFFFFF';
    let [h, s, l] = hexToHsl(hex);
    s = Math.min(1, s * 1.7 + 0.08);
    if (element === 'C') {
        l = 0.34;                    // rich charcoal skeleton
    } else {
        l = 0.5 + (l - 0.5) * 0.75;  // toward the most-saturated band
    }
    return hslToHex(h, s, l);
}

// Classic with more vivid colour: classic black carbon + white hydrogen,
// but heteroatoms get the full vivid chroma treatment (publication look).
function classicVividColor(element, hex) {
    if (element === 'C') return '#111111';
    if (element === 'H') return '#FFFFFF';
    const [h, s, l] = hexToHsl(hex);
    const s2 = Math.min(1, s * 1.7 + 0.08);
    const l2 = 0.5 + (l - 0.5) * 0.75;
    return hslToHex(h, s2, l2);
}

// Soft, light take on CPK for a gentler look: chroma dialled back and
// lightness lifted.
function pastelColor(element, hex) {
    if (element === 'H') return '#F2F2F2';
    let [h, s, l] = hexToHsl(hex);
    s = s * 0.55;
    l = Math.min(0.85, l + 0.24);
    return hslToHex(h, s, l);
}

/**
 * Resolve an element's colour for a named scheme.
 *   classic       — WebXTL-style CPK with black carbon (publication default)
 *   classicVivid  — classic black carbon + vivid heteroatoms
 *   cpk           — Jmol/CPK grey carbon
 *   vivid         — saturated, electric palette
 *   pastel        — soft, light palette
 *   mono          — uniform grey
 */
export function schemeColor(element, scheme) {
    const base = ElementData.color(element);
    switch (scheme) {
        case 'mono':          return '#808080';
        case 'classic':       return element === 'C' ? '#111111' : base;
        case 'classicVivid':  return classicVividColor(element, base);
        case 'vivid':         return vividColor(element, base);
        case 'pastel':        return pastelColor(element, base);
        default:              return base;   // 'cpk'
    }
}
