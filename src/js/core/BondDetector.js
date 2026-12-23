// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Covalent bond detection by interatomic distance, using a uniform spatial
// grid so cost is O(N) instead of O(N^2). Works in Cartesian Å.
//
// A bond exists when d(A,B) < rCov(A) + rCov(B) + tolerance.
// Optionally the search includes periodic lattice images so molecules stay
// connected across unit-cell boundaries.

import { ElementData } from './ElementData.js';

const DEFAULT_TOLERANCE = 0.45;   // Å added to the sum of covalent radii
const MAX_BONDS_PER_ATOM = 8;     // valence sanity cap (closest wins)

// Elements treated as "non-metal" for distance-mode bond thresholds
// (same list as WebXTL).
const NON_METALS = new Set([
    'H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl', 'Br', 'I', 'B', 'Si',
    'He', 'Ne', 'Ar', 'Kr', 'Xe',
]);

export class BondDetector {
    /**
     * @param {Array<{element:string,x:number,y:number,z:number}>} atoms Cartesian coords
     * @param {Object} options
     * @param {number} options.tolerance      extra Å on the covalent sum
     * @param {string} options.mode           'covalent' (radii sum + tolerance)
     *                                        or 'distance' (WebXTL-style fixed
     *                                        thresholds, H-H excluded)
     * @param {number} options.metalThreshold     distance-mode limit, Å (2.5)
     * @param {number} options.nonMetalThreshold  distance-mode limit, Å (1.9)
     * @param {Crystal|null} options.crystal  when given, periodic images are considered
     * @param {boolean} options.periodic      include lattice-image bonds (default: auto)
     */
    static detect(atoms, options = {}) {
        const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
        const mode = options.mode || 'covalent';
        const metalT = options.metalThreshold ?? 2.5;
        const nonMetalT = options.nonMetalThreshold ?? 1.9;
        const MIN_D2 = 0.16; // 0.4 Å — never bond absurdly close atoms
        const n = atoms.length;
        if (n < 2) return [];

        const radii = new Float64Array(n);
        const isMetal = new Uint8Array(n);
        let maxR = 0;
        for (let i = 0; i < n; i++) {
            radii[i] = ElementData.covalent(atoms[i].element);
            if (radii[i] > maxR) maxR = radii[i];
            isMetal[i] = NON_METALS.has(atoms[i].element) ? 0 : 1;
        }
        const cutoff = mode === 'distance'
            ? Math.max(metalT, nonMetalT)
            : 2 * maxR + tolerance;               // max possible bond length
        const cellSize = Math.max(cutoff, 1e-3);

        // --- spatial hash -------------------------------------------------
        const grid = new Map();
        const keyOf = (ix, iy, iz) => ix * 73856093 ^ iy * 19349663 ^ iz * 83492791;

        for (let i = 0; i < n; i++) {
            const a = atoms[i];
            const ix = Math.floor(a.x / cellSize);
            const iy = Math.floor(a.y / cellSize);
            const iz = Math.floor(a.z / cellSize);
            const k = keyOf(ix, iy, iz);
            let bucket = grid.get(k);
            if (!bucket) { bucket = []; grid.set(k, bucket); }
            bucket.push(i);
        }

        // --- periodic images (optional) ------------------------------------
        // Lattice shifts (in fractional units) to test for each neighbour.
        let shifts = null;
        const crystal = options.crystal;
        const usePeriodic = options.periodic ?? (crystal != null);
        if (usePeriodic && crystal && n <= 60000) {
            shifts = [];
            for (let i = -1; i <= 1; i++)
                for (let j = -1; j <= 1; j++)
                    for (let k = -1; k <= 1; k++)
                        if (i || j || k) shifts.push(crystal.latticeVector(i, j, k));
        }

        // --- neighbour search ----------------------------------------------
        // Collect candidate pairs with distances; keep the closest per atom.
        const bondsByAtom = new Map(); // atom index -> [{other, d2}]

        const consider = (i, j, dx, dy, dz) => {
            const d2 = dx * dx + dy * dy + dz * dz;
            let lim;
            if (mode === 'distance') {
                // WebXTL convention: fixed thresholds, no H-H bonds.
                if (atoms[i].element === 'H' && atoms[j].element === 'H') return;
                lim = (isMetal[i] || isMetal[j]) ? metalT : nonMetalT;
            } else {
                lim = radii[i] + radii[j] + tolerance;
            }
            // `!(d2 < lim*lim)` also rejects NaN.
            if (!(d2 < lim * lim) || d2 < MIN_D2) return;

            let list = bondsByAtom.get(i);
            if (!list) { list = []; bondsByAtom.set(i, list); }
            list.push({ other: j, d2 });
            if (j !== i) {
                let listJ = bondsByAtom.get(j);
                if (!listJ) { listJ = []; bondsByAtom.set(j, listJ); }
                listJ.push({ other: i, d2 });
            }
        };

        for (let i = 0; i < n; i++) {
            const a = atoms[i];
            const ix = Math.floor(a.x / cellSize);
            const iy = Math.floor(a.y / cellSize);
            const iz = Math.floor(a.z / cellSize);

            for (let dx = -1; dx <= 1; dx++)
                for (let dy = -1; dy <= 1; dy++)
                    for (let dz = -1; dz <= 1; dz++) {
                        const bucket = grid.get(keyOf(ix + dx, iy + dy, iz + dz));
                        if (!bucket) continue;
                        for (const j of bucket) {
                            if (j <= i) continue;
                            const b = atoms[j];
                            consider(i, j, a.x - b.x, a.y - b.y, a.z - b.z);
                            // periodic image bonds (only when not already bonded
                            // in the primary cell — the primary check above ran)
                            if (shifts) {
                                for (const s of shifts) {
                                    consider(i, j,
                                        a.x - (b.x + s[0]),
                                        a.y - (b.y + s[1]),
                                        a.z - (b.z + s[2]));
                                }
                            }
                        }
                    }
        }

        // Self-image bonds (atom bonded to its own periodic image, e.g. 1-D
        // chains in small cells) — checked separately since pairs use j > i.
        if (shifts) {
            for (let i = 0; i < n; i++) {
                const a = atoms[i];
                for (const s of shifts) {
                    const dx = a.x + s[0], dy = a.y + s[1], dz = a.z + s[2];
                    const d2 = dx * dx + dy * dy + dz * dz;
                    const lim = 2 * radii[i] + tolerance;
                    if (d2 < lim * lim && d2 > 1e-6) {
                        let list = bondsByAtom.get(i);
                        if (!list) { list = []; bondsByAtom.set(i, list); }
                        list.push({ other: i, d2 });
                    }
                }
            }
        }

        // --- keep closest MAX_BONDS_PER_ATOM per atom, dedupe --------------
        const seen = new Set();
        const bonds = [];
        for (const [i, list] of bondsByAtom) {
            list.sort((p, q) => p.d2 - q.d2);
            let count = 0;
            for (const { other: j } of list) {
                if (count >= MAX_BONDS_PER_ATOM) break;
                if (j === i) continue; // self-image bonds handled elsewhere
                const key = i < j ? i * n + j : j * n + i;
                if (seen.has(key)) continue;
                seen.add(key);
                bonds.push({ a: i, b: j });
                count++;
            }
        }
        return bonds;
    }
}
