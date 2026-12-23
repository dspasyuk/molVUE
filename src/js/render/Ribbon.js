// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Cartoon (ribbon) representation for proteins, traced along the backbone
// (CA atoms). The technique follows the RCSB/mol* cartoon pipeline
// (molstar packages/graphics …/polymer/curve-segment.ts + mesh builders):
//   - the CA trace is resampled with a *tension* Catmull-Rom spline —
//     tension 0.5 (standard) for loops/strands, 0.9 for helices so the
//     coils hold a crisp shape instead of sagging between residues;
//   - tangents are finite differences of the spline (±0.01), not analytic
//     derivatives, which keeps frames stable at high curvature;
//   - cross-section frames come from mol*'s `interpolateNormals`: the first
//     and last normals are anchored by orthogonalising against the end chord
//     directions, every station slerps toward the last normal (smoothstep-
//     weighted, so twist spreads along the run), then interior normals get a
//     Laplacian smoothing pass — no twisted or kinked bands;
//   - alpha helices  → elliptical-section coil (wide band, thin edge, the
//     mol* 5:1 helix profile), beta strands → flat ribbon ending in a
//     tapered arrowhead, loops → thin tube.
//
// Shared by the WebGL viewer and the SVG export: buildRibbon() returns
// world-space quads (4 corners each, consistent winding) and each renderer
// projects and shades them its own way. Secondary structure comes from the
// parser's per-atom `ss` field ('h' helix, 'e' strand, 'c' coil), which the
// PDB parser fills from HELIX / SHEET records.

// Cross-section per secondary structure and cartoon style. The style names
// follow PyMOL's representations: `cartoon` (coiled flat-ribbon helices +
// flat strand arrows), `ribbon` (flat ribbon throughout), `carty`
// (cylindrical tubes throughout), `trace` (thin backbone trace).
// Sizes follow mol*'s cartoon proportions (sizeFactor 0.2 × aspectRatio 5:
// helix band 5× wider than thick, loops a thin string), scaled ~1.25× for
// print legibility. rx runs along the band-width direction (mol* "normal"),
// ry along the thin direction (mol* "binormal").
import { PALETTES } from '../core/Palettes.js';

const XSEC = {
    cartoon: { h: { rx: 1.2, ry: 0.3 }, c: { rx: 0.3, ry: 0.3 }, e: { flat: 1.6 }, arrow: true },
    ribbon:  { h: { flat: 1.4 }, c: { flat: 0.4 }, e: { flat: 1.6 }, arrow: true },
    carty:   { h: { rx: 0.6, ry: 0.6 }, c: { rx: 0.3, ry: 0.3 }, e: { rx: 1.0, ry: 1.0 }, arrow: true },
    trace:   { h: { rx: 0.3, ry: 0.3 }, c: { rx: 0.3, ry: 0.3 }, e: { rx: 0.3, ry: 0.3 }, arrow: false },
    // Preset styles (PyMOLish Studio): cylinders = publication with helices
    // as round tubes; spring = one thick round tube with coiled helices;
    // putty = thick round tube whose radius follows the B factor (set per
    // station below). 'angular' is not a cross-section: it only skips the
    // Laplacian smoothing pass.
    cylinders: { h: { rx: 0.6, ry: 0.6 }, c: { rx: 0.3, ry: 0.3 }, e: { flat: 1.6 }, arrow: true },
    spring:    { h: { rx: 0.45, ry: 0.45 }, c: { rx: 0.45, ry: 0.45 }, e: { rx: 0.45, ry: 0.45 }, arrow: false },
    putty:     { h: { rx: 0.3, ry: 0.3 }, c: { rx: 0.3, ry: 0.3 }, e: { rx: 0.3, ry: 0.3 }, arrow: false },
};

// mol* spline tensions (polymer.ts): helices are traced with a stiffer
// spline so a coil keeps its shape; everything else uses standard
// Catmull-Rom tension.
const TENSION_STD = 0.5;     // StandardTension
const TENSION_HELIX = 0.9;   // HelixTension

// Nucleic-acid cartoon: smooth backbone tube + flat base plates, matching
// the RCSB/mol* look for DNA/RNA in cartoon representation.
const NUC_RESIDUES = new Set(
    ['DA', 'DT', 'DG', 'DC', 'DU', 'A', 'C', 'G', 'U', 'T', 'I']);
const SUGAR_BACKBONE = new Set([
    'P', 'OP1', 'OP2', 'OP3', "O5'", "C5'", "C4'", "O4'",
    "C3'", "C2'", "O3'", "O2'",
]);
const DNA_TUBE_R = 0.8;

const SIDES = 12;           // tube cross-section polygon (round-ish silhouette)
const SUB = 5;              // spline samples per backbone segment

// Ribbon colour schemes (style.ribbonColorMode). The 'chain' mode follows the
// RCSB 3D-viewer reference look: protein chains take the purple→pink family
// and nucleic-acid chains the green→orange family, so a protein–DNA complex
// reads like RCSB (DNA green/orange rungs inside a purple/pink clamp). The
// protein and nucleic builders are already split by molecule type, so each
// simply draws from its own palette.
export const PROTEIN_PALETTE = [
    '#7e57c2',  // purple
    '#d6529e',  // pink
    '#5c6bc0',  // indigo
    '#c2477e',  // magenta
    '#9575cd',  // light purple
    '#ad3f72',  // deep pink
];
export const NUCLEIC_PALETTE = [
    '#43a047',  // green
    '#ef6c00',  // orange
    '#26a69a',  // teal
    '#f9a825',  // amber
    '#66bb6a',  // light green
    '#e65100',  // deep orange
];
export const SS_COLORS = { h: '#e0524c', e: '#4c8fd6', c: '#9aa5b1' };

// HSL (h in degrees) → '#rrggbb'.
function hslToHex(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
        const k = (n + h / 30) % 12;
        const c = l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
        return Math.round(255 * c).toString(16).padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
}

// Max residue-number gap that still counts as one backbone step (insertion
// codes and missing residues are tolerated, chain breaks are not).
const MAX_STEP = 2;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};

// Orthonormal basis (u, v) perpendicular to the backbone direction d.
function perpBasis(d) {
    const ref = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = norm(cross(d, ref)) || [1, 0, 0];
    const v = norm(cross(d, u)) || [0, 1, 0];
    return [u, v];
}

// Tension Catmull-Rom (mol* core/math/interpolate.ts `spline`): the tangent
// scale is a free parameter — v0 = (p2-p0)·tension, v1 = (p3-p1)·tension,
// p(t) = (2p1 - 2p2 + v0 + v1)·t³ + (-3p1 + 3p2 - 2v0 - v1)·t² + v0·t + p1.
// tension 0.5 is the standard Catmull-Rom; mol* traces helices at 0.9 so the
// coils stay crisp. p(0) = p1 and p(1) = p2 exactly.
function splinePoint(p0, p1, p2, p3, t, tension) {
    const v0 = mul(sub(p2, p0), tension);
    const v1 = mul(sub(p3, p1), tension);
    const t2 = t * t, t3 = t2 * t;
    const c3 = add(add(add(mul(p1, 2), mul(p2, -2)), v0), v1);
    const c2 = add(add(add(mul(p1, -3), mul(p2, 3)), mul(v0, -2)), mul(v1, -1));
    return add(p1, add(mul(v0, t), add(mul(c2, t2), mul(c3, t3))));
}

// Finite-difference tangent (mol* samples the spline at t ± 0.01 instead of
// differentiating analytically — robust at the high curvature of a coil).
function splineTangent(p0, p1, p2, p3, t, tension) {
    const a = splinePoint(p0, p1, p2, p3, Math.min(1, t + 0.01), tension);
    const b = splinePoint(p0, p1, p2, p3, Math.max(0, t - 0.01), tension);
    return norm(sub(a, b)) || [1, 0, 0];
}

// Ring of SIDES points around p in the (u, v) plane: ellipse with semi-axes
// rx (along u) and ry (along v); rx === ry gives a round tube.
function ringPoints(p, u, v, rx, ry) {
    const pts = [];
    for (let k = 0; k < SIDES; k++) {
        const t = (k / SIDES) * 2 * Math.PI;
        pts.push(add(p, add(mul(u, Math.cos(t) * rx), mul(v, Math.sin(t) * ry))));
    }
    return pts;
}

// Emit a planar base ring as a flat plate of quads (mol* nucleotide-ring
// technique). `ring` is the ordered list of base-ring atom positions. Both
// renderers read quads as 4 corners, so a hexagon splits into two quads and a
// pentagon into one quad plus a degenerate (triangular) quad — the shared
// edge keeps the plate watertight.
function emitRingPlate(quads, ring, color, meta = null) {
    const n = ring.length;
    if (n === 6) {
        quads.push({ pts: [ring[0], ring[1], ring[2], ring[3]], color, ...meta });
        quads.push({ pts: [ring[3], ring[4], ring[5], ring[0]], color, ...meta });
    } else if (n === 5) {
        quads.push({ pts: [ring[0], ring[1], ring[2], ring[3]], color, ...meta });
        quads.push({ pts: [ring[3], ring[4], ring[0], ring[0]], color, ...meta });
    } else if (n === 4) {
        quads.push({ pts: [ring[0], ring[1], ring[2], ring[3]], color, ...meta });
    } else if (n === 3) {
        quads.push({ pts: [ring[0], ring[1], ring[2], ring[2]], color, ...meta });
    }
}

// Short prism tying a base ring back to the backbone: the glycosidic bond
// from N1 (pyrimidine) / N9 (purine) to the sugar C1' that the backbone tube
// runs through. This is what makes each base read as connected to the chain
// instead of floating beside it (mol* draws the same N1/N9→trace cylinder).
function emitGlycosidicLink(quads, a, b, color, meta = null) {
    const d = norm(sub(b, a));
    if (!d) return;
    const [u, v] = perpBasis(d);
    const r = 0.28, sides = 6;
    const ringA = [], ringB = [];
    for (let k = 0; k < sides; k++) {
        const t = (k / sides) * 2 * Math.PI;
        const off = add(mul(u, Math.cos(t) * r), mul(v, Math.sin(t) * r));
        ringA.push(add(a, off));
        ringB.push(add(b, off));
    }
    for (let k = 0; k < sides; k++) {
        const k2 = (k + 1) % sides;
        quads.push({ pts: [ringA[k], ringA[k2], ringB[k2], ringB[k]], color, ...meta });
    }
}

// Orthogonalise d against t: normalize(cross(cross(t, d), t)).
function orthogonalize(t, d) {
    const c = cross(t, d);
    return norm(cross(c, t));
}

// Cross-section frames via rotation-minimizing (parallel-transport) transport:
// the first normal is anchored by orthogonalising the entry tangent against the
// entry chord, then every subsequent normal is the previous one carried along
// by the minimal rotation between successive tangents. A light Laplacian pass
// polishes interior normals. Returns one {u, v, tan} per station: u = normal
// (the band-width direction), v = binormal = cross(tan, u).
function smoothFrames(tans, pts) {
    const n = tans.length;
    const frames = [];
    if (!n) return frames;

    const tansN = [];
    for (let i = 0; i < n; i++) {
        tansN.push(norm(tans[i]) || (i > 0 ? tansN[i - 1] : [1, 0, 0]));
    }

    // Entry chord direction (seeds the first normal).
    const chord0 = (n > 1 && norm(sub(pts[1], pts[0]))) || tansN[0];

    let firstN = orthogonalize(tansN[0], chord0) || perpBasis(tansN[0])[0];

    // Rotation-minimizing frames: seed the first normal from the entry chord,
    // then parallel-transport it along the trace with the minimal rotation
    // carrying each tangent to the next (Rodrigues). A rotation-minimizing
    // frame adds no twist of its own, so the swept band follows the curve
    // without wrinkling. (The previous scheme slerped every station toward
    // the run's last normal; on a tight coil that pull precessed the normal
    // faster than the curve turns — |dU| swinging 3°..43° per station — and
    // crumpled the band into visible folds.)
    let u = firstN;
    for (let i = 0; i < n; i++) {
        const tan = tansN[i];
        if (i > 0) {
            const t0 = tansN[i - 1];
            const axis = cross(t0, tan);
            const al = Math.hypot(axis[0], axis[1], axis[2]);
            if (al > 1e-9) {
                const a = mul(axis, 1 / al);
                const ang = Math.atan2(al, dot(t0, tan));
                const cs = Math.cos(ang), sn = Math.sin(ang);
                u = add(add(mul(u, cs), mul(cross(a, u), sn)),
                        mul(a, dot(a, u) * (1 - cs)));
            }
            u = orthogonalize(tan, u) || u;
        }
        frames.push({ tan, u });
    }

    // Laplacian pass: interior normal = (prev + next + cur) / 3, then
    // re-orthogonalise against the tangent.
    for (let i = 1; i < n - 1; i++) {
        const avg = mul(add(add(frames[i - 1].u, frames[i + 1].u), frames[i].u), 1 / 3);
        const tan = frames[i].tan;
        frames[i].u = norm(sub(avg, mul(tan, dot(avg, tan)))) || frames[i].u;
    }

    for (const f of frames) {
        f.v = norm(cross(f.tan, f.u)) || perpBasis(f.tan)[1];
    }
    return frames;
}

/**
 * Build the cartoon ribbon as world-space quads.
 * @param {Array<{label:string, cart:number[], chain?:string,
 *                resSeq?:number, ss?:string}>} atoms
 * @returns {Array<Array<number[]>>} quads: [[x,y,z] × 4]
 */
export function buildRibbon(atoms, style = {}) {
    // 1. backbone: first CA atom per residue, grouped per chain *and copy*
    //    (symmetry op + lattice translation, `symTag`). Supercell / symmetry
    //    replicas share chain + resSeq; grouping by chain alone would collapse
    //    every replica onto the first one's backbone trace.
    const chains = new Map();
    for (const a of atoms) {
        if ((a.label || '') !== 'CA' || !a.cart) continue;
        const ch = a.chain || '';
        const gk = ch + '|' + (a.symTag || 0);
        let list = chains.get(gk);
        if (!list) chains.set(gk, list = []);
        if (!list.some(r => r.resSeq === (a.resSeq || 0))) {
            list.push({ resSeq: a.resSeq || 0, pos: a.cart, ss: a.ss || 'c', b: a.b || 0 });
        }
    }

    const quads = [];
    // Palette index per distinct chain name — replicas of one chain share a
    // colour; the per-copy group key keeps their geometry separate.
    const chainIdxOf = new Map();
    let chainIdx = 0;
    for (const [gk, list] of chains) {
        const bar = gk.indexOf('|');
        const ch = gk.slice(0, bar);
        const copy = +gk.slice(bar + 1);
        let ci = chainIdxOf.get(ch);
        if (ci === undefined) chainIdxOf.set(ch, ci = ++chainIdx);
        if (list.length < 2) continue;
        list.sort((p, q) => p.resSeq - q.resSeq);
        const n = list.length;

        // Light Laplacian smoothing (two passes, λ = 0.4) rounds hairpin
        // kinks in the CA trace; chain gaps are never smoothed across.
        // Helix nodes (and their immediate neighbours) are exempt: a
        // Laplacian pass attenuates a tight coil hardest — the ~100°+
        // per-residue turn is the fastest signal on the trace — and two
        // passes collapse a 2.2 Å coil radius below 1 Å. The wide helix
        // band would then sweep through the coil axis and fold over the
        // neighbouring turns (visible wrinkles / creases). Loops and
        // strands are low-frequency and unaffected either way.
        if (style.cartoonStyle !== 'angular') for (let pass = 0; pass < 2; pass++) {
            const smoothed = list.map((r, i) => {
                const prev = list[i - 1], next = list[i + 1];
                if (!prev || !next) return r.pos;
                if (Math.abs(r.resSeq - prev.resSeq) > MAX_STEP ||
                    Math.abs(next.resSeq - r.resSeq) > MAX_STEP) return r.pos;
                if (r.ss === 'h' || prev.ss === 'h' || next.ss === 'h') return r.pos;
                const mid = mul(add(prev.pos, next.pos), 0.5);
                return add(r.pos, mul(sub(mid, r.pos), 0.4));
            });
            list.forEach((r, i) => { r.pos = smoothed[i]; });
        }

        // 2. node tangents (central differences).
        const nodes = [];
        for (let i = 0; i < n; i++) {
            const prev = i > 0 ? list[i - 1].pos : null;
            const next = i + 1 < n ? list[i + 1].pos : null;
            let d = null;
            if (prev && next) d = norm(sub(next, prev));
            else if (next) d = norm(sub(next, list[i].pos));
            else if (prev) d = norm(sub(list[i].pos, prev));
            if (d) nodes.push({ p: list[i].pos, ss: list[i].ss, res: list[i].resSeq, d, b: list[i].b || 0 });
        }
        if (nodes.length < 2) continue;
        const m = nodes.length;

        // 'putty' (b factor putty): the tube radius follows the B factor,
        // interpolating between 0.5× and 2× the base radius along the chain.
        let bmax = 0;
        for (const nd of nodes) bmax = Math.max(bmax, nd.b || 0);
        const putty = style.cartoonStyle === 'putty' && bmax > 0;
        const bScale = (b) => (putty ? 0.5 + 1.5 * ((b || 0) / bmax) : 1);

        // 3. station walk: tube segments carry SUB spline stations (the node
        //    at the segment start is already covered by the previous
        //    segment), strand and transition segments carry node
        //    cross-sections. `emitted` tracks the last node index that has
        //    a station so nodes are never duplicated. Each station also
        //    carries its position along the chain (0..1) and secondary
        //    structure, which drive the ribbon colour scheme.
        const mode = style.ribbonColorMode || 'rainbow';
        const xsec = XSEC[style.cartoonStyle] || XSEC.cartoon;
        // Global cartoon thickness multiplier (style.cartoonScale): scales the
        // cross-section semi-axes / flat half-widths. Arrowheads derive from
        // the scaled half-width, so they scale along with the band.
        const scale = style.cartoonScale ?? 1;
        // Per-element size multipliers (style.helixScale / strandScale /
        // loopScale): fine-tune each secondary-structure element on top of
        // the global thickness. Arrowheads derive from the scaled strand
        // half-width, so they follow strandScale automatically.
        const ssScale = {
            h: style.helixScale ?? 1,
            e: style.strandScale ?? 1,
            c: style.loopScale ?? 1,
        };
        const colorFor = (ss, frac) => {
            if (mode === 'uniform') return style.ribbonColor || '#a6a6a6';
            // ci is 1-based per distinct chain name.
            if (mode === 'chain') {
                const pal = PALETTES[style.chainPalette];
                return pal ? pal[(ci - 1) % pal.length]
                           : PROTEIN_PALETTE[(ci - 1) % PROTEIN_PALETTE.length];
            }
            if (mode === 'ss') return SS_COLORS[ss] || SS_COLORS.c;
            return hslToHex((1 - frac) * 240, 0.9, 0.5);   // blue → red
        };
        const stations = [];
        let emitted = -1;   // node index the last station sits on
        const pushNode = (i) => {
            const nd = nodes[i];
            const xs = xsec[nd.ss] || xsec.c;
            const k = scale * (ssScale[nd.ss] ?? 1) * bScale(nd.b);
            stations.push({
                p: nd.p, tan: nd.d, ss: nd.ss, frac: i / (m - 1), res: nd.res,
                rx: xs.rx === undefined ? undefined : xs.rx * k,
                ry: xs.ry === undefined ? undefined : xs.ry * k,
                flat: xs.flat === undefined ? undefined : xs.flat * k,
            });
            emitted = i;
        };
        for (let i = 0; i + 1 < m; i++) {
            const gap = Math.abs(nodes[i + 1].res - nodes[i].res) > MAX_STEP;
            const s0 = nodes[i].ss, s1 = nodes[i + 1].ss;
            const xs0 = xsec[s0] || xsec.c, xs1 = xsec[s1] || xsec.c;
            const tube0 = xs0.rx !== undefined, tube1 = xs1.rx !== undefined;
            // Spline only within a uniform run: same cross-section kind and
            // same secondary structure (ss changes need node stations for
            // bridges and arrowheads). Helix segments use the stiffer
            // mol* HelixTension so coils keep their shape.
            if (!gap && tube0 === tube1 && s0 === s1) {
                const tension = s0 === 'h' ? TENSION_HELIX : TENSION_STD;
                const p0 = nodes[i - 1] ? nodes[i - 1].p : nodes[i].p;
                const p3 = nodes[i + 2] ? nodes[i + 2].p : nodes[i + 1].p;
                // node i already has a station if the previous segment
                // ended on it; otherwise start the spline at the node.
                // The run is uniform (s0 === s1), so one per-element
                // multiplier applies to the whole interpolated section.
                const b0 = nodes[i].b || 0, b1 = nodes[i + 1].b || 0;
                const k = scale * (ssScale[s0] ?? 1);
                for (let j = (emitted === i ? 1 : 0); j <= SUB; j++) {
                    const t = j / SUB;
                    const kk = k * bScale(b0 + (b1 - b0) * t);
                    stations.push({
                        p: splinePoint(p0, nodes[i].p, nodes[i + 1].p, p3, t, tension),
                        tan: splineTangent(p0, nodes[i].p, nodes[i + 1].p, p3, t, tension),
                        // Interpolated cross-sections carry the same global
                        // thickness and per-element multipliers as the node
                        // stations.
                        rx: tube0 ? (xs0.rx + (xs1.rx - xs0.rx) * t) * kk : undefined,
                        ry: tube0 ? (xs0.ry + (xs1.ry - xs0.ry) * t) * kk : undefined,
                        flat: tube0 ? undefined : (xs0.flat + (xs1.flat - xs0.flat) * t) * kk,
                        ss: s0,
                        frac: (i + t) / (m - 1),
                        res: nodes[i].res + (nodes[i + 1].res - nodes[i].res) * t,
                    });
                }
                emitted = i + 1;
            } else {
                if (emitted !== i) pushNode(i);
            }
        }
        if (emitted !== m - 1) pushNode(m - 1);

        // Chain breaks: a station whose predecessor is more than MAX_STEP
        // residues away starts a new piece — no quads or frames may span it.
        for (let si = 1; si < stations.length; si++) {
            if (stations[si].res - stations[si - 1].res > MAX_STEP) {
                stations[si].brk = true;
            }
        }

        // 4. mol* normal frames, one per secondary-structure run (runs also
        //    break at chain gaps), then cross-sections and quads between
        //    consecutive stations.
        const frames = new Array(stations.length);
        let runStart = 0;
        for (let si = 1; si <= stations.length; si++) {
            const brk = si === stations.length ||
                stations[si].ss !== stations[runStart].ss || stations[si].brk;
            if (brk) {
                const run = stations.slice(runStart, si);
                const rf = smoothFrames(run.map(s => s.tan), run.map(s => s.p));
                for (let k = 0; k < rf.length; k++) frames[runStart + k] = rf[k];
                runStart = si;
            }
        }
        // 'spring': helix stations ride a coil around the backbone trace —
        // ~100° per residue (an α-helix turn is 3.6 residues) at ~1 Å radius —
        // so the helix reads as a spring while loops stay a plain tube.
        if (style.cartoonStyle === 'spring') {
            const R = 1.0 * (style.cartoonScale ?? 1);
            for (let si = 0; si < stations.length; si++) {
                const st = stations[si];
                if (st.ss !== 'h') continue;
                const f = frames[si];
                const th = st.res * (100 * Math.PI / 180);
                st.p = add(st.p, add(mul(f.u, Math.cos(th) * R), mul(f.v, Math.sin(th) * R)));
            }
        }

        let prev = null;     // cross-section of the previous station
        let prevSt = null;   // station the previous cross-section sits on
        for (let si = 0; si < stations.length; si++) {
            const st = stations[si];
            const { u, v, tan } = frames[si];

            const cur = st.flat !== undefined
                ? { a: add(st.p, mul(u, st.flat)), b: sub(st.p, mul(u, st.flat)) }
                : { ring: ringPoints(st.p, u, v, st.rx, st.ry) };

            if (prev && !st.brk) {
                // One colour per quad, from the secondary structure and the
                // position along the chain of the segment it spans.
                const color = colorFor(
                    prevSt.ss || 'c', (prevSt.frac + st.frac) / 2);
                // Residue identity of the segment's start station, so a ray
                // hit on the merged ribbon mesh can be mapped back to the
                // residue (fragment selection). Spline stations interpolate
                // `res`; rounding lands on the residue the segment leaves.
                const meta = { chain: ch, res: Math.round(prevSt.res), sym: copy };
                if (prev.ring && cur.ring) {
                    for (let q = 0; q < SIDES; q++) {
                        const q2 = (q + 1) % SIDES;
                        quads.push({
                            pts: [prev.ring[q], prev.ring[q2], cur.ring[q2], cur.ring[q]],
                            color, ...meta,
                        });
                    }
                } else if (prev.ring && cur.a) {
                    // tube → strand bridge: the ring's ±u diameter (ring[0],
                    // ring[SIDES/2]) maps onto the flat band's ±u edges. The
                    // quad must wind *around* (prev.a, prev.b, cur.b, cur.a);
                    // [prev.a, prev.b, cur.a, cur.b] would cross its own
                    // diagonals and collapse to a zero-area bowtie.
                    quads.push({
                        pts: [prev.ring[0], prev.ring[SIDES / 2], cur.b, cur.a],
                        color, ...meta,
                    });
                } else if (prev.a && cur.ring) {
                    quads.push({
                        pts: [prev.a, prev.b, cur.ring[SIDES / 2], cur.ring[0]],
                        color, ...meta,
                    });
                } else {
                    // Flat band: wind around the strip, not across it.
                    quads.push({ pts: [prev.a, prev.b, cur.b, cur.a], color, ...meta });
                }
            }
            prev = cur;
            prevSt = st;

            // Beta strands end in a flat arrowhead pointing along the trace,
            // in mol* proportions: wings flare to 1.8× the band half-width
            // and the tip runs 2.2× that distance forward (mol* tapers the
            // sheet height to a point over an arrowFactor-1.5 overhang).
            // `half` is the ribbon half-width for flat stations, the ring
            // half-width for tube stations (carty), where cur.a is absent.
            const next = stations[si + 1];
            if (xsec.arrow && st.ss === 'e' && (!next || next.ss !== 'e') && !st.brk) {
                const half = cur.a ? sub(cur.a, st.p) : sub(cur.ring[0], st.p);
                const tip = add(st.p, mul(tan, 2.2 * Math.hypot(...half)));
                const wc = mul(half, 1.8);
                quads.push({
                    pts: [add(st.p, wc), sub(st.p, wc), tip, tip],
                    color: colorFor('e', st.frac),
                    chain: ch, res: Math.round(st.res), sym: copy,
                });
            }
        }
    }
    return quads;
}

/**
 * Build the nucleic-acid cartoon (DNA/RNA) as world-space quads: a smooth
 * backbone tube along the phosphate trace plus one flat plate per base,
 * matching the RCSB/mol* cartoon look for nucleic acids.
 * @param {Array<{label:string, cart:number[], chain?:string, resName?:string,
 *                resSeq?:number}>} atoms
 * @returns {Array<{pts:number[][], color:string}>} quads
 */
export function buildNucleic(atoms, style = {}) {
    const mode = style.ribbonColorMode || 'rainbow';
    // Global cartoon thickness multiplier × the nucleic-acid tube multiplier
    // (style.dnaScale) — scales the backbone tube radius (base plates keep
    // their atom-derived sizes).
    const scale = (style.cartoonScale ?? 1) * (style.dnaScale ?? 1);
    const colorFor = (chainIdx, frac) => {
        if (mode === 'uniform') return style.ribbonColor || '#a6a6a6';
        // chainIdx is 1-based (pre-incremented per chain).
        if (mode === 'chain') {
            const pal = PALETTES[style.chainPalette];
            return pal ? pal[(chainIdx - 1) % pal.length]
                       : NUCLEIC_PALETTE[(chainIdx - 1) % NUCLEIC_PALETTE.length];
        }
        if (mode === 'ss') return SS_COLORS.c;
        return hslToHex((1 - frac) * 240, 0.9, 0.5);
    };

    // Group nucleotide atoms per chain *copy* → per residue (replicas of one
    // chain share chain + resSeq; see buildRibbon for why the copy matters).
    const chains = new Map();
    for (const a of atoms) {
        if (!a.cart || !NUC_RESIDUES.has((a.resName || '').toUpperCase())) continue;
        const ch = a.chain || '';
        const gk = ch + '|' + (a.symTag || 0);
        if (!chains.has(gk)) chains.set(gk, new Map());
        const res = chains.get(gk);
        const key = a.resSeq || 0;
        if (!res.has(key)) res.set(key, []);
        res.get(key).push(a);
    }

    const quads = [];
    const chainIdxOf = new Map();
    let chainIdx = 0;
    for (const [gk, res] of chains) {
        const bar = gk.indexOf('|');
        const ch = gk.slice(0, bar);
        const copy = +gk.slice(bar + 1);
        let ci = chainIdxOf.get(ch);
        if (ci === undefined) chainIdxOf.set(ch, ci = ++chainIdx);
        const keys = [...res.keys()].sort((p, q) => p - q);

        // Backbone: spline through the phosphorus trace (C4' fallback),
        // swept as a round tube like the protein loops.
        const pts = [];
        for (const k of keys) {
            const list = res.get(k);
            // Trace through the sugar C1' rather than the phosphate: the base
            // ring hangs off C1', so a tube on the sugar trace sits right
            // against the bases and the rungs read as connected to the chain.
            const p = list.find(a => a.label === "C1'") ||
                list.find(a => a.label === "C4'") ||
                list.find(a => a.label === 'P');
            if (p) pts.push({ pos: p.cart, seq: k });
        }
        if (pts.length >= 2) {
            // Split the trace at missing-nucleotide gaps: the tube is built
            // piecewise so no quad spans a chain break.
            const pieces = [[]];
            for (let i = 0; i < pts.length; i++) {
                if (i > 0 && pts[i].seq - pts[i - 1].seq > MAX_STEP) {
                    pieces.push([]);
                }
                pieces[pieces.length - 1].push(pts[i]);
            }
            for (const piece of pieces) {
                if (piece.length < 2) continue;
                const nodes = piece.map((pt, i) => {
                    const prev = piece[i - 1], next = piece[i + 1];
                    let d = null;
                    if (prev && next) d = norm(sub(next.pos, prev.pos));
                    else if (next) d = norm(sub(next.pos, pt.pos));
                    else if (prev) d = norm(sub(pt.pos, prev.pos));
                    return { p: pt.pos, d: d || [1, 0, 0] };
                });
                const m = nodes.length;
                const stations = [];
                for (let i = 0; i + 1 < m; i++) {
                    const p0 = nodes[i - 1] ? nodes[i - 1].p : nodes[i].p;
                    const p3 = nodes[i + 2] ? nodes[i + 2].p : nodes[i + 1].p;
                    for (let j = (i === 0 ? 0 : 1); j <= SUB; j++) {
                        const t = j / SUB;
                        stations.push({
                            p: splinePoint(p0, nodes[i].p, nodes[i + 1].p, p3, t, TENSION_STD),
                            tan: splineTangent(p0, nodes[i].p, nodes[i + 1].p, p3, t, TENSION_STD),
                            frac: (i + t) / (m - 1),
                            seq: piece[i].seq,   // residue the station segment leaves
                        });
                    }
                }
                const frames = smoothFrames(stations.map(s => s.tan),
                    stations.map(s => s.p));
                let prevRing = null, prevFrac = 0, prevSeq = 0;
                for (let si = 0; si < stations.length; si++) {
                    const st = stations[si];
                    const { u, v } = frames[si];
                    const ring = ringPoints(st.p, u, v, DNA_TUBE_R * scale, DNA_TUBE_R * scale);
                    if (prevRing) {
                        const color = colorFor(ci, (prevFrac + st.frac) / 2);
                        const meta = { chain: ch, res: prevSeq, sym: copy };
                        for (let q = 0; q < SIDES; q++) {
                            const q2 = (q + 1) % SIDES;
                            quads.push({
                                pts: [prevRing[q], prevRing[q2], ring[q2], ring[q]],
                                color, ...meta,
                            });
                        }
                    }
                    prevRing = ring;
                    prevFrac = st.frac;
                    prevSeq = st.seq;
                }
            }
        }

        // Bases: flat ring plates built from the actual base-ring atoms (the
        // mol* nucleotide-ring technique). Pyrimidines (C/T/U) → a hexagon
        // through N1-C2-N3-C4-C5-C6; purines (A/G) → the fused 5+6 ring
        // system. Each plate is tied back to the backbone tube with a short
        // glycosidic connector from N1 (pyrimidine) / N9 (purine) to the sugar
        // C1', so bases read as part of the chain instead of floating.
        for (let i = 0; i < keys.length; i++) {
            const list = res.get(keys[i]);
            const byLabel = new Map();
            for (const a of list) byLabel.set(a.label, a);
            const at = (name) => {
                const a = byLabel.get(name);
                return a ? a.cart : null;
            };
            const color = colorFor(ci, i / Math.max(1, keys.length - 1));
            const meta = { chain: ch, res: keys[i], sym: copy };

            const N1 = at('N1'), C2 = at('C2'), N3 = at('N3'), C4 = at('C4'),
                C5 = at('C5'), C6 = at('C6'), N7 = at('N7'), C8 = at('C8'),
                N9 = at('N9');
            let rings = null, attach = null;
            if (N1 && C2 && N3 && C4 && C5 && C6 && N7 && C8 && N9) {
                // Purine: fused 6-ring + 5-ring sharing the C4-C5 edge.
                rings = [[N1, C2, N3, C4, C5, C6], [C4, N9, C8, N7, C5]];
                attach = N9;
            } else if (N1 && C2 && N3 && C4 && C5 && C6) {
                // Pyrimidine: single hexagon.
                rings = [[N1, C2, N3, C4, C5, C6]];
                attach = N1;
            }

            const c1 = at("C1'");
            if (rings) {
                for (const ring of rings) emitRingPlate(quads, ring, color, meta);
                if (c1 && attach) emitGlycosidicLink(quads, attach, c1, color, meta);
                continue;
            }

            // Fallback for modified / disordered residues: a hexagonal plate
            // through the base-atom centroid, still tied back to C1'.
            const base = list.filter(a => !SUGAR_BACKBONE.has(a.label) &&
                a.label !== "C1'");
            if (base.length < 3) continue;
            const centroid = [0, 0, 0];
            for (const a of base) {
                centroid[0] += a.cart[0] / base.length;
                centroid[1] += a.cart[1] / base.length;
                centroid[2] += a.cart[2] / base.length;
            }
            const nrm = norm(cross(sub(base[1].cart, base[0].cart),
                sub(base[2].cart, base[0].cart)));
            if (!nrm) continue;
            const [u, v] = perpBasis(nrm);
            const hex = [];
            for (let k = 0; k < 6; k++) {
                const t = (k / 6) * 2 * Math.PI;
                hex.push(add(centroid,
                    add(mul(u, Math.cos(t) * 1.4), mul(v, Math.sin(t) * 1.4))));
            }
            emitRingPlate(quads, hex, color, meta);
            if (c1) {
                // Tie the nearest base atom back to the sugar.
                let nearest = base[0], nd = Infinity;
                for (const a of base) {
                    const d = Math.hypot(a.cart[0] - c1[0], a.cart[1] - c1[1],
                        a.cart[2] - c1[2]);
                    if (d < nd) { nd = d; nearest = a; }
                }
                emitGlycosidicLink(quads, nearest.cart, c1, color, meta);
            }
        }
    }
    return quads;
}