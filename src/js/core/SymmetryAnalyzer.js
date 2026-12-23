// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// SymmetryAnalyzer: derives the symmetry *elements* (rotation / screw axes,
// inversion centres, mirror / glide planes) of a set of symmetry operations,
// for drawing them like WebXTL does.
//
// Operates on plain arrays — no three.js dependency — so the SVG pipeline can
// use it too. Input operations are SymOp instances (flat row-major 3x3 `m`
// plus translation `c`), i.e. x' = W·x + w.

function det3(m) {
    return m[0] * (m[4] * m[8] - m[5] * m[7]) -
           m[1] * (m[3] * m[8] - m[5] * m[6]) +
           m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

function wrap1(v) {
    v = v - Math.floor(v);
    return Math.abs(v - 1) < 1e-5 ? 0 : v;
}

// Candidate fractional directions covering the standard settings; the first
// one satisfying W·v = λ·v is returned (normalised).
const AXIS_CANDIDATES = [
    [1, 0, 0], [0, 1, 0], [0, 0, 1],
    [1, 1, 0], [1, -1, 0], [0, 1, 1], [0, 1, -1],
    [1, 0, 1], [1, 0, -1], [1, 1, 1],
];

function findEigenvector(m, lambda) {
    for (const v of AXIS_CANDIDATES) {
        const res = [
            m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
            m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
        ];
        const ok = res.every((r, i) => Math.abs(r - lambda * v[i]) < 1e-5);
        if (ok) {
            const n = Math.hypot(v[0], v[1], v[2]);
            return [v[0] / n, v[1] / n, v[2] / n];
        }
    }
    return null;
}

// Fixed point of the operation transverse to the axis (solve (I−W)x⊥ = w⊥).
function findAxisPosition(m, w, axis) {
    const pos = [0, 0, 0];
    if (Math.abs(axis[2]) > 0.9) {           // axis ∥ z: solve x, y
        const A = 1 - m[0], B = -m[1], C = w[0];
        const D = -m[3], E = 1 - m[4], F = w[1];
        const d = A * E - B * D;
        if (Math.abs(d) > 1e-5) { pos[0] = (C * E - B * F) / d; pos[1] = (A * F - C * D) / d; }
    } else if (Math.abs(axis[1]) > 0.9) {    // axis ∥ y: solve x, z
        const A = 1 - m[0], B = -m[2], C = w[0];
        const D = -m[6], E = 1 - m[8], F = w[2];
        const d = A * E - B * D;
        if (Math.abs(d) > 1e-5) { pos[0] = (C * E - B * F) / d; pos[2] = (A * F - C * D) / d; }
    } else if (Math.abs(axis[0]) > 0.9) {    // axis ∥ x: solve y, z
        const A = 1 - m[4], B = -m[5], C = w[1];
        const D = -m[7], E = 1 - m[8], F = w[2];
        const d = A * E - B * D;
        if (Math.abs(d) > 1e-5) { pos[1] = (C * E - B * F) / d; pos[2] = (A * F - C * D) / d; }
    }
    return [wrap1(pos[0]), wrap1(pos[1]), wrap1(pos[2])];
}

// Translation component of the operation along the axis (screw part).
function getScrewComponent(w, axis) {
    let t = dot3(w, axis);
    t = t - Math.floor(t);
    if (Math.abs(t - 1) < 1e-5) t = 0;
    return Math.abs(t) > 1e-5 ? t : 0;
}

// Human-readable axis label, e.g. "2", "2_1", "3_2", "6_5".
export function axisLabel(order, screw) {
    if (!screw) return `${order}`;
    const check = (num, den) => Math.abs(screw - num / den) < 0.01;
    const table = {
        2: [[1, 2]],
        3: [[1, 3], [2, 3]],
        4: [[1, 4], [2, 4], [3, 4]],
        6: [[1, 6], [2, 6], [3, 6], [4, 6], [5, 6]],
    };
    for (const [num, den] of table[order] || [])
        if (check(num, den)) return `${order}_${num}`;
    return `${order}(${screw.toFixed(2)})`;
}

export class SymmetryAnalyzer {
    /**
     * @param {SymOp[]} ops symmetry operations
     * @returns {Array} elements:
     *   { type: 'inversion', pos }
     *   { type: 'rotation', order, axis, pos, screw }
     *   { type: 'plane', normal, constant, label }
     */
    static analyze(ops) {
        const elements = [];

        for (const op of ops) {
            const m = op.m, w = op.c;
            const trace = m[0] + m[4] + m[8];
            const det = det3(m);

            if (trace === 3 && det === 1) continue;             // identity

            if (trace === -3 && det === -1) {                   // inversion centre
                elements.push({
                    type: 'inversion',
                    pos: [wrap1(w[0] / 2), wrap1(w[1] / 2), wrap1(w[2] / 2)],
                });
                continue;
            }

            if (det === 1) {                                    // rotation / screw
                let order = 0;
                if (trace === -1) order = 2;
                else if (trace === 0) order = 3;
                else if (trace === 1) order = 4;
                else if (trace === 2) order = 6;
                if (!order) continue;
                const axis = findEigenvector(m, 1);
                if (!axis) continue;
                elements.push({
                    type: 'rotation',
                    order,
                    axis,
                    pos: findAxisPosition(m, w, axis),
                    screw: getScrewComponent(w, axis),
                });
                continue;
            }

            if (det === -1 && trace === 1) {                    // mirror / glide plane
                const normal = findEigenvector(m, -1);
                if (!normal) continue;
                const C = dot3(normal, w) / 2;

                // Glide vector (translation part transverse to the normal).
                const g = [
                    w[0] - 2 * C * normal[0],
                    w[1] - 2 * C * normal[1],
                    w[2] - 2 * C * normal[2],
                ];
                const z = (v) => Math.abs(v - Math.round(v)) < 1e-5 ? 0 : v;
                const gz = [z(g[0]), z(g[1]), z(g[2])];
                const isZero = (v) => Math.abs(v) < 1e-4;
                const isHalf = (v) => Math.abs(v - 0.5) < 1e-4;
                const isQuarter = (v) => Math.abs(v - 0.25) < 1e-4 || Math.abs(v - 0.75) < 1e-4;

                let label = 'g';
                if (isZero(gz[0]) && isZero(gz[1]) && isZero(gz[2])) label = 'm';
                else if (isHalf(gz[0]) && isZero(gz[1]) && isZero(gz[2])) label = 'a';
                else if (isZero(gz[0]) && isHalf(gz[1]) && isZero(gz[2])) label = 'b';
                else if (isZero(gz[0]) && isZero(gz[1]) && isHalf(gz[2])) label = 'c';
                else if ((isHalf(gz[0]) && isHalf(gz[1])) || (isHalf(gz[0]) && isHalf(gz[2])) || (isHalf(gz[1]) && isHalf(gz[2]))) label = 'n';
                else if (isQuarter(gz[0]) || isQuarter(gz[1]) || isQuarter(gz[2])) label = 'd';

                elements.push({ type: 'plane', normal, constant: C, label });
            }
        }

        return this.filterDuplicates(elements);
    }

    static filterDuplicates(elements) {
        const unique = [];
        for (const el of elements) {
            let exists = false;
            for (const u of unique) {
                if (u.type !== el.type) continue;
                if (el.type === 'plane') {
                    if (Math.abs(dot3(u.normal, el.normal)) > 0.9 &&
                        Math.abs(u.constant - el.constant) < 0.01) { exists = true; break; }
                } else {
                    const d = Math.abs(u.pos[0] - el.pos[0]) +
                              Math.abs(u.pos[1] - el.pos[1]) +
                              Math.abs(u.pos[2] - el.pos[2]);
                    if (d < 0.03 &&
                        (el.type === 'inversion' || Math.abs(dot3(u.axis, el.axis)) > 0.9)) {
                        exists = true; break;
                    }
                }
            }
            if (!exists) unique.push(el);
        }
        return unique;
    }

    /**
     * Polygon of the plane n·x = C inside the unit cube [0,1]³, as fractional
     * points ordered around their centroid. Returns [] when the plane misses.
     */
    static planeCubeIntersection(normal, constant) {
        const corners = [
            [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
            [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
        ];
        const edges = [
            [0, 1], [1, 2], [2, 3], [3, 0],
            [4, 5], [5, 6], [6, 7], [7, 4],
            [0, 4], [1, 5], [2, 6], [3, 7],
        ];
        const pts = [];
        for (const [ia, ib] of edges) {
            const p1 = corners[ia], p2 = corners[ib];
            const d1 = dot3(normal, p1) - constant;
            const d2 = dot3(normal, p2) - constant;
            const denom = dot3(normal, [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]]);
            if (Math.abs(denom) < 1e-9) continue;
            const t = d1 / (d1 - d2);
            if (t <= 1e-6 || t >= 1 - 1e-6) continue;
            pts.push([
                p1[0] + t * (p2[0] - p1[0]),
                p1[1] + t * (p2[1] - p1[1]),
                p1[2] + t * (p2[2] - p1[2]),
            ]);
        }
        // dedupe
        const uniq = [];
        for (const p of pts)
            if (!uniq.some(q => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6))
                uniq.push(p);
        if (uniq.length < 3) return [];

        // order around centroid in the plane
        const cen = [0, 0, 0];
        for (const p of uniq) { cen[0] += p[0] / uniq.length; cen[1] += p[1] / uniq.length; cen[2] += p[2] / uniq.length; }
        let u = [1, 0, 0];
        if (Math.abs(dot3(u, normal)) > 0.9) u = [0, 1, 0];
        // u ← u − (u·n)n, then v = n × u
        const un = dot3(u, normal);
        u = [u[0] - un * normal[0], u[1] - un * normal[1], u[2] - un * normal[2]];
        const ul = Math.hypot(u[0], u[1], u[2]);
        u = [u[0] / ul, u[1] / ul, u[2] / ul];
        const v = [
            normal[1] * u[2] - normal[2] * u[1],
            normal[2] * u[0] - normal[0] * u[2],
            normal[0] * u[1] - normal[1] * u[0],
        ];
        uniq.sort((a, b) => {
            const ang = (p) => Math.atan2(
                dot3([p[0] - cen[0], p[1] - cen[1], p[2] - cen[2]], v),
                dot3([p[0] - cen[0], p[1] - cen[1], p[2] - cen[2]], u));
            return ang(a) - ang(b);
        });
        return uniq;
    }
}