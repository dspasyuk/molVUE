// Headless smoke test: parse samples, build scenes, write SVG files.
// Run with: node tests/render-test.js

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { MolVue } from '../src/js/MolVue.js';
import { Camera } from '../src/js/render/Camera.js';
import { buildRibbon, buildNucleic } from '../src/js/render/Ribbon.js';
import { eigenSymmetric3x3 } from '../src/js/core/Eigen.js';
import { setPngDpi } from '../src/js/core/PngDpi.js';
import { schemeColor, ElementData, luminance, rainbowColor } from '../src/js/core/ElementData.js';
import { labelOffset } from '../src/js/render/SceneBuilder.js';

mkdirSync('tests/output', { recursive: true });

// Reuse the demo samples by parsing the demo module's builders inline
// (kept simple: define minimal structures here).
function benzene() {
    const a = 18;
    const lines = [
        'data_benzene',
        `_cell_length_a ${a}`, `_cell_length_b ${a}`, `_cell_length_c ${a}`,
        '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
        '_symmetry_space_group_name_H-M P 1',
        'loop_',
        '_atom_site_label', '_atom_site_type_symbol',
        '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
    ];
    for (let k = 0; k < 6; k++) {
        const ang = (k * 60) * Math.PI / 180;
        lines.push(`C${k + 1} C ${(0.5 + 1.39 * Math.cos(ang) / a).toFixed(5)} ${(0.5 + 1.39 * Math.sin(ang) / a).toFixed(5)} 0.5`);
        lines.push(`H${k + 1} H ${(0.5 + 2.48 * Math.cos(ang) / a).toFixed(5)} ${(0.5 + 2.48 * Math.sin(ang) / a).toFixed(5)} 0.5`);
    }
    return lines.join('\n');
}

let failures = 0;
function check(name, cond, extra = '') {
    if (cond) console.log(`  ok  ${name}`);
    else { console.error(`  FAIL ${name} ${extra}`); failures++; }
}

// --- 0. Eigen-decomposition correctness ----------------------------------------
// The trigonometric 3×3 symmetric eigen-solver drives every thermal ellipsoid
// (WebGL + SVG). A mis-scaled formula once over-stretched the axes and rendered
// flat "pancake" ellipsoids, so pin it to the defining properties of an
// eigen-decomposition: Σλ = trace, Πλ = det, and A·v = λ·v for every pair.
console.log('eigen solver');
{
    // U is row-major symmetric: [u00,u01,u02, u01,u11,u12, u02,u12,u22].
    const verify = (name, U, expected) => {
        const { values, vectors } = eigenSymmetric3x3(U);
        const m = [U[0], U[1], U[2], U[1], U[4], U[5], U[2], U[5], U[8]];
        const tr = m[0] + m[4] + m[8];
        const det = m[0] * (m[4] * m[8] - m[5] * m[5])
                  - m[1] * (m[1] * m[8] - m[5] * m[2])
                  + m[2] * (m[1] * m[5] - m[4] * m[2]);
        const sum = values[0] + values[1] + values[2];
        const prod = values[0] * values[1] * values[2];
        check(`${name}: Σλ = trace`, Math.abs(sum - tr) < 1e-9, `${sum} vs ${tr}`);
        check(`${name}: Πλ = det`, Math.abs(prod - det) < 1e-9, `${prod} vs ${det}`);
        let res = 0;
        for (let i = 0; i < 3; i++) {
            const v = vectors[i], l = values[i];
            const Av = [m[0]*v[0] + m[1]*v[1] + m[2]*v[2],
                        m[1]*v[0] + m[4]*v[1] + m[5]*v[2],
                        m[2]*v[0] + m[5]*v[1] + m[8]*v[2]];
            res = Math.max(res, Math.hypot(Av[0]-l*v[0], Av[1]-l*v[1], Av[2]-l*v[2]));
        }
        check(`${name}: A·v = λ·v`, res < 1e-6, `residual ${res}`);
        if (expected) {
            const got = [...values].sort((a, b) => b - a);
            const exp = [...expected].sort((a, b) => b - a);
            check(`${name}: matches known spectrum`,
                got.every((v, i) => Math.abs(v - exp[i]) < 1e-6),
                `${got.map(v => v.toFixed(4))} vs ${exp.map(v => v.toFixed(4))}`);
        }
        return values;
    };

    // C13 from publish(18).cif — the atom that rendered as a flat pancake.
    const c13 = verify('C13',
        [0.134, 0.008, 0.008, 0.008, 0.064, 0.005, 0.008, 0.005, 0.036]);
    check('C13: all eigenvalues positive', c13.every(v => v > 0), JSON.stringify(c13));

    // Known spectrum: decoupled z (λ=2) plus block [4,1;1,3] → 3.5 ± √1.25.
    verify('known', [4, 1, 0, 1, 3, 0, 0, 0, 2],
        [3.5 + Math.sqrt(1.25), 3.5 - Math.sqrt(1.25), 2]);

    // A near-isotropic tensor must stay near-spherical (axes ratio ≈ 1).
    const iso = verify('iso',
        [0.05, 0.001, 0.001, 0.001, 0.049, 0.001, 0.001, 0.001, 0.048]);
    const ax = iso.map(v => Math.sqrt(Math.max(v, 0)));
    check('iso: near-spherical (min/max > 0.9)', Math.min(...ax) / Math.max(...ax) > 0.9);
}

// --- 1. Benzene, ball & stick -------------------------------------------------
console.log('benzene / ballstick');
{
    const mv = new MolVue({ width: 800, height: 600 });
    const s = mv.load(benzene());
    check('parsed 12 atoms', s.atoms.length === 12, `got ${s.atoms.length}`);
    const svg = mv.render();
    check('svg produced', svg.startsWith('<svg') && svg.includes('</svg>'));
    check('has 12 bonds', mv.lastScene.stats.bonds === 12, `got ${mv.lastScene.stats.bonds}`);
    writeFileSync('tests/output/benzene-ballstick.svg', svg);

    mv.setStyle({ representation: 'spacefill' });
    writeFileSync('tests/output/benzene-spacefill.svg', mv.render());

    mv.setStyle({ representation: 'wire', showLabels: 'element' });
    writeFileSync('tests/output/benzene-wire-labeled.svg', mv.render());
}

// --- 1b. Hide-hydrogen-labels option -------------------------------------------
// benzene() carries 6 C + 6 H, labelled C1-C6 / H1-H6. With cif labels on,
// every atom gets a label by default; hideHydrogenLabels must drop only the
// H ones and leave the C labels (and the atoms themselves) untouched.
console.log('hide hydrogen labels');
{
    const mv = new MolVue({ width: 600, height: 500 });
    mv.load(benzene());
    mv.setStyle({ representation: 'sticks', showLabels: 'cif', hideHydrogenLabels: false });
    let labels = mv.buildScene().labels;
    check('H labels shown by default', labels.filter(l => /^H\d/.test(l.text)).length === 6);
    check('C labels shown', labels.filter(l => /^C\d/.test(l.text)).length === 6);

    mv.setStyle({ hideHydrogenLabels: true });
    labels = mv.buildScene().labels;
    check('H labels hidden when toggled on', labels.filter(l => /^H\d/.test(l.text)).length === 0);
    check('C labels unaffected', labels.filter(l => /^C\d/.test(l.text)).length === 6);
    check('H atoms still drawn (only labels hidden)',
        mv.lastScene.stats.atoms === 12, `got ${mv.lastScene.stats.atoms}`);
}

// --- 1c. Label colour -------------------------------------------------------------
// The label group's fill follows style.labelColor in the SVG export.
console.log('label colour');
{
    const mv = new MolVue({ width: 600, height: 500 });
    mv.load(benzene());
    mv.setStyle({ representation: 'sticks', showLabels: 'element' });
    const svg = mv.render();
    const labelGroup = (svg.match(/<g [^>]*text-anchor="middle"[^>]*>/) || [''])[0];
    check('default label ink is black', /fill="#000000"/.test(labelGroup));
    check('label group carries a white halo',
        /stroke="#ffffff"/.test(labelGroup) && /paint-order="stroke"/.test(labelGroup));
    mv.setStyle({ labelColor: '#cc0000' });
    const redGroup = (mv.render().match(/<g [^>]*text-anchor="middle"[^>]*>/) || [''])[0];
    check('svg label group uses style.labelColor', /fill="#cc0000"/.test(redGroup));
}

// --- 1d. Label distance semantics ---------------------------------------------
// 0 = label on the atom; ≥4 = px gap between atom edge and label edge.
console.log('label distance');
{
    check('distance 0 puts the label on the atom', labelOffset(8, 6, 0) === 0);
    check('distance >= 4 is the atom-edge to label-edge gap',
        labelOffset(8, 6, 4) === 18 && labelOffset(8, 6, 10) === 24);
    check('ramp is continuous at the default',
        Math.abs(labelOffset(8, 6, 4) - (8 + 6 + 4) * (4 / 4)) < 1e-9);
    check('ramp stays inside the atom below the default',
        labelOffset(8, 6, 1) < 8 && labelOffset(8, 6, 3) > labelOffset(8, 6, 1));
}

// --- 1e. Label placement optimisation ------------------------------------------
// On a dense structure the optimised pass must overlap its labels far less
// than the fixed radial placement (bundled example CIF, 51 atoms).
console.log('label placement');
{
    const cif = readFileSync(new URL('../src/assets/example.cif', import.meta.url), 'utf8');
    const overlapMass = (svg) => {
        const size = 14;
        const ls = [...svg.matchAll(/<text x="(-?[\d.]+)" y="(-?[\d.]+)">([^<]*)<\/text>/g)]
            .map(m => ({ x: +m[1], y: +m[2], t: m[3] }));
        let mass = 0;
        for (let i = 0; i < ls.length; i++)
            for (let j = i + 1; j < ls.length; j++) {
                const hw = size * (0.3 + 0.16 * ls[i].t.length);
                const hh = size * 0.55 + 1;
                const ox = hw + size * (0.3 + 0.16 * ls[j].t.length) -
                    Math.abs(ls[i].x - ls[j].x);
                const oy = hh * 2 - Math.abs(ls[i].y - ls[j].y);
                if (ox > 0 && oy > 0) mass += ox * oy / (hw * hh);
            }
        return { mass, n: ls.length };
    };
    const render = (optimize) => {
        const mv = new MolVue({ width: 900, height: 700 });
        mv.load(cif);
        mv.setStyle({ representation: 'ballstick', showLabels: 'cif',
                      labelSize: 14, labelOptimize: optimize });
        return overlapMass(mv.render());
    };
    const fixed = render(false);
    const opt = render(true);
    check('optimised pass emits every label', opt.n === fixed.n && opt.n > 40,
        `fixed ${fixed.n} vs opt ${opt.n}`);
    check('optimised placement overlaps far less than fixed radial',
        opt.mass < fixed.mass * 0.5, `fixed ${fixed.mass} vs opt ${opt.mass}`);
    // Leader lines: displaced labels get one back to their atom; labels
    // sitting on the atom need none.
    const mvL = new MolVue({ width: 900, height: 700 });
    mvL.load(cif);
    mvL.setStyle({ representation: 'ballstick', showLabels: 'cif', labelDistance: 40 });
    mvL.render();
    check('every displaced label gets a leader line',
        mvL.lastScene.leaders.length === mvL.lastScene.labels.length,
        `${mvL.lastScene.leaders.length} leaders / ${mvL.lastScene.labels.length} labels`);
    const mvN = new MolVue({ width: 900, height: 700 });
    mvN.load(cif);
    mvN.setStyle({ representation: 'ballstick', showLabels: 'cif', labelDistance: 0 });
    mvN.render();
    check('labels on the atom need no leader',
        mvN.lastScene.leaders.length === 0,
        `got ${mvN.lastScene.leaders.length}`);
    // Consistency: with leader lines on, every label at the default distance
    // gets one too; the toggle switches them all off.
    const mvC = new MolVue({ width: 900, height: 700 });
    mvC.load(cif);
    mvC.setStyle({ representation: 'ballstick', showLabels: 'cif' });
    mvC.render();
    check('leader lines are consistent at the default distance',
        mvC.lastScene.leaders.length === mvC.lastScene.labels.length,
        `${mvC.lastScene.leaders.length} leaders / ${mvC.lastScene.labels.length} labels`);
    mvC.setStyle({ labelLeaders: false });
    mvC.render();
    check('leader lines toggle off completely',
        mvC.lastScene.leaders.length === 0,
        `got ${mvC.lastScene.leaders.length}`);
}

// --- 1f. Export view basis (WYSIWYG orientation sync) ---------------------------
// The app mirrors the WebGL viewer's pose into the SVG pipeline via
// ThreeViewer.getViewBasis() → mv.setView({ basis }) → Camera.setBasis().
// A regression once made every export come out in the default view no matter
// how the model was rotated, so pin the basis math and the end-to-end effect.
console.log('export view basis sync');
{
    // setBasis(right, up, view) of an azimuth/elevation pose must project
    // exactly like the equivalent setAngles pose.
    const az = 25, el = 20, R = Math.PI / 180;
    const ca = Math.cos(az * R), sa = Math.sin(az * R);
    const ce = Math.cos(el * R), se = Math.sin(el * R);
    const camA = new Camera({ azimuth: az, elevation: el });
    const camB = new Camera();
    camB.setBasis([-sa, ca, 0], [-se * ca, -se * sa, ce], [ce * ca, ce * sa, se]);
    const pt = [3.1, -2.2, 7.7];
    const a = camA.project(...pt), b = camB.project(...pt);
    check('setBasis ≡ setAngles projection',
        Math.abs(a.sx - b.sx) < 1e-9 && Math.abs(a.sy - b.sy) < 1e-9
        && Math.abs(a.depth - b.depth) < 1e-9,
        `${a.sx},${a.sy},${a.depth} vs ${b.sx},${b.sy},${b.depth}`);
    check('azimuth/elevation re-derived from the basis',
        Math.abs(camB.azimuth - az) < 1e-9 && Math.abs(camB.elevation - el) < 1e-9);

    // Roll — unreachable for azimuth/elevation — must survive: view from +Z
    // with the screen right axis along +Y puts model +X at screen DOWN.
    const camR = new Camera();
    camR.setBasis([0, 1, 0], [-1, 0, 0], [0, 0, 1]);
    const r = camR.project(1, 0, 0);
    check('rolled basis projects +X to sy=+1 (90° screen roll)',
        Math.abs(r.sx) < 1e-12 && Math.abs(r.sy - 1) < 1e-12 && Math.abs(r.depth) < 1e-12);

    // Non-normalised input is cleaned up (Gram–Schmidt against `view`).
    const camN = new Camera();
    camN.setBasis([0, 2, 0], [-5, 0, 0.3], [0, 0, 3]);
    const len = (v) => Math.hypot(...v);
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    check('basis is normalised and orthogonal after setBasis',
        Math.abs(len(camN.right) - 1) < 1e-12 && Math.abs(len(camN.up) - 1) < 1e-12
        && Math.abs(len(camN.view) - 1) < 1e-12
        && Math.abs(dot(camN.right, camN.view)) < 1e-12
        && Math.abs(dot(camN.up, camN.view)) < 1e-12
        && Math.abs(dot(camN.right, camN.up)) < 1e-12);

    // End-to-end: the exported SVG must react to an orientation change —
    // the reported bug ("reorienting has no effect on the saved image").
    const mv = new MolVue({ width: 400, height: 400 });
    mv.load(benzene());
    const before = mv.render();
    mv.setView({ basis: { right: [0, 1, 0], up: [-1, 0, 0], view: [0, 0, 1] } });
    const after = mv.render();
    check('exported SVG changes when the view basis changes', before !== after);
    writeFileSync('tests/output/benzene-basis-topdown.svg', after);
}

// --- 2. Symmetry expansion (P21/c) ----------------------------------------------
console.log('P21/c symmetry expansion');
{
    const mv = new MolVue({ width: 900, height: 700 });
    const cif = [
        'data_model', '_cell_length_a 6.842', '_cell_length_b 9.317', '_cell_length_c 12.054',
        '_cell_angle_alpha 90', '_cell_angle_beta 102.63', '_cell_angle_gamma 90',
        '_symmetry_space_group_name_H-M P 21/c',
        'loop_', '_symmetry_equiv_pos_as_xyz',
        'x,y,z', '-x,y+1/2,-z+1/2', '-x,-y,-z', 'x,-y+1/2,z+1/2',
        'loop_', '_atom_site_label', '_atom_site_type_symbol',
        '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
        'C1 C 0.1042 0.1531 0.2487',
        'C2 C 0.2187 0.1824 0.3312',
        'O1 O 0.3241 0.1057 0.3985',
        'N1 N 0.0512 0.2836 0.3791',
    ].join('\n');
    mv.load(cif);
    check('4 symmetry ops', mv.structure.symmetry.length === 4);
    mv.setStyle({ showCell: true });   // packing view requires the cell view
    mv.render();
    // 4 asymmetric atoms x 4 ops, clipped to the cell -> expect ~16
    check('expanded atoms ~16', mv.lastScene.stats.atoms >= 12 && mv.lastScene.stats.atoms <= 20,
        `got ${mv.lastScene.stats.atoms}`);
    writeFileSync('tests/output/p21c-cell.svg', mv.render());

    mv.setStyle({ supercell: [1, 1, 0] });
    const svg = mv.render();
    check('supercell expands', mv.lastScene.stats.atoms > 16, `got ${mv.lastScene.stats.atoms}`);
    writeFileSync('tests/output/p21c-packing.svg', svg);
}

// --- 2b. Dashed symmetry bonds (P -1, bond across a lattice translation) ----
console.log('dashed symmetry bonds');
{
    const mv = new MolVue({ width: 700, height: 500 });
    const cif = [
        'data_dimer', '_cell_length_a 4', '_cell_length_b 4', '_cell_length_c 4',
        '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
        '_symmetry_space_group_name_H-M P -1',
        'loop_', '_atom_site_label', '_atom_site_type_symbol',
        '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
        'Cl1 Cl 0.2 0.5 0.5',
    ].join('\n');
    mv.load(cif);
    mv.setStyle({ showCell: true });   // inversion mate only exists after expansion
    const svg = mv.render();
    // Cl at 0.2 and its inversion mate at 0.8 (2.4 Å apart) bond across the
    // translation boundary -> must be drawn dashed.
    check('dashed bond emitted', svg.includes('stroke-dasharray'));
    writeFileSync('tests/output/p-1-dashed.svg', svg);
}

// --- 3. Anisotropic ellipsoids ---------------------------------------------------
console.log('thermal ellipsoids');
{
    const mv = new MolVue({ width: 800, height: 600 });
    const cif = [
        'data_aniso', '_cell_length_a 10', '_cell_length_b 10', '_cell_length_c 10',
        '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
        '_symmetry_space_group_name_H-M P 1',
        'loop_', '_atom_site_label', '_atom_site_type_symbol',
        '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
        'C1 C 0.5 0.5 0.5',
        'loop_', '_atom_site_aniso_label', '_atom_site_aniso_U11', '_atom_site_aniso_U22',
        '_atom_site_aniso_U33', '_atom_site_aniso_U12', '_atom_site_aniso_U13', '_atom_site_aniso_U23',
        'C1 0.0210 0.0185 0.0195 0.0012 -0.0008 0.0005',
    ].join('\n');
    mv.load(cif);
    check('aniso attached', !!mv.structure.atoms[0].aniso);
    mv.setStyle({ representation: 'ortep' });
    const svg = mv.render();
    check('ellipse emitted', svg.includes('<ellipse'));
    writeFileSync('tests/output/ellipsoid.svg', svg);
}

// --- 3c. SHELX/CIF1 aniso spelling + label matching ----------------------------
console.log('SHELX aniso (U_11) + label match');
{
    const mv = new MolVue({ width: 800, height: 600 });
    // SHELX writes _atom_site_aniso_U_11 (underscore between U and the
    // indices), unlike mmCIF's _atom_site_aniso_U11. The aniso loop also
    // lists only the anisotropic atoms (H stays Uiso-only) and in a different
    // order than the atom_site loop, so tensors must be matched by label.
    const cif = [
        'data_shelx_aniso', '_cell_length_a 10', '_cell_length_b 10', '_cell_length_c 10',
        '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
        'loop_', '_atom_site_label', '_atom_site_type_symbol',
        '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
        '_atom_site_U_iso_or_equiv',
        'C1 C 0.5 0.5 0.5 0.020',
        'H1 H 0.6 0.5 0.5 0.030',
        'C2 C 0.4 0.5 0.5 0.020',
        'loop_', '_atom_site_aniso_label', '_atom_site_aniso_U_11', '_atom_site_aniso_U_22',
        '_atom_site_aniso_U_33', '_atom_site_aniso_U_12', '_atom_site_aniso_U_13',
        '_atom_site_aniso_U_23',
        'C2 0.0210 0.0180 0.0190 0.0010 -0.0010 0.0010',
        'C1 0.0150 0.0140 0.0160 0.0020 0.0000 -0.0010',
    ].join('\n');
    mv.load(cif);
    const byLabel = Object.fromEntries(mv.structure.atoms.map(a => [a.label, a]));
    check('SHELX U_11: C1 aniso attached', !!byLabel.C1.aniso);
    check('SHELX U_11: C2 aniso attached', !!byLabel.C2.aniso);
    check('SHELX U_11: H (Uiso-only) has no aniso', !byLabel.H1.aniso);
    // Matched by label, not position: C1's tensor is C1's row (0.0150), not
    // the aniso loop's first row (C2's 0.0210). Positional matching would
    // mis-assign here because the loop order differs from atom_site order.
    check('SHELX U_11: matched by label, not position',
        Math.abs(byLabel.C1.aniso[0] - 0.0150) < 1e-9 &&
        Math.abs(byLabel.C2.aniso[0] - 0.0210) < 1e-9);
}

// --- 3b. ORTEP figure mode ------------------------------------------------------
console.log('ORTEP figure');
{
    const mv = new MolVue({ width: 900, height: 700 });
    // reuse the P21/c model with ADPs
    const cif = [
        'data_ortep', '_cell_length_a 6.842', '_cell_length_b 9.317', '_cell_length_c 12.054',
        '_cell_angle_alpha 90', '_cell_angle_beta 102.63', '_cell_angle_gamma 90',
        '_symmetry_space_group_name_H-M P 21/c',
        'loop_', '_symmetry_equiv_pos_as_xyz',
        'x,y,z', '-x,y+1/2,-z+1/2', '-x,-y,-z', 'x,-y+1/2,z+1/2',
        'loop_', '_atom_site_label', '_atom_site_type_symbol',
        '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
        'C1 C 0.1042 0.1531 0.2487',
        'C2 C 0.2187 0.1824 0.3312',
        'O1 O 0.3241 0.1057 0.3985',
        'N1 N 0.0512 0.2836 0.3791',
        'loop_', '_atom_site_aniso_label', '_atom_site_aniso_U11', '_atom_site_aniso_U22',
        '_atom_site_aniso_U33', '_atom_site_aniso_U12', '_atom_site_aniso_U13', '_atom_site_aniso_U23',
        'C1 0.0162 0.0141 0.0155 0.0012 -0.0008 0.0006',
        'C2 0.0171 0.0138 0.0163 0.0009 -0.0011 0.0004',
        'O1 0.0212 0.0165 0.0198 0.0015 -0.0019 0.0008',
        'N1 0.0158 0.0149 0.0151 0.0008 -0.0006 0.0005',
    ].join('\n');
    mv.load(cif);
    mv.setStyle({
        representation: 'ortep', showHydrogens: false, showCell: false,
        showLabels: 'cif', bondStyle: 'uniform', bondColor: '#000000',
        bondMode: 'distance', depthShade: 0,
    });
    const svg = mv.render();
    check('ORTEP: ellipsoids emitted', svg.includes('<ellipse'));
    check('ORTEP: cif labels emitted', svg.includes('>C1<') || svg.includes('>O1<'));
    check('ORTEP: uniform black bonds', svg.includes('stroke="#000000"'));
    writeFileSync('tests/output/ortep-figure.svg', svg);
}

// --- 4. PDB round trip -------------------------------------------------------------
console.log('PDB parsing');
{
    const pdb = [
        'CRYST1   5.6400   5.6400   5.6400  90.00  90.00  90.00 P 1',
        'ATOM      1  Na  Na A   1       0.000   0.000   0.000  1.00 20.00          Na  1+',
        'ATOM      2  Cl  Cl A   1       2.820   0.000   0.000  1.00 20.00          Cl  1-',
        'END',
    ].join('\n');
    const mv = new MolVue();
    const s = mv.load(pdb);
    check('pdb parsed', s.atoms.length === 2, `got ${s.atoms.length}`);
    check('cell detected', s.cellIsReal);
    const svg = mv.render();
    check('pdb svg ok', svg.includes('</svg>'));
}

// --- 4b. mmCIF macro-molecule (protein) parsing -------------------------------
console.log('mmCIF protein parsing');
{
    // Minimal cryo-EM-style mmCIF: CA-only backbone, dummy 1x1x1 cell, a
    // deposited helix (_struct_conf, residues 2-6) and strand
    // (_struct_sheet_range, residues 8-10). Mirrors the PDB ribbon test so
    // the parser's residue/secondary-structure extraction is exercised.
    const caRow = (id, resSeq, x, y) =>
        `ATOM   ${id}  C  CA  ALA A ${resSeq}  ${x} ${y} 0.000 1.00 20.00 ${resSeq} ALA A 1`;
    const lines = [
        'data_test',
        '_cell.length_a 1.0', '_cell.length_b 1.0', '_cell.length_c 1.0',
        '_cell.angle_alpha 90.0', '_cell.angle_beta 90.0', '_cell.angle_gamma 90.0',
        'loop_',
        '_atom_site.group_PDB', '_atom_site.id', '_atom_site.type_symbol',
        '_atom_site.label_atom_id', '_atom_site.label_comp_id',
        '_atom_site.label_asym_id', '_atom_site.label_seq_id',
        '_atom_site.Cartn_x', '_atom_site.Cartn_y', '_atom_site.Cartn_z',
        '_atom_site.occupancy', '_atom_site.B_iso_or_equiv',
        '_atom_site.auth_seq_id', '_atom_site.auth_comp_id',
        '_atom_site.auth_asym_id', '_atom_site.pdbx_PDB_model_num',
    ];
    for (let i = 1; i <= 12; i++) {
        lines.push(caRow(i, i, (i * 3.8).toFixed(3), (i * 0.7).toFixed(3)));
    }
    lines.push(
        'loop_',
        '_struct_conf.conf_type_id', '_struct_conf.id',
        '_struct_conf.beg_auth_asym_id', '_struct_conf.beg_auth_seq_id',
        '_struct_conf.end_auth_asym_id', '_struct_conf.end_auth_seq_id',
        'HELX_RP H1 A 2 A 6',
        'loop_',
        '_struct_sheet_range.sheet_id', '_struct_sheet_range.id',
        '_struct_sheet_range.beg_auth_asym_id', '_struct_sheet_range.beg_auth_seq_id',
        '_struct_sheet_range.end_auth_asym_id', '_struct_sheet_range.end_auth_seq_id',
        'S1 S1 A 8 A 10',
    );

    const mv = new MolVue();
    const s = mv.load(lines.join('\n'), { format: 'cif' });
    check('mmcif parsed', s.atoms.length === 12, `got ${s.atoms.length}`);
    check('mmcif residue fields',
        s.atoms[0].resName === 'ALA' && s.atoms[0].chain === 'A' && s.atoms[0].resSeq === 1,
        JSON.stringify(s.atoms[0]));
    const ss = s.atoms.map(a => a.ss).join('');
    check('mmcif helix ss', ss[1] === 'h' && ss[5] === 'h', ss);
    check('mmcif strand ss', ss[7] === 'e' && ss[9] === 'e', ss);
    check('mmcif coil ss', ss[0] === 'c' && ss[6] === 'c' && ss[11] === 'c', ss);

    // The ribbon must trace the backbone (the old parser produced zero quads
    // because chain/resSeq were missing → blank cartoon canvas).
    const { Crystal } = await import('../src/js/core/Crystal.js');
    const crystal = new Crystal(s.cell);
    const atoms = s.atoms.map(a => ({ ...a, cart: crystal.fracToCart(a.x, a.y, a.z) }));
    const quads = buildRibbon(atoms, { cartoonStyle: 'cartoon' });
    check('mmcif ribbon quads', quads.length > 0, `got ${quads.length}`);
    const isArrow = (q) => q.pts[2][0] === q.pts[3][0]
        && q.pts[2][1] === q.pts[3][1] && q.pts[2][2] === q.pts[3][2];
    check('mmcif strand arrowhead', quads.filter(isArrow).length === 1,
        `got ${quads.filter(isArrow).length}`);

    // End-to-end: switching a loaded mmCIF protein to cartoon must draw, not
    // leave a blank canvas.
    mv.setStyle({ representation: 'ribbon' });
    const svg = mv.render();
    const polys = (svg.match(/<polygon/g) || []).length;
    check('mmcif ribbon svg polygons', polys > 0, `got ${polys}`);
    check('mmcif ribbon svg has no ellipsoids',
        !svg.includes('<ellipse') && !svg.includes('<circle'));
}

// --- 5. Ribbon (cartoon) representation ---------------------------------------
console.log('Ribbon / cartoon');
{
    // Mini PDB: CA-only backbone, deposited helix (residues 2-6) and strand
    // (residues 8-10). Fixed-width columns follow the PDB spec.
    const caLine = (serial, resSeq, x, y) =>
        'ATOM  ' + String(serial).padStart(5) + '  CA ' + ' ' + 'ALA ' + 'A' +
        String(resSeq).padStart(4) + ' ' + '   ' + x.padStart(8) + y.padStart(8) +
        '0.000'.padStart(8) + ' 1.00' + ' 20.00' + ' '.repeat(10) + 'C ';
    const lines = ['CRYST1   60.000   60.000   60.000  90.00  90.00  90.00 P 1'];
    for (let i = 1; i <= 12; i++) {
        lines.push(caLine(i * 2, i, (i * 3.8).toFixed(3), (i * 0.7).toFixed(3)));
    }
    lines.push('HELIX    1  AA ALA A    2  ALA A    6  1');
    lines.push('SHEET    1  AA ALA A    8  ALA A   10  1');
    lines.push('END');

    const mv = new MolVue();
    const s = mv.load(lines.join('\n'));
    const ss = s.atoms.map(a => a.ss);
    check('pdb residue fields',
        s.atoms[0].resName === 'ALA' && s.atoms[0].chain === 'A' && s.atoms[0].resSeq === 1);
    check('helix ss assigned', ss[1] === 'h' && ss[5] === 'h', ss.join(''));
    check('strand ss assigned', ss[7] === 'e' && ss[9] === 'e');
    check('coil ss default', ss[0] === 'c' && ss[6] === 'c' && ss[11] === 'c');

    const atoms = s.atoms.map(a => ({
        ...a, cart: [a.x * 60, a.y * 60, a.z * 60],   // fractional → Å (60 Å cell)
    }));
    // ss string: c hhhhh c eee c c (helix 2-6, strand 8-10). The station
    // walk splines within uniform runs (same ss, same cross-section kind)
    // and uses node stations at ss changes, so every style shares the same
    // 40 stations / 39 transitions (SUB=5 per segment, node stations not
    // duplicated at run ends):
    //   cartoon: 27 tube-tube transitions × SIDES(12) + 2 tube↔flat
    //            bridges + 10 flat + 1 arrowhead = 337
    //   ribbon:  39 flat + 1 arrowhead = 40
    //   carty:   39 tube transitions × 12 + 1 arrowhead = 469
    //   trace:   39 tube transitions × 12, no arrowhead = 468
    const counts = {};
    for (const st of ['cartoon', 'ribbon', 'carty', 'trace']) {
        counts[st] = buildRibbon(atoms, { cartoonStyle: st });
    }
    check('cartoon quads', counts.cartoon.length === 337, `got ${counts.cartoon.length}`);
    check('ribbon quads', counts.ribbon.length === 40, `got ${counts.ribbon.length}`);
    check('carty quads', counts.carty.length === 469, `got ${counts.carty.length}`);
    check('trace quads (no arrowhead)', counts.trace.length === 468, `got ${counts.trace.length}`);
    const isArrow = (q) => q.pts[2][0] === q.pts[3][0]
        && q.pts[2][1] === q.pts[3][1] && q.pts[2][2] === q.pts[3][2];
    check('arrowheads only where expected',
        counts.cartoon.filter(isArrow).length === 1 &&
        counts.ribbon.filter(isArrow).length === 1 &&
        counts.carty.filter(isArrow).length === 1 &&
        counts.trace.filter(isArrow).length === 0);
    for (const [st, quads] of Object.entries(counts)) {
        check(`${st} quads are 4 corners`,
            quads.every(q => q.pts.length === 4 && q.pts[0].length === 3));
        check(`${st} quads carry colours`,
            quads.every(q => /^#[0-9a-f]{6}$/i.test(q.color)));
    }

    mv.setStyle({ representation: 'ribbon' });
    const svg = mv.render();
    const polys = (svg.match(/<polygon/g) || []).length;
    check('ribbon svg polygons', polys === 337, `got ${polys}`);
    check('ribbon svg has no ellipsoids/spheres',
        !svg.includes('<ellipse') && !svg.includes('<circle'));
}

// --- 6. Nucleic-acid cartoon (DNA backbone + base plates) -------------------
console.log('Nucleic / DNA');
{
    // Minimal DNA: 4 DA residues, each with phosphate/sugar markers (P, C4',
    // C1' — excluded from the base) plus three base-ring atoms.
    const nucLine = (serial, resSeq, label, x, y) =>
        'ATOM  ' + String(serial).padStart(5) + ' ' + label.padStart(4) + ' ' +
        ' DA ' + 'A' + String(resSeq).padStart(4) + ' ' +
        '   ' + String(x).padStart(8) + String(y).padStart(8) + '0.000'.padStart(8) +
        ' 1.00' + ' 20.00' + ' '.repeat(10) + 'C ';
    const lines = ['CRYST1   60.000   60.000   60.000  90.00  90.00  90.00 P 1'];
    let serial = 1;
    for (let i = 1; i <= 4; i++) {
        const x = i * 3;
        lines.push(nucLine(serial++, i, 'P', x, 0));
        lines.push(nucLine(serial++, i, "C4'", x + 0.5, 1));
        lines.push(nucLine(serial++, i, "C1'", x + 1, 2));
        lines.push(nucLine(serial++, i, 'N1', x + 1.5, 3));
        lines.push(nucLine(serial++, i, 'C2', x + 2.5, 3.5));
        lines.push(nucLine(serial++, i, 'N3', x + 3, 2.5));
    }
    const mv = new MolVue();
    const s = mv.load(lines.join('\n'));
    const atoms = s.atoms.map(a => ({
        ...a, cart: [a.x * 60, a.y * 60, a.z * 60],
    }));
    const quads = buildNucleic(atoms, { ribbonColorMode: 'chain' });
    // backbone: 4 C1' nodes → 16 stations → 15 transitions × SIDES(12) = 180.
    // The fixture's rings are incomplete (N1/C2/N3 only), so each nucleotide
    // takes the fallback path: hexagonal plate (2 quads) + glycosidic
    // connector prism (6 quads) = 8 per nucleotide → 180 + 4×8 = 212.
    check('dna quads built', quads.length === 212, `got ${quads.length}`);
    check('dna quads are 4 corners',
        quads.every(q => q.pts.length === 4));
    check('dna quads carry colours',
        quads.every(q => /^#[0-9a-f]{6}$/i.test(q.color)));
    mv.setStyle({ representation: 'ribbon', showLabels: 'none' });
    const svg = mv.render();
    const polys = (svg.match(/<polygon/g) || []).length;
    check('dna svg polygons', polys === 212, `got ${polys}`);
}

// --- 7. Per-element cartoon sizes (helix / strand / loop / DNA tube) -----------
console.log('Cartoon per-element sizes');
{
    // Straight-line fixtures: a CA trace along the x axis gives a stable
    // frame (u = [0,-1,0], v = [0,0,-1]), so the cross-section extents are
    // exactly readable from the quad vertices: max |y| = rx (band half-width
    // / tube radius), max |z| = ry.
    const trace = (ss, n = 6) => {
        const atoms = [];
        for (let i = 0; i < n; i++) {
            atoms.push({
                label: 'CA', cart: [i * 3.8, 0, 0],
                chain: 'A', resSeq: i + 1, ss,
            });
        }
        return atoms;
    };
    const maxAbs = (quads, idx) =>
        Math.max(...quads.flatMap(q => q.pts.map(p => Math.abs(p[idx]))));
    const near = (a, b) => Math.abs(a - b) < 1e-9;

    // Alpha helix: cartoon cross-section rx 1.2, ry 0.3.
    const h1 = buildRibbon(trace('h'), { cartoonStyle: 'cartoon' });
    const h2 = buildRibbon(trace('h'), { cartoonStyle: 'cartoon', helixScale: 2 });
    check('helix default width', near(maxAbs(h1, 1), 1.2), `got ${maxAbs(h1, 1)}`);
    check('helix default thickness', near(maxAbs(h1, 2), 0.3), `got ${maxAbs(h1, 2)}`);
    check('helixScale ×2 doubles width', near(maxAbs(h2, 1), 2.4), `got ${maxAbs(h2, 1)}`);
    check('helixScale ×2 doubles thickness', near(maxAbs(h2, 2), 0.6), `got ${maxAbs(h2, 2)}`);

    // Beta strand: flat band 1.6, arrowhead wings 1.8× the half-width.
    const e1 = buildRibbon(trace('e'), { cartoonStyle: 'cartoon' });
    const e2 = buildRibbon(trace('e'), { cartoonStyle: 'cartoon', strandScale: 2 });
    check('strand default arrow width', near(maxAbs(e1, 1), 2.88), `got ${maxAbs(e1, 1)}`);
    check('strandScale ×2 doubles arrow width', near(maxAbs(e2, 1), 5.76), `got ${maxAbs(e2, 1)}`);

    // Loop / coil: round tube rx = ry = 0.3.
    const c1 = buildRibbon(trace('c'), { cartoonStyle: 'cartoon' });
    const c2 = buildRibbon(trace('c'), { cartoonStyle: 'cartoon', loopScale: 2 });
    check('loop default radius', near(maxAbs(c1, 1), 0.3), `got ${maxAbs(c1, 1)}`);
    check('loopScale ×2 doubles radius', near(maxAbs(c2, 1), 0.6), `got ${maxAbs(c2, 1)}`);

    // Per-element multipliers stack with the global cartoonScale.
    const hBig = buildRibbon(trace('h'),
        { cartoonStyle: 'cartoon', helixScale: 2, cartoonScale: 2 });
    check('helixScale stacks with cartoonScale', near(maxAbs(hBig, 1), 4.8), `got ${maxAbs(hBig, 1)}`);

    // Nucleic-acid tube: C1'-only residues build just the backbone tube, so
    // every vertex sits exactly DNA_TUBE_R (0.8 Å) from the trace line
    // (y = 120, z = 0) — scaled by dnaScale.
    const dnaAtoms = [];
    for (let i = 0; i < 4; i++) {
        dnaAtoms.push({
            label: "C1'", cart: [(i + 1) * 60, 120, 0],
            resName: 'DA', chain: 'A', resSeq: i + 1,
        });
    }
    const maxDist = (quads) => Math.max(
        ...quads.flatMap(q => q.pts.map(p => Math.hypot(p[1] - 120, p[2]))));
    const d1 = buildNucleic(dnaAtoms, {});
    const d2 = buildNucleic(dnaAtoms, { dnaScale: 2 });
    check('dna tube default radius', near(maxDist(d1), 0.8), `got ${maxDist(d1)}`);
    check('dnaScale ×2 doubles tube radius', near(maxDist(d2), 1.6), `got ${maxDist(d2)}`);
}

// --- 8. PNG pHYs (print-resolution) metadata -----------------------------------
// A "600 DPI" PNG must carry a pHYs chunk so print software sizes it correctly.
// Build a minimal valid PNG by hand, tag it, then walk the chunk list to verify
// the pHYs insert (position, values, CRC) and that the rest survives intact.
console.log('PNG pHYs metadata');
{
    // Independent CRC-32 (known-good reference) to validate PngDpi's output.
    const refTable = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            t[n] = c >>> 0;
        }
        return t;
    })();
    const refCrc = (b) => {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < b.length; i++) c = refTable[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    };
    const mkChunk = (type, data) => {
        const out = new Uint8Array(12 + data.length);
        const dv = new DataView(out.buffer);
        dv.setUint32(0, data.length);
        for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
        out.set(data, 8);
        dv.setUint32(8 + data.length, refCrc(out.subarray(4, 8 + data.length)));
        return out;
    };

    // Minimal valid 1×1 8-bit grayscale PNG.
    const ihdr = new Uint8Array(13);
    const iv = new DataView(ihdr.buffer);
    iv.setUint32(0, 1);            // width
    iv.setUint32(4, 1);            // height
    ihdr[8] = 8;                   // bit depth
    ihdr[9] = 0;                   // colour type: grayscale
    const idat = new Uint8Array(deflateSync(new Uint8Array([0x00, 0x80]))); // filter 0, gray 128
    const sig = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    const parts = [sig, mkChunk('IHDR', ihdr), mkChunk('IDAT', idat), mkChunk('IEND', new Uint8Array(0))];
    const png = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let off = 0;
    for (const p of parts) { png.set(p, off); off += p.length; }

    const tagged = setPngDpi(png, 600);

    // Walk the chunk list of the result.
    const chunks = [];
    let o = 8;
    while (o + 12 <= tagged.length) {
        const len = (tagged[o] << 24 | tagged[o + 1] << 16 | tagged[o + 2] << 8 | tagged[o + 3]) >>> 0;
        const type = String.fromCharCode(tagged[o + 4], tagged[o + 5], tagged[o + 6], tagged[o + 7]);
        const data = tagged.subarray(o + 8, o + 8 + len);
        const cp = o + 8 + len;
        const storedCrc = (tagged[cp] << 24 | tagged[cp + 1] << 16 | tagged[cp + 2] << 8 | tagged[cp + 3]) >>> 0;
        chunks.push({
            type, len, data,
            crcOk: storedCrc === refCrc(tagged.subarray(o + 4, o + 8 + len)),
        });
        o += 12 + len;
    }
    const types = chunks.map(c => c.type);

    check('pHYs chunk inserted', types.includes('pHYs'));
    check('pHYs sits directly after IHDR', types[0] === 'IHDR' && types[1] === 'pHYs');
    check('every chunk CRC valid', chunks.every(c => c.crcOk));
    check('IDAT + IEND survive', types.includes('IDAT') && types[types.length - 1] === 'IEND');

    const phys = chunks.find(c => c.type === 'pHYs');
    const ppm = (phys.data[0] << 24 | phys.data[1] << 16 | phys.data[2] << 8 | phys.data[3]) >>> 0;
    check('pHYs X = 600 DPI (per-metre)', ppm === Math.round(600 / 0.0254), `got ${ppm}`);
    check('pHYs unit = metre', phys.data[8] === 1);
    check('pHYs payload is 9 bytes', phys.len === 9);
}

// --- N. Colour schemes -------------------------------------------------------
{
    const isHex = (s) => /^#[0-9a-fA-F]{6}$/.test(s);

    // classic: black carbon, CPK for everything else.
    check('classic C is black', schemeColor('C', 'classic') === '#111111');
    check('classic N is CPK blue', schemeColor('N', 'classic') === ElementData.color('N'));

    // cpk: grey carbon (Jmol).
    check('cpk C is Jmol grey', schemeColor('C', 'cpk') === '#909090');

    // mono: uniform grey for every element.
    check('mono O is grey', schemeColor('O', 'mono') === '#808080');
    check('mono C is grey', schemeColor('C', 'mono') === '#808080');

    // vivid: hydrogen stays white; carbon becomes a dark charcoal.
    check('vivid H is white', schemeColor('H', 'vivid') === '#FFFFFF');
    const vividC = schemeColor('C', 'vivid');
    check('vivid C is dark charcoal', luminance(vividC) < 0.45, `lum=${luminance(vividC).toFixed(2)}`);
    check('vivid C differs from cpk grey', vividC !== '#909090');

    // vivid heteroatoms stay chromatic and valid.
    for (const el of ['N', 'O', 'S', 'Cl', 'P']) {
        check(`vivid ${el} is valid hex`, isHex(schemeColor(el, 'vivid')));
    }

    // pastel: lighter than cpk for a chromatic element.
    const pastelO = schemeColor('O', 'pastel');
    check('pastel O is valid hex', isHex(pastelO));
    check('pastel O is lighter than cpk O', luminance(pastelO) > luminance(ElementData.color('O')));
    check('pastel H is near-white', luminance(schemeColor('H', 'pastel')) > 0.9);

    // unknown scheme falls back to CPK.
    check('unknown scheme falls back to CPK', schemeColor('N', 'nonsense') === ElementData.color('N'));

    // classicVivid: classic black carbon + white hydrogen, vivid heteroatoms.
    check('classicVivid C is black', schemeColor('C', 'classicVivid') === '#111111');
    check('classicVivid H is white', schemeColor('H', 'classicVivid') === '#FFFFFF');
    check('classicVivid N is chromatic', schemeColor('N', 'classicVivid') !== ElementData.color('N'));
    check('classicVivid N is valid hex', isHex(schemeColor('N', 'classicVivid')));
    check('classicVivid O differs from classic O', schemeColor('O', 'classicVivid') !== schemeColor('O', 'classic'));

    // every scheme returns a valid hex for a range of elements (incl. unknown).
    const els = ['H', 'C', 'N', 'O', 'P', 'S', 'F', 'Cl', 'Br', 'I', 'Fe', 'Cu', 'U', 'Xx'];
    let allValid = true;
    for (const scheme of ['classic', 'classicVivid', 'cpk', 'vivid', 'pastel', 'mono']) {
        for (const el of els) {
            if (!isHex(schemeColor(el, scheme))) {
                allValid = false;
                console.error(`    invalid hex: ${scheme}/${el} = ${schemeColor(el, scheme)}`);
            }
        }
    }
    check('all schemes produce valid hex for common + unknown elements', allValid);
}

// --- rainbow scheme + black publication sticks -----------------------------------
console.log('rainbow scheme / black sticks');
{
    const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    // spectrum endpoints follow the protein-cartoon convention: blue → red.
    const [r0, g0, b0] = rgb(rainbowColor(0));
    check('rainbow starts blue', b0 > r0 && b0 > g0);
    const [r1, g1, b1] = rgb(rainbowColor(1));
    check('rainbow ends red', r1 > g1 && r1 > b1);
    const [rM, gM, bM] = rgb(rainbowColor(0.5));
    check('rainbow mid is green', gM > rM && gM > bM);

    const mv = new MolVue({ width: 600, height: 500 });
    mv.load(benzene());
    mv.setStyle({ representation: 'ballstick', colorScheme: 'rainbow' });
    const cols = new Set(mv.buildScene().items.filter(i => i.type === 'sphere').map(i => i.color));
    check('rainbow gives per-atom sphere colours', cols.size >= 10, `got ${cols.size}`);

    // Black-carbon schemes default to black sticks; a user-picked bond
    // colour always wins.
    mv.setStyle({ colorScheme: 'classic', bondStyle: 'uniform' });
    let sticks = mv.buildScene().items.filter(i => i.type === 'stick');
    check('classic scheme draws black sticks', sticks.length > 0 && sticks.every(s => s.color === '#111111'));
    mv.setStyle({ bondColor: '#ff0000' });
    sticks = mv.buildScene().items.filter(i => i.type === 'stick');
    check('user bond colour wins over scheme default', sticks.every(s => s.color === '#ff0000'));
}

console.log(failures ? `\n${failures} FAILURES` : '\nAll tests passed.');
process.exit(failures ? 1 : 0);
