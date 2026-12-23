// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// SceneBuilder: turns a parsed structure + style + camera into a flat list
// of depth-sorted SVG draw items (the "scene").
//
// Pipeline:
//   1. symmetry expansion + supercell replication + dedupe + clipping
//   2. covalent bond detection
//   3. orthographic projection, auto-fit to the viewport
//   4. emit draw items: spheres, split-colour bond halves, thermal
//      ellipsoids, unit-cell edges, labels, axis triad
//
// Painter's algorithm: items are sorted far-to-near; at equal depth sticks
// are drawn before spheres so balls sit on top of the bonds entering them.

import { Crystal } from '../core/Crystal.js';
import { SymOp, parseSymOps, spaceGroupOps } from '../core/SymOps.js';
import { BondDetector } from '../core/BondDetector.js';
import { ElementData, shadeColor, luminance, schemeColor, rainbowColor } from '../core/ElementData.js';
import { buildRibbon, buildNucleic } from './Ribbon.js';
import { eigenSymmetric3x3, PROBABILITY_FACTOR } from '../core/Eigen.js';

export const DEFAULT_STYLE = {
    representation: 'ortep', // ballstick | sticks | wire | spacefill | ortep | ribbon | points
    showHydrogens: true,

    // --- atoms ---------------------------------------------------------------
    radiusMode: 'uniform',     // uniform (WebXTL: one radius, H smaller) | covalent (per-element)
    atomScale: 0.30,           // Å, ball radius in uniform mode (WebXTL default)
    hScale: 0.6,               // hydrogen radius factor (WebXTL default)
    radiusScale: 1.0,          // global multiplier
    colorScheme: 'classic',    // classic (CPK, black C) | cpk (Jmol) | vivid | pastel | mono
    colorMap: null,            // optional { Element: '#rrggbb' } overrides
    depthShade: 0.45,          // 0..1 darkening of distant atoms

    // --- bonds ---------------------------------------------------------------
    bondMode: 'covalent',      // covalent (radii sum) | distance (WebXTL thresholds)
    metalThreshold: 2.5,       // Å, distance mode, metal-containing bonds
    nonMetalThreshold: 1.9,    // Å, distance mode, organic bonds
    bondStyle: 'split',        // split (two-colour halves) | uniform (one colour)
    bondColor: '#888888',      // uniform-mode / ORTEP bond colour
    ribbonColor: '#a6a6a6',    // cartoon (ribbon) uniform colour
    ribbonColorMode: 'rainbow', // rainbow (spectrum) | chain (RCSB-style) | ss | uniform
    cartoonStyle: 'cartoon',   // cartoon | ribbon | carty | trace | angular | cylinders | spring | putty
    chainPalette: 'classic',   // 'classic' | a palette name from Palettes.js (by-chain mode)
    metalEnv: true,            // cartoon: draw metal centres + coordination shell
    cartoonScale: 1.2,         // global cartoon thickness / width multiplier
    helixScale: 1.2,           // alpha-helix coil size multiplier
    strandScale: 1.2,          // beta-strand width multiplier (arrowheads follow)
    loopScale: 1.2,            // loop / coil tube thickness multiplier
    dnaScale: 1.2,             // nucleic-acid backbone tube radius multiplier

    // --- lighting (WebGL viewer only; the SVG pipeline is flat-shaded) ------
    ambientIntensity: 0.45,    // ambient fill
    keyIntensity: 0.55,        // key directional light at (10,10,10)
    fillIntensity: 0.2,        // fill directional light from the opposite side
    spotEnabled: true,         // focused spotlight (on by default)
    spotIntensity: 1.0,
    spotAngle: 35,             // cone half-angle, degrees
    spotPenumbra: 1.0,         // 0 = hard edge, 1 = fully soft
    spotFollowCamera: true,    // ride with the camera; false = fixed world spot
    bondWidth: 0.10,           // Å, stick diameter (WebXTL default radius 0.05)
    symmetryBonds: true,       // draw symmetry-related contacts dashed
    showSymmetry: false,       // draw symmetry elements (axes, centres, planes)

    // --- thermal ellipsoids (ADPs) --------------------------------------------
    showADPs: true,            // thermal ellipsoids (on in every representation)
    ellipsoidScale: 1.2,       // size factor (~1.2 ≈ 50% probability surfaces)
    ellipsoidOpacity: 1.0,     // opaque shells by default (WebXTL / publication style)
    ellipsoidOutline: true,
    ortepStyle: false,          // classical hatched-ellipsoid ORTEP look (3D viewer)
    ringColor: '#e8e8e8',      // ribbon-ring colour on the ellipsoids (near-white)

    // --- labels ---------------------------------------------------------------
    showLabels: 'cif',         // none | element | cif  (cif = deposited atom label)
    labelSize: 11,
    labelColor: '#000000',     // atom-label ink (3D viewer + SVG export)
    labelDistance: 4,          // px gap between an atom's edge and its label
    labelOptimize: false,      // greedy collision-avoiding placement; off = fixed radial offset
    hideHydrogenLabels: false, // skip labels on hydrogen atoms
    hideLabelsOn: 'none',      // none | selected | all — 'all' hides labels here too;
                               // 'selected' is viewer-only (a static export has no selection)

    // --- scene ------------------------------------------------------------------
    showCell: false,             // WebXTL default: off → deposited atoms only
    cellColor: '#404040',
    cellWidth: 1.4,
    showAxes: true,
    supercell: [0, 0, 0],      // [na, nb, nc] neighbouring cells on each side
    clip: true,                // clip drawing to the (super)cell boundary
    background: '#ffffff',
};

// Atom sphere radius (Å) for a representation. Exported for the WebGL viewer.
export function sphereRadius(atom, style) {
    const el = atom.element;
    const cov = ElementData.covalent(el);
    const vdw = ElementData.vdw(el);
    const rs = style.radiusScale;
    const hFactor = el === 'H' ? style.hScale : 1;
    // The "Atom size" slider sets the uniform ball-and-stick radius; express it
    // as a factor relative to its default (0.30 Å) so it also scales the atom
    // spheres in the other representations (1.0 at the default → no change).
    const asFactor = style.atomScale / 0.30;
    switch (style.representation) {
        case 'ballstick': {
            const base = style.radiusMode === 'covalent'
                ? Math.min(0.55, Math.max(0.16, cov * 0.48))
                : style.atomScale;                 // WebXTL: uniform radius
            return base * hFactor * rs;
        }
        case 'spacefill':
            return vdw * 0.8 * rs * asFactor;
        case 'points':
            return 0.09 * rs * asFactor;
        case 'ribbon':
            // Cartoon: nothing drawn per atom, but labels still need a small
            // keep-out radius around the backbone trace.
            return 0.15 * rs;
        case 'ortep': {
            // ORTEP: atoms with ADPs are ellipsoids only; the rest get a
            // small marker sphere. With the ellipsoids switched off (showADPs)
            // the ADP atoms fall back to the same marker sphere so no atom
            // ever disappears.
            const hasADP = atom.aniso || atom.anisoOrth || atom.uiso > 0;
            if (hasADP && style.showADPs) return 0;
            return 0.12 * rs * asFactor;
        }
        default: // sticks, wire
            return 0;
    }
}

export class SceneBuilder {
    /**
     * @param {Object} structure parser output {cell, cellIsReal, symmetry, spaceGroup, atoms}
     * @param {Object} style     merged style options
     * @param {Camera} camera
     * @param {number} width     viewport width px
     * @param {number} height    viewport height px
     * @param {number} zoom      user zoom factor (1 = auto-fit)
     */
    static build(structure, style, camera, width, height, zoom = 1) {
        const crystal = new Crystal(structure.cell);
        const hasCell = structure.cellIsReal !== false;

        // --- 1. symmetry + supercell expansion ------------------------------
        const ops = SceneBuilder._resolveOps(structure, style);
        const atoms = SceneBuilder._expand(structure.atoms, ops, style, crystal, hasCell);

        if (!style.showHydrogens) {
            for (let i = atoms.length - 1; i >= 0; i--) {
                if (atoms[i].element === 'H') atoms.splice(i, 1);
            }
        }

        // --- 2. bonds ---------------------------------------------------------
        // Detected on the FULL expanded set (including atoms just outside the
        // clip box) so molecules stay connected across cell boundaries.
        const bondAtoms = atoms.map(a => ({ element: a.element, x: a.cart[0], y: a.cart[1], z: a.cart[2] }));
        // Point clouds and cartoons draw no bonds — skip detection entirely.
        const noBonds = style.representation === 'points' || style.representation === 'ribbon';
        let bonds = bondAtoms.length > 1 && !noBonds
            ? BondDetector.detect(bondAtoms, {
                crystal: null,
                periodic: false,
                mode: style.bondMode,
                metalThreshold: style.metalThreshold,
                nonMetalThreshold: style.nonMetalThreshold,
            })
            : [];

        // --- 2b. clip: keep only atoms inside the box for drawing ------------
        if (atoms.some(a => a.visible === false)) {
            const indexMap = new Map();
            const drawn = [];
            for (let i = 0; i < atoms.length; i++) {
                if (atoms[i].visible) { indexMap.set(i, drawn.length); drawn.push(atoms[i]); }
            }
            bonds = bonds
                .filter(b => indexMap.has(b.a) && indexMap.has(b.b))
                .map(b => ({ a: indexMap.get(b.a), b: indexMap.get(b.b) }));
            atoms.length = 0;
            atoms.push(...drawn);
        }

        // --- 3. projection + fit ---------------------------------------------
        // Project everything that may be drawn (atoms + cell corners).
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        let minDepth = Infinity, maxDepth = -Infinity;

        for (const atom of atoms) {
            const p = camera.project(atom.cart[0], atom.cart[1], atom.cart[2]);
            atom.sx = p.sx; atom.sy = p.sy; atom.depth = p.depth;
            if (p.sx < minX) minX = p.sx; if (p.sx > maxX) maxX = p.sx;
            if (p.sy < minY) minY = p.sy; if (p.sy > maxY) maxY = p.sy;
            if (p.depth < minDepth) minDepth = p.depth;
            if (p.depth > maxDepth) maxDepth = p.depth;
        }

        if (style.showCell && hasCell) {
            for (const [fx, fy, fz] of crystal.corners()) {
                const [X, Y, Z] = crystal.fracToCart(fx, fy, fz);
                const p = camera.project(X, Y, Z);
                if (p.sx < minX) minX = p.sx; if (p.sx > maxX) maxX = p.sx;
                if (p.sy < minY) minY = p.sy; if (p.sy > maxY) maxY = p.sy;
            }
        }

        if (!atoms.length && !(style.showCell && hasCell)) {
            return { width, height, items: [], overlay: [], stats: { atoms: 0, bonds: 0 } };
        }

        // Pad the bounding box by the largest radius so spheres are not cut.
        let maxR = 0.5;
        for (const atom of atoms) {
            const r = sphereRadius(atom, style);
            if (r > maxR) maxR = r;
        }
        minX -= maxR; maxX += maxR; minY -= maxR; maxY += maxR;

        const margin = 36; // px
        const bw = Math.max(1e-6, maxX - minX);
        const bh = Math.max(1e-6, maxY - minY);
        const scale = Math.min((width - 2 * margin) / bw, (height - 2 * margin) / bh) * zoom;
        const offX = width / 2 - (minX + maxX) / 2 * scale;
        const offY = height / 2 - (minY + maxY) / 2 * scale;

        for (const atom of atoms) {
            atom.px = atom.sx * scale + offX;
            atom.py = atom.sy * scale + offY;
            atom.rPx = sphereRadius(atom, style) * scale;
        }

        const depthSpan = Math.max(1e-6, maxDepth - minDepth);

        // --- 4. draw items ----------------------------------------------------
        const items = [];
        const colorOf = (el) => {
            if (style.colorMap && style.colorMap[el]) return style.colorMap[el];
            return schemeColor(el, style.colorScheme);
        };
        // Per-atom colour resolver: the 'rainbow' scheme sweeps the spectrum
        // along deposition order (srcIndex) — the protein-cartoon convention —
        // while every other scheme is element-based.
        const atomColorOf = (() => {
            if (style.colorScheme !== 'rainbow') return (a) => colorOf(a.element);
            let maxSrc = 0;
            for (const a of atoms) maxSrc = Math.max(maxSrc, a.srcIndex || 0);
            return (a) => rainbowColor(maxSrc > 0 ? (a.srcIndex || 0) / maxSrc : 0);
        })();
        // Bond strokes: pale element colours (white hydrogen) would vanish on
        // a white page — flat SVG strokes have no shading to reveal them, so
        // darken anything near-white to a light grey (the 3D viewer keeps the
        // true colour because its shading makes white read as grey).
        const bondColorOf = (a) => {
            const c = atomColorOf(a);
            const m = /^#([0-9a-fA-F]{6})$/.exec(c);
            if (!m) return c;
            const v = parseInt(m[1], 16);
            const lum = 0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255);
            return lum > 200 ? '#B0B0B0' : c;
        };

        const isOrtep = style.representation === 'ortep';
        const isRibbon = style.representation === 'ribbon';
        const showSpheres = !['sticks', 'wire', 'ribbon'].includes(style.representation);
        // Ellipsoids belong to the ORTEP representation; switching
        // representation elsewhere (or the tb-adp overlay) must never leave
        // them drawn over ball-and-stick / sticks / wireframe figures.
        const showEllipsoids = style.showADPs && isOrtep;
        const bondDiameterPx = style.bondWidth * scale;
        const uniformBonds = style.bondStyle === 'uniform' || isOrtep;
        // Classical ORTEP figures and the black-carbon publication schemes
        // draw plain black sticks; a user-picked bond colour always wins.
        const uniformBondColor = (style.ortepStyle
            || ((style.colorScheme === 'classic' || style.colorScheme === 'classicVivid')
                && style.bondColor === '#888888'))
            ? '#111111' : style.bondColor;

        // Cell edges (interleaved by depth like everything else).
        if (style.showCell && hasCell) {
            for (const [[f1, f2, f3], [g1, g2, g3]] of crystal.cellEdges()) {
                const [x1, y1, z1] = crystal.fracToCart(f1, f2, f3);
                const [x2, y2, z2] = crystal.fracToCart(g1, g2, g3);
                const p1 = camera.project(x1, y1, z1);
                const p2 = camera.project(x2, y2, z2);
                items.push({
                    type: 'cellEdge', prio: 0,
                    depth: (p1.depth + p2.depth) / 2,
                    x1: p1.sx * scale + offX, y1: p1.sy * scale + offY,
                    x2: p2.sx * scale + offX, y2: p2.sy * scale + offY,
                    color: style.cellColor, width: style.cellWidth,
                });
            }
        }

        // Thermal ellipsoids. Drawn on top of the bonds entering them
        // (prio 3) but still depth-sorted against other atoms.
        // WebXTL look: shaded shell + three projected ribbon rings.
        // Per-atom drawn radius (px) — labels must avoid the ellipsoids,
        // not just the (much smaller) spheres.
        const drawR = atoms.map(() => 0);
        if (showEllipsoids) {
            // Orthographic screen mapping rows (same basis as _projectEllipse).
            const scr = camera.right, sup = camera.up;
            const proj = (v) => [
                v[0] * scr[0] + v[1] * scr[1] + v[2] * scr[2],
                -(v[0] * sup[0] + v[1] * sup[1] + v[2] * sup[2]),
            ];
            for (let i = 0; i < atoms.length; i++) {
                const atom = atoms[i];
                const U = SceneBuilder._cartesianU(atom, crystal);
                if (!U) continue;
                const e = SceneBuilder._projectEllipse(U, camera);
                if (!e) continue;
                const color = atomColorOf(atom);
                // Hydrogen ellipsoids follow the H size slider (as in the 3D viewer).
                const hFac = atom.element === 'H' ? style.hScale : 1;
                const probScale = style.ellipsoidScale * PROBABILITY_FACTOR * hFac;
                drawR[i] = Math.max(e.rx, e.ry) * scale * probScale;
                items.push({
                    type: 'ellipse', prio: 3,
                    depth: atom.depth,
                    x: atom.px, y: atom.py,
                    rx: e.rx * scale * probScale,
                    ry: e.ry * scale * probScale,
                    angle: e.angle,
                    color,
                    outline: style.ellipsoidOutline ? shadeColor(color, -0.35) : null,
                    opacity: style.ellipsoidOpacity,
                });

                // Ribbon rings (WebXTL): the ellipsoid's three principal-plane
                // circles, projected to the screen as polylines. Same size
                // mapping as the 3D viewer; no rings on hydrogen.
                // Only the camera-facing half is drawn: the opaque shell hides
                // the back of each ring, exactly like the 3D viewer's depth
                // test — drawing full circles would look like a wire mesh.
                if (atom.element !== 'H') {
                    const eig = eigenSymmetric3x3(U);
                    if (eig) {
                        const vecs = eig.vectors;
                        const axes = eig.values.map(v => Math.sqrt(Math.max(v, 1e-10)) * probScale);
                        const c0 = proj(atom.cart);
                        const view = camera.view;   // origin → camera
                        const N = 36;
                        for (let r = 0; r < 3; r++) {
                            const j = (r + 1) % 3, k = (r + 2) % 3;
                            const vj = vecs[j], vk = vecs[k];
                            const aj = proj([vj[0] * axes[j], vj[1] * axes[j], vj[2] * axes[j]]);
                            const bk = proj([vk[0] * axes[k], vk[1] * axes[k], vk[2] * axes[k]]);
                            const sx = [], sy = [], vis = [];
                            for (let s = 0; s < N; s++) {
                                const t = s / N * 2 * Math.PI;
                                const ct = Math.cos(t), st = Math.sin(t);
                                sx.push((c0[0] + aj[0] * ct + bk[0] * st) * scale + offX);
                                sy.push((c0[1] + aj[1] * ct + bk[1] * st) * scale + offY);
                                // Outward surface normal at this point, in the
                                // principal frame (cos t / a_j, sin t / a_k, 0):
                                const nx = vj[0] * ct / axes[j] + vk[0] * st / axes[k];
                                const ny = vj[1] * ct / axes[j] + vk[1] * st / axes[k];
                                const nz = vj[2] * ct / axes[j] + vk[2] * st / axes[k];
                                vis.push(nx * view[0] + ny * view[1] + nz * view[2] > 0);
                            }
                            // Contiguous visible runs (seam-aware).
                            const runs = [];
                            let cur = null;
                            for (let s = 0; s < N; s++) {
                                if (vis[s]) {
                                    if (!cur) { cur = []; runs.push(cur); }
                                    cur.push(s);
                                } else {
                                    cur = null;
                                }
                            }
                            if (runs.length > 1 && vis[0] && vis[N - 1]) {
                                const head = runs.shift();
                                const tail = runs[runs.length - 1];
                                for (const s of head) tail.push(s + N);
                            }
                            for (const run of runs) {
                                if (run.length < 2) continue;
                                const pts = [];
                                for (const s of run) pts.push(sx[s % N], sy[s % N]);
                                if (run.length >= N) pts.push(pts[0], pts[1]);
                                items.push({ type: 'ring', prio: 3, depth: atom.depth, pts, color: style.ringColor });
                            }
                        }
                    }
                }
            }
        }

        // Cartoon ribbon: project the world-space quads from the shared
        // ribbon builder and shade them flat by their normal (light from the
        // upper front), painter-sorted by depth like every other item.
        if (isRibbon) {
            // Protein cartoon plus nucleic-acid cartoon (backbone + bases).
            const ribbons = buildRibbon(atoms, style)
                .concat(buildNucleic(atoms, style));
            // View-relative key light: RCSB keeps the figure lit from the
            // viewer's upper-left at any orientation, so the shading reads as
            // consistent 3D form instead of going dark when the structure is
            // turned. Normals are flipped toward the viewer (two-sided) so the
            // back of a ribbon shades like its front.
            const unit = (v) => {
                const l = Math.hypot(v[0], v[1], v[2]) || 1;
                return [v[0] / l, v[1] / l, v[2] / l];
            };
            const vn = unit(camera.view);
            const un = unit(camera.up);
            const rn = unit(camera.right);
            const L = unit([
                vn[0] * 0.8 + un[0] * 0.5 - rn[0] * 0.35,
                vn[1] * 0.8 + un[1] * 0.5 - rn[1] * 0.35,
                vn[2] * 0.8 + un[2] * 0.5 - rn[2] * 0.35,
            ]);
            for (const q of ribbons) {
                const e1 = [q.pts[1][0] - q.pts[0][0], q.pts[1][1] - q.pts[0][1], q.pts[1][2] - q.pts[0][2]];
                const e2 = [q.pts[3][0] - q.pts[0][0], q.pts[3][1] - q.pts[0][1], q.pts[3][2] - q.pts[0][2]];
                const n = [
                    e1[1] * e2[2] - e1[2] * e2[1],
                    e1[2] * e2[0] - e1[0] * e2[2],
                    e1[0] * e2[1] - e1[1] * e2[0],
                ];
                const nl = Math.hypot(n[0], n[1], n[2]) || 1;
                let nx = n[0] / nl, ny = n[1] / nl, nz = n[2] / nl;
                if (nx * vn[0] + ny * vn[1] + nz * vn[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
                const lam = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
                const pts = [];
                let dsum = 0;
                for (const p of q.pts) {
                    const pr = camera.project(p[0], p[1], p[2]);
                    pts.push(pr.sx * scale + offX, pr.sy * scale + offY);
                    dsum += pr.depth;
                }
                items.push({
                    type: 'poly', prio: 1, depth: dsum / q.pts.length,
                    pts,
                    // Soft ambient + diffuse: bright, clean RCSB-style satin.
                    color: shadeColor(q.color, -0.08 + 0.40 * lam),
                });
            }
        }

        // Bonds.
        //  - ORTEP: one full-length stick per bond (atom centres), the
        //    classic crystallographic figure convention.
        //  - otherwise: two halves, optionally split-coloured.
        // Dashed = symmetry-related contact: the two atoms come from
        // different symmetry operations (different molecule copies), so the
        // "bond" is an intermolecular contact (H-bond, coordination, …).
        // The "points" representation is a pure atom-site point cloud: no bonds.
        const bondSegs = [];   // screen-space segments, for label placement
        for (const bond of (style.representation === 'points' || isRibbon) ? [] : bonds) {
            const A = atoms[bond.a], B = atoms[bond.b];
            const dashed = style.symmetryBonds && A.molTag !== B.molTag;
            bondSegs.push({
                x1: A.px, y1: A.py, x2: B.px, y2: B.py,
                w: style.representation === 'wire' ? 1 : bondDiameterPx,
            });

            if (style.representation === 'wire') {
                // Wireframe: hairline segments (no 3D stick diameter).
                if (uniformBonds) {
                    items.push({
                        type: 'stick', prio: 1, depth: Math.max(A.depth, B.depth),
                        x1: A.px, y1: A.py, x2: B.px, y2: B.py,
                        color: uniformBondColor, width: 1, dashed,
                    });
                    continue;
                }
                const mx = (A.px + B.px) / 2, my = (A.py + B.py) / 2;
                items.push({
                    type: 'stick', prio: 1, depth: A.depth,
                    x1: A.px, y1: A.py, x2: mx, y2: my,
                    color: bondColorOf(A), width: 1, dashed,
                });
                items.push({
                    type: 'stick', prio: 1, depth: B.depth,
                    x1: mx, y1: my, x2: B.px, y2: B.py,
                    color: bondColorOf(B), width: 1, dashed,
                });
                continue;
            }

            if (uniformBonds) {
                items.push({
                    type: 'stick', prio: 1, depth: Math.max(A.depth, B.depth),
                    x1: A.px, y1: A.py, x2: B.px, y2: B.py,
                    color: uniformBondColor, width: bondDiameterPx, dashed,
                });
                continue;
            }

            const mx = (A.px + B.px) / 2, my = (A.py + B.py) / 2;
            const colA = bondColorOf(A), colB = bondColorOf(B);

            items.push({
                type: 'stick', prio: 1, depth: A.depth,
                x1: A.px, y1: A.py, x2: mx, y2: my,
                color: colA, width: bondDiameterPx, dashed,
            });
            items.push({
                type: 'stick', prio: 1, depth: B.depth,
                x1: mx, y1: my, x2: B.px, y2: B.py,
                color: colB, width: bondDiameterPx, dashed,
            });
        }

        // Spheres.
        if (showSpheres) {
            for (const atom of atoms) {
                if (atom.rPx <= 0) continue;
                const color = atomColorOf(atom);
                const t = (atom.depth - minDepth) / depthSpan; // 0 near .. 1 far
                items.push({
                    type: 'sphere', prio: 2, depth: atom.depth,
                    x: atom.px, y: atom.py, r: atom.rPx,
                    color,
                    outline: luminance(color) > 0.82 ? '#707070' : null,
                    shade: style.depthShade > 0 ? t * style.depthShade * 0.55 : 0,
                });
            }
        }

        // Labels (always on top, own layer).
        const labels = [];
        if (style.showLabels !== 'none' && style.hideLabelsOn !== 'all') {
            // Greedy screen-space placement: for each atom try candidate
            // positions (radial outward first, then rotated around the atom)
            // and pick one that avoids atoms, bonds and placed labels.
            let cx = 0, cy = 0;
            for (const atom of atoms) { cx += atom.px; cy += atom.py; }
            cx /= atoms.length || 1;
            cy /= atoms.length || 1;
            const placed = [];
            const order = atoms
                .map((a, i) => i)
                .sort((i, j) =>
                    Math.hypot(atoms[j].px - cx, atoms[j].py - cy) -
                    Math.hypot(atoms[i].px - cx, atoms[i].py - cy));
            for (const i of order) {
                const atom = atoms[i];
                // Optionally skip hydrogens (mirrors the 3D viewer).
                if (style.hideHydrogenLabels && atom.element === 'H') continue;
                const isElement = style.showLabels === 'element';
                const isCif = style.showLabels === 'cif';
                if (!isElement && !isCif) continue;
                if (isElement && atom.rPx > 0 && atom.rPx < 3.5) continue; // tiny markers
                const text = isElement ? atom.element
                    : (atom.label || atom.element || '').replace(/\s+/g, '');
                const size = style.labelSize;
                const hw = size * (0.3 + 0.16 * text.length);
                const hh = size * 0.55 + 1;
                const ownR = drawR[i] || atom.rPx || 4;
                const base = Math.atan2(atom.py - cy, atom.px - cx);
                const off = ownR + Math.max(hw, hh) + (style.labelDistance ?? 4);
                let best;
                if (style.labelOptimize === false) {
                    // Fixed radial placement (mirrors the 3D viewer's
                    // "Optimize placement" being off): no collision search.
                    best = { x: atom.px + Math.cos(base) * off, y: atom.py + Math.sin(base) * off };
                } else {
                    best = null;
                    let bestScore = Infinity;
                    for (let k = 0; k < 12; k++) {
                        const ang = base + k * Math.PI / 6;
                        const lx = atom.px + Math.cos(ang) * off;
                        const ly = atom.py + Math.sin(ang) * off;
                        let score = 0;
                        for (let j = 0; j < atoms.length; j++) {
                            if (j === i) continue;
                            const o = atoms[j];
                            const or = drawR[j] || o.rPx || 2;
                            if (Math.abs(lx - o.px) < hw + or + 1 &&
                                Math.abs(ly - o.py) < hh + or + 1) score += 2;
                        }
                        for (const s of bondSegs) {
                            if (segDist(lx, ly, s) < hh + s.w / 2 + 1) score += 2;
                        }
                        for (const p of placed) {
                            if (Math.abs(lx - p.x) < hw + p.hw + 2 &&
                                Math.abs(ly - p.y) < hh + p.hh + 2) score += 3;
                        }
                        if (score === 0) { best = { x: lx, y: ly }; break; }
                        if (score < bestScore) { bestScore = score; best = { x: lx, y: ly }; }
                    }
                }
                placed.push({ x: best.x, y: best.y, hw, hh });
                labels.push({
                    type: 'label', depth: atom.depth,
                    x: best.x, y: best.y,
                    text, size,
                });
            }
        }

        // Axis triad overlay (fixed corner widget, Mercury-style).
        const overlay = [];
        if (style.showAxes) {
            const axes = [
                { v: [crystal.a, 0, 0], label: 'a' },
                { v: [0, crystal.b, 0], label: 'b' },
                { v: [0, 0, crystal.c], label: 'c' },
            ];
            const len = 42; // px
            const ox = 56, oy = height - 48;
            for (const ax of axes) {
                const n = Math.hypot(...ax.v) || 1;
                const d = camera.projectDir(ax.v[0] / n, ax.v[1] / n, ax.v[2] / n);
                const dl = Math.hypot(d.sx, d.sy) || 1;
                const ex = ox + d.sx / dl * len;
                const ey = oy + d.sy / dl * len;
                overlay.push({ type: 'axisLine', x1: ox, y1: oy, x2: ex, y2: ey });
                overlay.push({ type: 'axisLabel', x: ox + d.sx / dl * (len + 10), y: oy + d.sy / dl * (len + 10) + 4, text: ax.label });
            }
        }

        // Painter's algorithm: far first; ties -> ellipsoids, sticks, spheres.
        items.sort((p, q) => (q.depth - p.depth) || (p.prio - q.prio));
        labels.sort((p, q) => q.depth - p.depth);

        return {
            width, height, items, labels, overlay,
            stats: { atoms: atoms.length, bonds: bonds.length },
        };
    }

    // --- helpers ---------------------------------------------------------------

    static _resolveOps(structure, style) {
        const identity = SymOp.parse('x,y,z');
        // WebXTL behaviour: symmetry expansion (and the packed-cell view)
        // only happens while the unit cell is shown. With the cell off the
        // deposited atoms are drawn as-is — for a molecular crystal that is
        // a single molecule, which is WebXTL's default view.
        if (style.showCell === false) return [identity];
        if (style.symmetry === 'none' || style.symmetry === false) return [identity];
        if (Array.isArray(style.symmetry)) return parseSymOps(style.symmetry);

        let ops = parseSymOps(structure.symmetry);
        if (!ops.length && structure.spaceGroup) {
            ops = spaceGroupOps(structure.spaceGroup) || [];
        }
        if (!ops.length) ops = [identity];
        return ops;
    }

    // Symmetry expansion + supercell replication + dedupe + clipping.
    //
    // Returns the full expanded atom set; each atom carries a `visible` flag
    // telling whether it lies inside the clip box. Atoms outside the box are
    // still used for bond detection (so molecules stay connected across the
    // cell boundary) but are not drawn.
    static _expand(baseAtoms, ops, style, crystal, hasCell) {
        const [na, nb, nc] = style.supercell || [0, 0, 0];
        const out = [];
        const seen = new Set();
        const DEDUPE = 0.05; // Å grid for duplicate removal

        const clip = style.clip && hasCell && style.showCell !== false;
        // In a plain unit-cell view, generate one shell of neighbouring cells
        // so bonds crossing the boundary can still be detected; only atoms
        // inside the cell itself are drawn.
        const shell = clip && na === 0 && nb === 0 && nc === 0 ? 1 : 0;

        const translations = [];
        for (let i = -na - shell; i <= na + shell; i++)
            for (let j = -nb - shell; j <= nb + shell; j++)
                for (let k = -nc - shell; k <= nc + shell; k++)
                    translations.push([i, j, k]);

        // Clip box in fractional coordinates (the (super)cell plus a hair).
        const lo = [-na - 0.02, -nb - 0.02, -nc - 0.02];
        const hi = [1 + na + 0.02, 1 + nb + 0.02, 1 + nc + 0.02];

        for (let oi = 0; oi < ops.length; oi++) {
            const op = ops[oi];
            for (let bi = 0; bi < baseAtoms.length; bi++) {
                const atom = baseAtoms[bi];
                if (atom.occupancy === 0) continue;
                const [fx, fy, fz] = op.apply(atom.x, atom.y, atom.z);
                for (const [ti, tj, tk] of translations) {
                    const gx = fx + ti, gy = fy + tj, gz = fz + tk;
                    const cart = crystal.fracToCart(gx, gy, gz);
                    const key = `${Math.round(cart[0] / DEDUPE)},${Math.round(cart[1] / DEDUPE)},${Math.round(cart[2] / DEDUPE)}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    out.push({
                        label: atom.label,
                        element: atom.element,
                        // Deposition order — the 'rainbow' scheme sweeps the
                        // spectrum along it (protein-cartoon convention).
                        srcIndex: atom.srcIndex !== undefined ? atom.srcIndex : bi,
                        occupancy: atom.occupancy,
                        uiso: atom.uiso,
                        aniso: atom.aniso || null,
                        anisoOrth: atom.anisoOrth || null,
                        // Residue identity + secondary structure — the ribbon
                        // (cartoon) representation traces the backbone with
                        // these; undefined for small-molecule CIF atoms.
                        resName: atom.resName,
                        chain: atom.chain,
                        resSeq: atom.resSeq,
                        ss: atom.ss,
                        cart,
                        // molTag identifies the molecule copy (symmetry op
                        // index); bonds between different molTags are
                        // symmetry-related contacts and drawn dashed.
                        molTag: oi,
                        symTag: oi * 1000000 + (ti + na + shell) * 10000 + (tj + nb + shell) * 100 + (tk + nc + shell),
                        visible: !clip || (gx >= lo[0] && gx <= hi[0] && gy >= lo[1] && gy <= hi[1] && gz >= lo[2] && gz <= hi[2]),
                    });
                }
            }
        }
        return out;
    }

    // Cartesian mean-square-displacement tensor (3x3, symmetric, Å²) or null.
    static _cartesianU(atom, crystal) {
        if (atom.anisoOrth) {
            const [u11, u22, u33, u12, u13, u23] = atom.anisoOrth;
            return [u11, u12, u13, u12, u22, u23, u13, u23, u33];
        }
        if (atom.aniso) {
            // CIF Uij are second-rank tensor components expressed in the
            // basis of unit vectors along the cell axes (Cartesian-scale,
            // Å²). Transform to the drawing Cartesian frame with
            // Ucart = M U Mᵀ, M = diag(a,b,c)·F⁻¹ (F = frac→cart). For
            // orthogonal cells M is the identity; for monoclinic cells it
            // reproduces the expected ac-plane tilt.
            const i = crystal; // inverse (cart→frac) entries
            const M = [
                [crystal.a * i.i11, crystal.a * i.i12, crystal.a * i.i13],
                [0, crystal.b * i.i22, crystal.b * i.i23],
                [0, 0, crystal.c * i.i33],
            ];
            const [u11, u22, u33, u12, u13, u23] = atom.aniso;
            const U = [
                [u11, u12, u13],
                [u12, u22, u23],
                [u13, u23, u33],
            ];
            const out = new Array(9).fill(0);
            for (let r = 0; r < 3; r++)
                for (let c = 0; c < 3; c++) {
                    let s = 0;
                    for (let k = 0; k < 3; k++)
                        for (let l = 0; l < 3; l++)
                            s += M[r][k] * U[k][l] * M[c][l];
                    out[r * 3 + c] = s;
                }
            return out;
        }
        if (atom.uiso > 0) {
            const u = atom.uiso;
            return [u, 0, 0, 0, u, 0, 0, 0, u];
        }
        return null;
    }

    // Project a Cartesian covariance tensor to a screen-space ellipse.
    // Returns {rx, ry (Å), angle (rad, SVG)} or null.
    static _projectEllipse(U, camera) {
        const r = camera.right, u = camera.up;
        // Screen mapping rows: right (x), -up (y, SVG down).
        const P = [r, [-u[0], -u[1], -u[2]]];
        // C2 = P U Pᵀ (2x2 symmetric).
        const c = [];
        for (let i = 0; i < 2; i++)
            for (let j = 0; j < 2; j++) {
                let s = 0;
                for (let k = 0; k < 3; k++)
                    for (let l = 0; l < 3; l++)
                        s += P[i][k] * U[k * 3 + l] * P[j][l];
                c[i * 2 + j] = s;
            }
        const a = c[0], b = c[1], d = c[3];
        const tr = a + d;
        const disc = Math.sqrt(Math.max(0, ((a - d) / 2) ** 2 + b * b));
        const l1 = tr / 2 + disc;
        const l2 = Math.max(0, tr / 2 - disc);
        if (l1 <= 1e-12) return null;

        // Major-axis direction in screen space.
        let vx, vy;
        if (Math.abs(b) > 1e-12) { vx = l1 - d; vy = b; }
        else if (a >= d) { vx = 1; vy = 0; }
        else { vx = 0; vy = 1; }
        const vl = Math.hypot(vx, vy) || 1;

        return {
            rx: Math.sqrt(l1),
            ry: Math.sqrt(l2),
            angle: Math.atan2(vy / vl, vx / vl),
        };
    }
}

// Distance from point (px, py) to the segment (s.x1, s.y1)-(s.x2, s.y2).
function segDist(px, py, s) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - s.x1) * dx + (py - s.y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}
