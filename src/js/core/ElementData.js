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

// Standard atomic weights (IUPAC conventional values, in u) — used for
// centre-of-mass computations (model centring + turntable-spin pivot).
// Covers the same element range as TABLE, plus the hydrogen isotopes.
const MASS = {
    H: 1.008, D: 2.014, T: 3.016, He: 4.0026, Li: 6.94, Be: 9.0122,
    B: 10.81, C: 12.011, N: 14.007, O: 15.999, F: 18.998, Ne: 20.180,
    Na: 22.990, Mg: 24.305, Al: 26.982, Si: 28.085, P: 30.974, S: 32.06,
    Cl: 35.45, Ar: 39.95, K: 39.098, Ca: 40.078, Sc: 44.956, Ti: 47.867,
    V: 50.942, Cr: 51.996, Mn: 54.938, Fe: 55.845, Co: 58.933, Ni: 58.693,
    Cu: 63.546, Zn: 65.38, Ga: 69.723, Ge: 72.630, As: 74.922, Se: 78.971,
    Br: 79.904, Kr: 83.798, Rb: 85.468, Sr: 87.62, Y: 88.906, Zr: 91.224,
    Nb: 92.906, Mo: 95.95, Tc: 98.0, Ru: 101.07, Rh: 102.91, Pd: 106.42,
    Ag: 107.87, Cd: 112.41, In: 114.82, Sn: 118.71, Sb: 121.76, Te: 127.60,
    I: 126.90, Xe: 131.29, Cs: 132.91, Ba: 137.33, La: 138.91, Ce: 140.12,
    Pr: 140.91, Nd: 144.24, Pm: 145.0, Sm: 150.36, Eu: 151.96, Gd: 157.25,
    Tb: 158.93, Dy: 162.50, Ho: 164.93, Er: 167.26, Tm: 168.93, Yb: 173.05,
    Lu: 174.97, Hf: 178.49, Ta: 180.95, W: 183.84, Re: 186.21, Os: 190.23,
    Ir: 192.22, Pt: 195.08, Au: 196.97, Hg: 200.59, Tl: 204.38, Pb: 207.2,
    Bi: 208.98, Po: 209.0, At: 210.0, Rn: 222.0, Fr: 223.0, Ra: 226.0,
    Ac: 227.0, Th: 232.04, Pa: 231.04, U: 238.03, Np: 237.0, Pu: 244.0,
    Am: 243.0, Cm: 247.0,
};

/**
 * Standard atomic weight of an element (u); 0 for unknown symbols so they
 * contribute nothing to a centre-of-mass sum.
 */
export function atomicMass(element) {
    const m = MASS[element];
    return m !== undefined ? m : 0;
}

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

    // Standard atomic weight in u (centre-of-mass computations).
    static mass(element) {
        return atomicMass(element);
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

// --- linear-light shading (parity with the WebGL viewer) ----------------------
// three.js colour-manages: material colours are decoded sRGB→linear, lit in
// linear space, then re-encoded sRGB for display. The SVG pipeline must do the
// same or identical base colours come out at different tones in the two
// renderers (sRGB-space mixing reads darker / less saturated than linear
// lighting + sRGB encode). These helpers mirror that round trip.

export function srgbToLinear(c) {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c) {
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(s * 255)));
}

/**
 * Shade a base colour by a linear-space irradiance multiplier, the way the
 * WebGL MeshStandardMaterial diffuse term does: decode to linear, multiply,
 * re-encode. irradiance ~1 reproduces the base colour; <1 darkens, >1 lifts
 * toward white without the hue shift that sRGB-space mixing introduces.
 * @param {string} hex        base colour
 * @param {number} irradiance linear light multiplier (>= 0)
 */
export function litColor(hex, irradiance) {
    const [r, g, b] = hexToRgb(hex);
    return rgbToHex(
        linearToSrgb(srgbToLinear(r) * irradiance),
        linearToSrgb(srgbToLinear(g) * irradiance),
        linearToSrgb(srgbToLinear(b) * irradiance),
    );
}

/**
 * Diffuse irradiance for a unit surface normal under the viewer's light rig
 * (ambient + key + fill + optional camera spot), all directions unit vectors
 * in the SAME coordinate space as the normal, two-sided like the renderer
 * (normals facing away still catch the light).
 * @param {number[]} n      unit surface normal
 * @param {Object} lights   { ambient, key:{dir,intensity}, fill:{dir,intensity},
 *                           spot?:{dir,intensity,enabled} }
 */
export function diffuseIrradiance(n, lights) {
    const two = (d) => {
        const t = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
        return Math.max(0, t);
    };
    let e = lights.ambient ?? 0.45;
    if (lights.key) e += lights.key.intensity * two(lights.key.dir);
    if (lights.fill) e += lights.fill.intensity * two(lights.fill.dir);
    if (lights.spot && lights.spot.enabled) e += lights.spot.intensity * two(lights.spot.dir);
    return e;
}

/** Linear-interpolate two hex colours (t=0 → a, t=1 → b). */
export function mixColor(a, b, t) {
    if (t <= 0) return a;
    if (t >= 1) return b;
    const [ar, ag, ab] = hexToRgb(a);
    const [br, bg, bb] = hexToRgb(b);
    return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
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
