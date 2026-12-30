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
//      ellipsoids, unit-cell edges, labels
//
// Painter's algorithm: items are sorted far-to-near; at equal depth sticks
// are drawn before spheres so balls sit on top of the bonds entering them.

import { Crystal } from '../core/Crystal.js';
import { SymOp, parseSymOps, spaceGroupOps } from '../core/SymOps.js';
import { BondDetector } from '../core/BondDetector.js';
import { ElementData, shadeColor, luminance, schemeColor, rainbowColor, litColor, diffuseIrradiance, mixColor } from '../core/ElementData.js';
import { buildRibbon, buildNucleic } from './Ribbon.js';
import { eigenSymmetric3x3, PROBABILITY_FACTOR } from '../core/Eigen.js';

// Ellipsoid ribbon-ring tube radius as a fraction of the ring radius. Shared
// by the WebGL torus (TorusGeometry(1, RING_TUBE)) and the SVG stroke width so
// the rings read the same thickness in the 3D view and the export.
export const RING_TUBE = 0.03;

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
    showLigands: true,         // cartoon: draw HETATM ligands as ball & stick
    ligandColor: '#e67e22',    // monochrome ligand colour over the cartoon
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
    showRings: true,            // WebXTL ribbon rings on the ellipsoids
    ringColor: '#cdcdcd',      // ribbon-ring colour on the ellipsoids (light grey)

    // --- labels ---------------------------------------------------------------
    showLabels: 'cif',         // none | element | cif  (cif = deposited atom label)
    labelSize: 20,
    labelColor: '#000000',     // atom-label ink (3D viewer + SVG export)
    labelFont: 'Helvetica, Arial, sans-serif',   // atom-label typeface
    labelDistance: 4,          // 0 = label on the atom; ≥4 = px gap atom edge→label
    labelLeaders: true,        // thin line from every label back to its atom
    leaderWidth: 0.7,          // leader-line thickness in px (SVG export + 3D)
    labelOptimize: false,      // greedy collision-avoiding placement; off = fixed radial offset
    hideHydrogenLabels: false, // skip labels on hydrogen atoms
    hideLabelsOn: 'none',      // none | selected | all — 'all' hides labels here too;
                               // 'selected' is viewer-only (a static export has no selection)

    // --- scene ------------------------------------------------------------------
    showCell: false,             // WebXTL default: off → deposited atoms only
    cellColor: '#404040',
    cellWidth: 1.4,
    supercell: [0, 0, 0],      // [na, nb, nc] neighbouring cells on each side
    clip: true,                // draw (super)cell content as whole molecules
    background: '#ffffff',
};

// Atom sphere radius (Å) for a representation. Exported for the WebGL viewer.
// Label centre offset from the atom centre, in px (shared by the WebGL and
// SVG placement passes so both agree). distance 0 puts the label on the
// atom; from the default (4) upwards it is the gap between the atom's edge
// and the label's edge. The 0→4 ramp keeps the slider continuous instead of
// jumping from the atom centre to outside the atom at the first step.
export function labelOffset(ownR, halfLabel, distance) {
    const rest = ownR + halfLabel;
    const d = distance ?? 4;
    if (d <= 0) return 0;
    if (d >= 4) return rest + d;
    return (rest + 4) * (d / 4);
}

// Leader line tying a label back to its atom: from the atom's edge to the
// label-rectangle edge that faces the atom. Returns null only when the two
// touch (label on the atom) — with leader lines on, every label gets one,
// so the drawing stays consistent.
export function leaderSegment(ax, ay, ar, lx, ly, hw, hh) {
    const dx = Math.max(Math.abs(lx - ax) - hw, 0);
    const dy = Math.max(Math.abs(ly - ay) - hh, 0);
    if (Math.hypot(dx, dy) <= ar + 0.5) return null;
    const d = Math.hypot(lx - ax, ly - ay) || 1;
    const ux = (lx - ax) / d, uy = (ly - ay) / d;
    // label-rectangle edge facing the atom
    const t = Math.min(
        Math.abs(ux) > 1e-9 ? hw / Math.abs(ux) : Infinity,
        Math.abs(uy) > 1e-9 ? hh / Math.abs(uy) : Infinity);
    return {
        x1: ax + ux * ar, y1: ay + uy * ar,
        x2: lx - ux * t, y2: ly - uy * t,
    };
}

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
    static build(structure, style, camera, width, height, zoom = 1, hiddenKeys = null) {
        const crystal = new Crystal(structure.cell);
        const hasCell = structure.cellIsReal !== false;

        // --- 1. symmetry + supercell expansion ------------------------------
        const ops = SceneBuilder._resolveOps(structure, style);
        const atoms = SceneBuilder._expand(structure.atoms, ops, style, crystal, hasCell);

        // Atoms hidden in the interactive viewer (selection → Hide) must not
        // reappear in the export: mark them invisible so the clip filter below
        // drops them and repairs the bond list, exactly like clipped atoms.
        if (hiddenKeys && hiddenKeys.size) {
            for (const a of atoms) {
                if (hiddenKeys.has(SceneBuilder.atomKey(a))) a.visible = false;
            }
        }

        if (!style.showHydrogens) {
            for (let i = atoms.length - 1; i >= 0; i--) {
                if (atoms[i].element === 'H') atoms.splice(i, 1);
            }
        }

        // --- 2. bonds ---------------------------------------------------------
        // Detected on the FULL expanded set (including atoms just outside the
        // clip box) so molecules stay connected across cell boundaries.
        const bondAtoms = atoms.map(a => ({ element: a.element, x: a.cart[0], y: a.cart[1], z: a.cart[2] }));
        // Point clouds draw no bonds; cartoons draw none either — except the
        // HETATM ligands, which become ball & stick on top of the ribbon
        // (showLigands). That subset is small, so detection stays cheap.
        const ligandMode = style.representation === 'ribbon' && style.showLigands;
        const noBonds = style.representation === 'points'
            || (style.representation === 'ribbon' && !ligandMode);
        let bonds = [];
        let ligandSet = null;
        if (ligandMode) {
            // Waters are solvent, not ligands; everything else HETATM reads.
            const lig = atoms.filter(a => a.het && a.resName !== 'HOH');
            ligandSet = new Set(lig);
            if (lig.length > 1) {
                const sub = BondDetector.detect(
                    lig.map(a => ({ element: a.element, x: a.cart[0], y: a.cart[1], z: a.cart[2] })),
                    {
                        crystal: null,
                        periodic: false,
                        mode: style.bondMode,
                        metalThreshold: style.metalThreshold,
                        nonMetalThreshold: style.nonMetalThreshold,
                    });
                const idxOf = new Map();
                atoms.forEach((a, i) => idxOf.set(a, i));
                bonds = sub.map(b => ({ a: idxOf.get(lig[b.a]), b: idxOf.get(lig[b.b]) }));
            }
        } else if (bondAtoms.length > 1 && !noBonds) {
            bonds = BondDetector.detect(bondAtoms, {
                crystal: null,
                periodic: false,
                mode: style.bondMode,
                metalThreshold: style.metalThreshold,
                nonMetalThreshold: style.nonMetalThreshold,
            });
        }

        // Cell content as whole molecules: keep those connected components
        // whose centroid lies in the (super)cell and draw them complete — no
        // dangling bonds or lone clipped atoms at the faces.
        if (style.clip && hasCell && style.showCell !== false) {
            const [na, nb, nc] = style.supercell || [0, 0, 0];
            SceneBuilder.selectWholeMolecules(atoms, bonds, crystal,
                [-na, -nb, -nc], [1 + na, 1 + nb, 1 + nc]);
        }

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
            return { width, height, items: [], stats: { atoms: 0, bonds: 0 } };
        }

        // Pad the bounding box by the largest radius so spheres are not cut.
        let maxR = 0.5;
        for (const atom of atoms) {
            // Ligand balls use the ball-and-stick radius: the fit box must
            // contain them, not just the cartoon's label keep-out dot.
            const r = ligandSet && ligandSet.has(atom)
                ? sphereRadius(atom, { ...style, representation: 'ballstick' })
                : sphereRadius(atom, style);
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

        // --- light rig (shared by ribbons here and sphere gradients in the
        // SvgRenderer) ---------------------------------------------------------
        // The viewer's LIVE lights when the app mirrors them
        // (style.lighting ← ThreeViewer.getViewLighting), else the viewer's
        // default rig in model coordinates so headless exports match the
        // on-screen look. Shading runs in LINEAR space (litColor) exactly like
        // three.js, so identical base colours land at identical tones in both.
        const unit3 = (v) => {
            const l = Math.hypot(v[0], v[1], v[2]) || 1;
            return [v[0] / l, v[1] / l, v[2] / l];
        };
        const lights = style.lighting || {
            ambient: style.ambientIntensity ?? 0.45,
            key: { dir: unit3([10, 10, 10]), intensity: style.keyIntensity ?? 0.55 },
            fill: { dir: unit3([-10, -4, -8]), intensity: style.fillIntensity ?? 0.2 },
        };
        // Sphere shading: irradiance of a normal aimed at the key light
        // (highlight), one perpendicular (mid), one opposed (terminator), plus
        // the highlight's screen position from the projected key direction.
        const kv = lights.key ? lights.key.dir : unit3([10, 10, 10]);
        const vv = unit3(camera.view);
        const vdk = vv[0] * kv[0] + vv[1] * kv[1] + vv[2] * kv[2];
        const nMid = unit3([vv[0] - kv[0] * vdk, vv[1] - kv[1] * vdk, vv[2] - kv[2] * vdk]);
        const kd = camera.projectDir(kv[0], kv[1], kv[2]);
        const kdl = Math.hypot(kd.sx, kd.sy) || 1;
        const sphereLight = {
            cx: Math.max(0.12, Math.min(0.88, 0.5 + 0.32 * (kd.sx / kdl))),
            cy: Math.max(0.12, Math.min(0.88, 0.5 + 0.32 * (kd.sy / kdl))),
            irrHi: diffuseIrradiance(kv, lights),
            irrMid: diffuseIrradiance(nMid, lights),
            irrLo: diffuseIrradiance([-kv[0], -kv[1], -kv[2]], lights),
        };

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
                if (atom.element !== 'H' && style.showRings !== false) {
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
                                items.push({
                                    type: 'ring', prio: 3, depth: atom.depth, pts,
                                    color: style.ringColor,
                                    // Stroke = the world-space tube diameter
                                    // projected to px, matching the WebGL torus
                                    // (TorusGeometry(1, RING_TUBE) scaled by the
                                    // ellipsoid axes) so both read the same
                                    // thickness at any figure scale.
                                    width: Math.max(0.6,
                                        RING_TUBE * (axes[j] + axes[k]) * scale),
                                });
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
            // Shading uses the shared linear-space rig (`lights` above); the
            // normals are the welded smooth normals computed below.
            const vn = unit3(camera.view);
            const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
            const cross3 = (a, b) => [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0],
            ];

            // Smooth (welded) vertex normals, mirroring the WebGL mesh's
            // computeVertexNormals(): each quad's area-weighted face normal is
            // accumulated into its four corner vertices (keyed by rounded
            // position so shared ring / station vertices weld), then the sums
            // are normalised. Shading with these instead of per-quad face
            // normals is what turns the faceted "flat patch" look into the
            // same continuous satin the 3D viewer shows.
            const weld = new Map();
            const keyOf = (p) => Math.round(p[0] * 1e4) + ',' +
                Math.round(p[1] * 1e4) + ',' + Math.round(p[2] * 1e4);
            for (const q of ribbons) {
                const n = cross3(sub3(q.pts[1], q.pts[0]), sub3(q.pts[3], q.pts[0]));
                for (const p of q.pts) {
                    const k = keyOf(p);
                    const acc = weld.get(k);
                    if (acc) { acc[0] += n[0]; acc[1] += n[1]; acc[2] += n[2]; }
                    else weld.set(k, [n[0], n[1], n[2]]);
                }
            }
            for (const acc of weld.values()) {
                const l = Math.hypot(acc[0], acc[1], acc[2]) || 1;
                acc[0] /= l; acc[1] /= l; acc[2] /= l;
            }
            // Linear-space diffuse irradiance at a corner from its smooth
            // normal, flipped toward the viewer (two-sided) so ribbon backs
            // shade like their fronts — same as the DoubleSide material in 3D.
            const irrAt = (p) => {
                let n = weld.get(keyOf(p));
                if (!n) return lights.ambient ?? 0.45;
                if (n[0] * vn[0] + n[1] * vn[1] + n[2] * vn[2] < 0) {
                    n = [-n[0], -n[1], -n[2]];
                }
                return diffuseIrradiance(n, lights);
            };
            // 'flatShading' presets (contour cartoon) draw unlit vertex colours
            // in the 3D viewer (MeshBasicMaterial); match that here.
            const unlit = style.flatShading === true;
            const shade = (color, irr) => unlit ? color : litColor(color, irr);
            // Depth cue parity with the viewer's fog: fade distant geometry
            // toward the background colour by the same normalised depth.
            const bg = (style.background && style.background !== 'none')
                ? style.background : null;
            const fadeOf = (depth) => (bg && style.depthShade > 0)
                ? ((depth - minDepth) / depthSpan) * style.depthShade * 0.55 : 0;
            const cue = (color, depth) => {
                const f = fadeOf(depth);
                return f > 0 ? mixColor(color, bg, f) : color;
            };

            for (const q of ribbons) {
                const pts = [];
                let dsum = 0;
                for (const p of q.pts) {
                    const pr = camera.project(p[0], p[1], p[2]);
                    pts.push(pr.sx * scale + offX, pr.sy * scale + offY);
                    dsum += pr.depth;
                }
                const qdepth = dsum / q.pts.length;
                const i0 = irrAt(q.pts[0]), i1 = irrAt(q.pts[1]);
                const i2 = irrAt(q.pts[2]), i3 = irrAt(q.pts[3]);
                const item = {
                    type: 'poly', prio: 1, depth: qdepth, pts,
                    color: cue(shade(q.color, (i0 + i1 + i2 + i3) / 4), qdepth),
                };
                if (!unlit) {
                    // Two candidate gradient axes across the quad; pick the one
                    // along which the irradiance changes most, so the gradient
                    // removes the dominant banding while the genuinely-flat
                    // direction stays a single tone.
                    const aA = (i0 + i3) / 2, bA = (i1 + i2) / 2;  // p0p3 → p1p2
                    const aB = (i0 + i1) / 2, bB = (i3 + i2) / 2;  // p0p1 → p3p2
                    const dA = Math.abs(aA - bA), dB = Math.abs(aB - bB);
                    const TH = 0.06;   // below this the quad reads as flat
                    if (Math.max(dA, dB) >= TH) {
                        const useA = dA >= dB;
                        const la = useA ? aA : aB, lb = useA ? bA : bB;
                        let x1, y1, x2, y2;
                        if (useA) {   // mid(p0,p3) → mid(p1,p2)
                            x1 = (pts[0] + pts[6]) / 2; y1 = (pts[1] + pts[7]) / 2;
                            x2 = (pts[2] + pts[4]) / 2; y2 = (pts[3] + pts[5]) / 2;
                        } else {      // mid(p0,p1) → mid(p3,p2)
                            x1 = (pts[0] + pts[2]) / 2; y1 = (pts[1] + pts[3]) / 2;
                            x2 = (pts[6] + pts[4]) / 2; y2 = (pts[7] + pts[5]) / 2;
                        }
                        // A (near) zero-length gradient axis would not render;
                        // fall back to the flat fill for degenerate quads.
                        if (Math.hypot(x2 - x1, y2 - y1) > 0.5) {
                            item.grad = { x1, y1, x2, y2,
                                c1: cue(shade(q.color, la), qdepth),
                                c2: cue(shade(q.color, lb), qdepth) };
                            item.color = cue(shade(q.color, (la + lb) / 2), qdepth);
                        }
                    }
                }
                items.push(item);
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
        for (const bond of style.representation === 'points' ? [] : bonds) {
            const A = atoms[bond.a], B = atoms[bond.b];
            const dashed = style.symmetryBonds && A.molTag !== B.molTag;
            bondSegs.push({
                x1: A.px, y1: A.py, x2: B.px, y2: B.py,
                w: style.representation === 'wire' ? 1 : bondDiameterPx,
            });

            // Cartoon ligands: one solid stick in the ligand accent colour,
            // slightly darkened so the bond reads against its own balls.
            // Sorted in front of everything (overlay): a ligand in a buried
            // pocket still reads on the cartoon, like the reference figures.
            if (ligandMode) {
                items.push({
                    type: 'stick', prio: 1, depth: minDepth - 1,
                    x1: A.px, y1: A.py, x2: B.px, y2: B.py,
                    color: shadeColor(style.ligandColor, -0.18), width: bondDiameterPx * 1.2,
                });
                continue;
            }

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

        // Spheres. Cartoons add the ligand balls on top of the ribbon: they
        // take the ball-and-stick radius (the ribbon representation itself
        // keeps only a label keep-out dot) and the monochrome ligand colour.
        if (showSpheres || ligandSet) {
            for (const atom of atoms) {
                const isLig = ligandSet ? ligandSet.has(atom) : false;
                if (!showSpheres && !isLig) continue;
                const r = isLig
                    ? sphereRadius(atom, {
                        ...style, representation: 'ballstick',
                        atomScale: (style.atomScale ?? 0.30) * 1.1,
                      }) * scale
                    : atom.rPx;
                if (r <= 0) continue;
                const color = isLig ? style.ligandColor : atomColorOf(atom);
                const t = (atom.depth - minDepth) / depthSpan; // 0 near .. 1 far
                items.push({
                    type: 'sphere', prio: 2, depth: isLig ? minDepth - 1 : atom.depth,
                    x: atom.px, y: atom.py, r,
                    color,
                    outline: luminance(color) > 0.82 ? '#707070' : null,
                    shade: style.depthShade > 0 ? t * style.depthShade * 0.55 : 0,
                });
            }
        }

        // Labels (always on top, own layer).
        const labels = [];
        const leaders = [];   // leader lines tying displaced labels to atoms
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
            const records = [];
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
                // Direction-aware half-extent: the label is a rectangle, so the
                // offset must clear the box along `base`. max(hw,hh) under-
                // estimates diagonals, letting a corner clip the atom (and
                // lose its leader line) once labels grow.
                const support = hw * Math.abs(Math.cos(base)) +
                    hh * Math.abs(Math.sin(base));
                const off = labelOffset(ownR, support, style.labelDistance);
                records.push({
                    i, atom, text, size, hw, hh, off, base, ownR,
                    depth: atom.depth, score: 0,
                });
            }
            // Direction × distance search: two escape rings × twelve
            // directions, scored by the fraction of the label's area
            // covered by atoms / bonds / placed labels, plus a small
            // penalty per ring so labels stay as close as a free spot
            // allows. The cap (~one label width beyond the preferred
            // distance) keeps every label beside its atom; a leader line
            // bridges any remaining gap. Mirrors ThreeViewer._labelScore.
            const search = (rec) => {
                let best = null, bestScore = Infinity;
                const area = rec.hw * rec.hh;
                const step = Math.max(rec.hw, rec.hh) + 2;
                for (let ring = 0; ring < 2; ring++) {
                    const rad = rec.off + ring * step;
                    for (let k = 0; k < 12; k++) {
                        const ang = rec.base + k * Math.PI / 6;
                        const lx = rec.atom.px + Math.cos(ang) * rad;
                        const ly = rec.atom.py + Math.sin(ang) * rad;
                        let score = ring * 0.6;
                        for (let j = 0; j < atoms.length; j++) {
                            if (j === rec.i) continue;
                            const o = atoms[j];
                            const or = drawR[j] || o.rPx || 2;
                            const ox = rec.hw + or - Math.abs(lx - o.px);
                            const oy = rec.hh + or - Math.abs(ly - o.py);
                            if (ox > 0 && oy > 0) score += (ox * oy) / area;
                        }
                        for (const s of bondSegs) {
                            if (segDist(lx, ly, s) < rec.hh + s.w / 2 + 1) score += 0.75;
                        }
                        for (const p of placed) {
                            if (p.rec === rec) continue;
                            const ox = rec.hw + p.hw - Math.abs(lx - p.x);
                            const oy = rec.hh + p.hh - Math.abs(ly - p.y);
                            if (ox > 0 && oy > 0) score += 1.5 * (ox * oy) / area;
                        }
                        if (score < bestScore) { bestScore = score; best = { x: lx, y: ly }; }
                    }
                }
                return { best, score: bestScore };
            };
            for (const rec of records) {
                let best, score = 0;
                if (style.labelOptimize === false) {
                    // Fixed radial placement (mirrors the 3D viewer's
                    // "Optimize placement" being off): no collision search.
                    best = { x: rec.atom.px + Math.cos(rec.base) * rec.off,
                             y: rec.atom.py + Math.sin(rec.base) * rec.off };
                } else {
                    const r = search(rec);
                    best = r.best;
                    score = rec.score = r.score;
                }
                rec.placed = { x: best.x, y: best.y, hw: rec.hw, hh: rec.hh, rec };
                rec.label = {
                    type: 'label', depth: rec.depth,
                    x: best.x, y: best.y,
                    text: rec.text, size: rec.size,
                };
                placed.push(rec.placed);
                labels.push(rec.label);
            }
            if (style.labelOptimize !== false) {
                // Refinement: re-place the labels that still overlap
                // something, worst first, now that all others are final.
                const retry = records.filter(r => r.score > 0)
                    .sort((a, b) => b.score - a.score);
                for (const rec of retry) {
                    const { best, score } = search(rec);
                    rec.score = score;
                    rec.placed.x = best.x; rec.placed.y = best.y;
                    rec.label.x = best.x; rec.label.y = best.y;
                }
            }
            // Leader lines: every label gets a thin line back to its atom
            // (toggle: labelLeaders), so the drawing reads consistently
            // without the user moving anything by hand.
            if (style.labelLeaders !== false) {
                for (const rec of records) {
                    const seg = leaderSegment(rec.atom.px, rec.atom.py, rec.ownR,
                        rec.label.x, rec.label.y, rec.hw, rec.hh);
                    if (seg) leaders.push({
                        x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2,
                        color: style.labelColor ?? '#000000',
                        width: style.leaderWidth ?? 0.7,
                    });
                }
            }
        }

        // Painter's algorithm: far first; ties -> ellipsoids, sticks, spheres.
        items.sort((p, q) => (q.depth - p.depth) || (p.prio - q.prio));
        labels.sort((p, q) => q.depth - p.depth);

        return {
            width, height, items, labels, leaders, sphereLight,
            stats: { atoms: atoms.length, bonds: bonds.length },
        };
    }

    // --- helpers ---------------------------------------------------------------

    // Stable identity key for an expanded atom — identical format to
    // ThreeViewer._atomKey so the viewer's hidden/selected sets map onto the
    // SVG pipeline's expanded atoms.
    static atomKey(a) {
        return `${a.element}|${a.label || ''}|${a.cart[0].toFixed(3)},${a.cart[1].toFixed(3)},${a.cart[2].toFixed(3)}`;
    }

    // Whole-molecule cell content. Connected components over the FULL expanded
    // set (bonds within one symmetry copy only — dashed symmetry contacts are
    // skipped so neighbouring molecules never merge) are individual molecule
    // copies. A component is drawn complete iff its centroid falls inside the
    // (super)cell, giving ~Z neat whole molecules in the box with only slight
    // face overflow — no dangling bonds, no lone clipped atoms. Shared by the
    // SVG and WebGL paths.
    static selectWholeMolecules(atoms, bonds, crystal, lo, hi) {
        const parent = new Array(atoms.length);
        for (let i = 0; i < atoms.length; i++) parent[i] = i;
        const find = (x) => {
            while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
            return x;
        };
        for (const b of bonds) {
            const A = atoms[b.a], B = atoms[b.b];
            if (A.symTag !== B.symTag || A.molTag !== B.molTag) continue;
            const ra = find(b.a), rb = find(b.b);
            if (ra !== rb) parent[ra] = rb;
        }
        const comps = new Map();
        for (let i = 0; i < atoms.length; i++) {
            const r = find(i);
            let list = comps.get(r);
            if (!list) comps.set(r, list = []);
            list.push(i);
        }
        for (const idx of comps.values()) {
            let X = 0, Y = 0, Z = 0;
            for (const i of idx) { X += atoms[i].cart[0]; Y += atoms[i].cart[1]; Z += atoms[i].cart[2]; }
            const f = crystal.cartToFrac(X / idx.length, Y / idx.length, Z / idx.length);
            const inside = f.x >= lo[0] && f.x <= hi[0] &&
                           f.y >= lo[1] && f.y <= hi[1] &&
                           f.z >= lo[2] && f.z <= hi[2];
            for (const i of idx) atoms[i].visible = inside;
        }
    }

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
                        // HETATM flag — the cartoon's showLigands overlay
                        // draws these residues as ball & stick on top.
                        het: atom.het,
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
