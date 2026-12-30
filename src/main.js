// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// molVUE demo application: interactive WebGL viewer (WebXTL look) +
// publication-quality SVG/PNG export.

import { MolVue } from './js/MolVue.js';
import { ThreeViewer } from './js/viewer/ThreeViewer.js';
import { PROTEIN_PALETTE, NUCLEIC_PALETTE, SS_COLORS } from './js/render/Ribbon.js';
import { schemeColor, rainbowColor } from './js/core/ElementData.js';
import { setPngDpi } from './js/core/PngDpi.js';
import { fetchStructure, structureUrl } from './js/core/StructureFetch.js';
import { recordWebM, recordGif, recordApng, videoExportSupported } from './js/export/VideoExport.js';

// Default demo structure (SHELXL CIF with ADPs), loaded at boot — users swap
// it via File → Open or by dropping a file on the panel. Copied from
// WebXTL's example project (Ni complex, P n a 2₁); the redundant
// _shelx_hkl_file reflection block is stripped (the viewer never reads it).
import DEFAULT_STRUCTURE from './assets/example.cif?raw';

// ---------------------------------------------------------------------------
// App state — ThreeViewer for the interactive 3D view (WebXTL look),
// MolVue kept for publication-quality SVG export.
// ---------------------------------------------------------------------------

// Build stamp injected by Vite (vite.config.js `define`): semantic version +
// git commit-count build number + short HEAD hash. Falls back safely outside a
// Vite bundle (e.g. node/tests), where the identifiers don't exist.
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';
const APP_BUILD = typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : 'dev';
const APP_COMMIT = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'dev';

const $ = (id) => document.getElementById(id);

const mv = new MolVue({ width: 1600, height: 1200 });   // SVG export pipeline
const viewer = $('viewer');
// WebXTL default: orthographic projection.
const view3d = new ThreeViewer(viewer, { projection: 'orthographic' });
$('projection').value = 'orthographic';

function refresh() {
    view3d.style = { ...mv.style };
    view3d.setStructure(mv.structure);
    // The Cartoon section only applies to the ribbon representation.
    const section = document.getElementById('cartoon-section');
    if (section) section.style.display = mv.style.representation === 'ribbon' ? '' : 'none';
    updatePalettePreview();
    updateSchemePreview();
    updateInfo();
}

// Palette preview strip in the Cartoon card: swatches mirroring the active
// ribbon colour scheme (protein + nucleic palettes, SS colours, rainbow or
// the monochrome pick).
function updatePalettePreview() {
    const el = $('palette-preview');
    if (!el) return;
    const mode = mv.style.ribbonColorMode || 'rainbow';
    el.textContent = '';
    let swatches;
    if (mode === 'chain') {
        // Protein chains (purple→pink) followed by nucleic chains (green→orange).
        swatches = [...PROTEIN_PALETTE, ...NUCLEIC_PALETTE];
    } else if (mode === 'ss') {
        swatches = [SS_COLORS.h, SS_COLORS.e, SS_COLORS.c];
    } else if (mode === 'uniform') {
        swatches = [mv.style.ribbonColor || '#a6a6a6'];
    } else {
        // rainbow: N-terminus blue → C-terminus red (same mapping as Ribbon.js).
        swatches = [240, 192, 144, 96, 48, 0].map(h => `hsl(${h}, 90%, 50%)`);
    }
    for (const c of swatches) {
        const d = document.createElement('div');
        d.className = 'sw';
        d.style.background = c;
        el.appendChild(d);
    }
    // The custom colour only matters in monochrome mode.
    const colorInput = $('ribbonColor');
    if (colorInput) colorInput.disabled = mode !== 'uniform';
}

// Element swatch strip in the Colours card: mirrors the active element colour
// scheme so a scheme change is visible at a glance, without redrawing the
// scene. Updated by refresh() on every style change.
const SCHEME_SWATCHES = ['H', 'C', 'N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I', 'Fe', 'Cu'];
function updateSchemePreview() {
    const el = $('scheme-preview');
    if (!el) return;
    el.textContent = '';
    // Rainbow sweeps the spectrum along the deposition order, not per element
    // — show the spectrum itself instead of element swatches.
    const entries = mv.style.colorScheme === 'rainbow'
        ? [0, 0.2, 0.4, 0.6, 0.8, 1].map(t => [`${Math.round(t * 100)}%`, rainbowColor(t)])
        : SCHEME_SWATCHES.map(s => [s, schemeColor(s, mv.style.colorScheme)]);
    for (const [name, c] of entries) {
        const d = document.createElement('div');
        d.className = 'sw';
        d.style.background = c;
        d.title = `${name} — ${c}`;
        el.appendChild(d);
    }
}

// The SVG export canvas (1600×1200) is taller than the 3D viewport, so a
// label size that reads N px on screen must be N·(canvas/viewport) in the
// exported figure to keep the same visual proportion.
function syncExportLabelScale() {
    const vh = view3d.container?.clientHeight || 0;
    mv.labelScale = vh > 0 ? mv.height / vh : 1;
}
window.addEventListener('resize', syncExportLabelScale);
syncExportLabelScale();

// The SVG pipeline has its own camera, independent of the WebGL viewer's
// trackball/spin orientation — without this sync every export would come out
// in the default view no matter how the user rotated the model. Copying the
// viewer's basis (camera rotation ∘ inverse model-spin) right before export
// makes the saved SVG WYSIWYG, including roll. The SVG figure always
// auto-fits the model to the canvas, so viewer zoom/pan are intentionally
// not carried over.
function syncExportView() {
    mv.setView({
        basis: view3d.getViewBasis(),
        lighting: view3d.getViewLighting(),
    });
    // Atoms hidden on screen (selection → Hide / isolate) must stay hidden in
    // the exported SVG; the viewer is the source of truth for that set.
    mv.setHiddenKeys(view3d.getHiddenKeys());
}

// Crystallographic convention: in a screw-axis symbol the first digit is the
// axis order and the rest are subscripts (P 21/c → P 2₁/c, P 21 21 21 →
// P 2₁ 2₁ 2₁). Only multi-digit runs are converted, so rotation axes
// (C 2/c) and inversion (P -1) stay untouched.
const SUBSCRIPTS = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
                     '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };

function formatSpaceGroup(sg) {
    return sg.replace(/(^|\s)(\d{2,})/g, (m, pre, digits) =>
        pre + digits[0] + digits.slice(1).split('').map(d => SUBSCRIPTS[d]).join(''));
}

// Structure summary in the bottom status bar: one line of labelled
// segments separated by hairlines (title · space group · cell · angles · count).
function updateInfo() {
    const info = mv.info();
    const el = $('info');
    if (!info) { el.innerHTML = ''; return; }
    const c = info.cell;
    const seg = (label, value) =>
        `<span class="seg">${label ? `${label} ` : ''}<b>${value}</b></span>`;
    el.innerHTML = [
        info.title ? `<span class="seg"><b>${info.title}</b></span>` : '',
        info.spaceGroup ? seg('Space group', formatSpaceGroup(info.spaceGroup)) : '',
        seg('Cell', `a = ${c.a.toFixed(3)} Å · b = ${c.b.toFixed(3)} Å · c = ${c.c.toFixed(3)} Å`),
        seg('', `α = ${c.alpha.toFixed(2)}° · β = ${c.beta.toFixed(2)}° · γ = ${c.gamma.toFixed(2)}°`),
        seg('Atoms', `${info.atoms}${info.truncated ? ' <span class="trunc">(truncated!)</span>' : ''}`),
    ].filter(Boolean).join('');
}

// Format hint from the file extension — content sniffing is the fallback,
// but large PDB entries can have very long headers before the first record.
function formatFromName(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    if (ext === 'pdb' || ext === 'ent') return 'pdb';
    if (ext === 'cif' || ext === 'mcif') return 'cif';
    return undefined;
}

// Protein (macromolecule) detection: a decent number of CA backbone atoms
// spread over enough residues. Proteins load as a cartoon ribbon by default —
// per-atom balls/ellipsoids make no sense at that size, and the deposited
// HELIX/SHEET records drive the helix coils and strand arrows.
const AA_RESIDUES = new Set([
    'ALA', 'ARG', 'ASN', 'ASP', 'CYS', 'GLN', 'GLU', 'GLY', 'HIS', 'ILE',
    'LEU', 'LYS', 'MET', 'PHE', 'PRO', 'SER', 'THR', 'TRP', 'TYR', 'VAL',
    'MSE', 'SEC', 'PYL', 'ASX', 'GLX', 'UNK',
]);

function looksProtein(s) {
    const residues = new Set();
    let ca = 0;
    for (const a of s.atoms) {
        if (a.label === 'CA' && AA_RESIDUES.has(a.resName || '')) {
            ca++;
            residues.add(`${a.chain || ''}:${a.resSeq}`);
        }
    }
    // Absolute CA-residue count, not a fraction of all atoms: a protein–DNA
    // complex or a heavily solvated entry carries so many non-protein atoms
    // that a CA/atom ratio under-detects it and leaves a genuine protein in
    // the small-molecule default. Twenty distinct standard-residue CA sites
    // never occur in a small-molecule CIF, so the count alone is a safe test.
    return residues.size >= 20 && ca >= 20;
}

// Nucleic-acid residue names (DNA + RNA, matching Ribbon.js NUC_RESIDUES).
const NUC_RESIDUES = new Set(
    ['DA', 'DT', 'DG', 'DC', 'DU', 'A', 'C', 'G', 'U', 'T', 'I']);

// True when the cartoon representation would actually draw something: a
// protein CA trace or a nucleic-acid backbone. Small molecules have neither,
// so ribbon presets must fall back to an atom representation for them.
function hasRibbonBackbone(s) {
    if (!s || !s.atoms) return false;
    if (looksProtein(s)) return true;
    for (const a of s.atoms) {
        if (NUC_RESIDUES.has((a.resName || '').toUpperCase())) return true;
    }
    return false;
}

function loadText(text, filename) {
    try {
        const format = formatFromName(filename);
        mv.load(text, format ? { format } : {});
        const patch = {};
        // Cartoon default for proteins (see looksProtein above).
        if (looksProtein(mv.structure)) {
            patch.representation = 'ribbon';
            patch.showADPs = false;
        }
        // Above a few hundred atoms per-atom labels turn into a hairball and
        // cost layout time: start them off (the Labels dropdown re-enables).
        if (mv.structure.atoms.length > 200) patch.showLabels = 'none';
        if (Object.keys(patch).length) mv.setStyle(patch);
        // The panel/toolbar must reflect the (possibly auto-switched) style.
        syncUI();
        refresh();
        syncToolbar();
    } catch (err) {
        alert('Could not parse structure: ' + err.message);
    }
}

// ---------------------------------------------------------------------------
// Ellipsoid probability ↔ size mapping.
//
// A thermal ellipsoid whose semi-axes are k·√λᵢ encloses the displacement
// probability P(χ²₃ ≤ k²). WebXTL's default 50 % surface is k = 1.538, which
// corresponds to style.ellipsoidScale = 1.2 (PROBABILITY_FACTOR = 1.538/1.2).
// The UI exposes a probability, so we convert in both directions here.
// ---------------------------------------------------------------------------

function erf(x) {
    // Abramowitz & Stegun 7.1.26 approximation (|error| < 1.5e-7).
    const s = x < 0 ? -1 : 1;
    x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
        - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
}

// P(χ²₃ ≤ x) = erf(√(x/2)) − √(2x/π)·e^(−x/2)
function chi2_3_cdf(x) {
    if (x <= 0) return 0;
    return erf(Math.sqrt(x / 2)) - Math.sqrt(2 * x / Math.PI) * Math.exp(-x / 2);
}

// Inverse CDF by bisection (χ²₃ CDF is strictly increasing on [0, ∞)).
function chi2_3_inv(p) {
    let lo = 0, hi = 60;
    for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (chi2_3_cdf(mid) < p) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
}

const PROBABILITY_FACTOR = 1.538 / 1.2;   // ellipsoidScale 1.2 ↔ 50 % surface

function probToScale(p) { return Math.sqrt(chi2_3_inv(p)) / PROBABILITY_FACTOR; }
function scaleToProb(scale) { const k = scale * PROBABILITY_FACTOR; return chi2_3_cdf(k * k); }

// ---------------------------------------------------------------------------
// Numeric readouts next to every range slider (value is easy to misjudge from
// a bare slider, e.g. "atom size" with no number attached to it).
// ---------------------------------------------------------------------------

const _rangeUpdates = [];

function formatRangeValue(input) {
    const step = parseFloat(input.step) || 1;
    const decimals = step >= 1 ? 0 : (step >= 0.1 ? 1 : 2);
    return parseFloat(input.value).toFixed(decimals);
}

function initRangeReadouts() {
    for (const input of document.querySelectorAll('input[type="range"]')) {
        const span = document.createElement('span');
        span.className = 'rangeval';
        input.insertAdjacentElement('afterend', span);
        const update = () => { span.textContent = formatRangeValue(input); };
        input.addEventListener('input', update);
        _rangeUpdates.push(update);
        update();
    }
}

function updateRangeReadouts() { for (const u of _rangeUpdates) u(); }

// ---------------------------------------------------------------------------
// Controls — declarative binding table: every control maps to a style key.
// ---------------------------------------------------------------------------

// [element id, style key, value parser]
const BINDINGS = [
    ['representation',    'representation',     v => v],
    ['radiusMode',        'radiusMode',         v => v],
    ['colorScheme',       'colorScheme',        v => v],
    ['bondMode',          'bondMode',           v => v],
    ['bondStyle',         'bondStyle',          v => v],
    ['bondColor',         'bondColor',          v => v],
    ['ribbonColorMode',   'ribbonColorMode',    v => v],
    ['ribbonColor',       'ribbonColor',        v => v],
    ['cartoonStyle',      'cartoonStyle',       v => v],
    ['chainPalette',      'chainPalette',       v => v],
    ['showLabels',        'showLabels',         v => v],
    ['background',        'background',         v => v],

    ['showHydrogens',     'showHydrogens',      v => v],
    ['metalEnv',          'metalEnv',           v => v],
    ['showSymmetry',      'showSymmetry',       v => v],
    ['showCell',          'showCell',           v => v],
    ['symmetryBonds',     'symmetryBonds',      v => v],
    ['clip',              'clip',               v => v],
    ['ellipsoidOutline',  'ellipsoidOutline',   v => v],
    ['showRings',         'showRings',          v => v],
    ['ortepStyle',        'ortepStyle',         v => v],
    ['ringColor',         'ringColor',          v => v],
    ['cellColor',         'cellColor',          v => v],
    ['labelColor',        'labelColor',         v => v],

    ['atomScale',         'atomScale',          parseFloat],
    ['hScale',            'hScale',             parseFloat],
    ['radiusScale',       'radiusScale',        parseFloat],
    ['depthShade',        'depthShade',         parseFloat],
    ['bondWidth',         'bondWidth',          parseFloat],
    ['nonMetalThreshold', 'nonMetalThreshold',  parseFloat],
    ['metalThreshold',    'metalThreshold',     parseFloat],
    ['ellipsoidOpacity',  'ellipsoidOpacity',   parseFloat],
    ['cartoonScale',      'cartoonScale',       parseFloat],
    ['helixScale',        'helixScale',         parseFloat],
    ['strandScale',       'strandScale',        parseFloat],
    ['loopScale',         'loopScale',          parseFloat],
    ['dnaScale',          'dnaScale',           parseFloat],
    ['ambientIntensity',  'ambientIntensity',   parseFloat],
    ['keyIntensity',      'keyIntensity',       parseFloat],
    ['fillIntensity',     'fillIntensity',      parseFloat],
    ['spotEnabled',       'spotEnabled',        v => v],
    ['spotIntensity',     'spotIntensity',      parseFloat],
    ['spotAngle',         'spotAngle',          parseFloat],
    ['spotPenumbra',      'spotPenumbra',       parseFloat],
    ['spotFollowCamera',  'spotFollowCamera',   v => v],
    ['labelSize',         'labelSize',          parseFloat],
    ['labelFont',         'labelFont',          v => v],
    ['labelDistance',     'labelDistance',      parseFloat],
    ['labelLeaders',      'labelLeaders',       v => v],
    ['leaderWidth',       'leaderWidth',        parseFloat],
    ['labelOptimize',     'labelOptimize',      v => v],
    ['hideHydrogenLabels','hideHydrogenLabels', v => v],
    ['hideLabelsOn',      'hideLabelsOn',       v => v],
];

// Presets (PyMOLish Studio): named style combinations. Applying one sets the
// listed fields and refreshes; everything not listed keeps its current value.
const PRESETS = {
    pretty:            { representation: 'ribbon', cartoonStyle: 'angular',   cartoonWire: false, wireOverlay: false, flatShading: false, outline: false },
    publication:       { representation: 'ribbon', cartoonStyle: 'cartoon',   cartoonWire: false, wireOverlay: false, flatShading: false, outline: false },
    technical:         { representation: 'ribbon', cartoonStyle: 'cartoon',   cartoonWire: false, wireOverlay: true,  flatShading: false, outline: false },
    b_factor_putty:    { representation: 'ribbon', cartoonStyle: 'putty',     cartoonWire: false, wireOverlay: false, flatShading: false, outline: false },
    wire:              { representation: 'ribbon', cartoonStyle: 'cartoon',   cartoonWire: true,  wireOverlay: false, flatShading: false, outline: false },
    spring:            { representation: 'ribbon', cartoonStyle: 'spring',    cartoonWire: false, wireOverlay: false, flatShading: false, outline: false },
    cylinders:         { representation: 'ribbon', cartoonStyle: 'cylinders', cartoonWire: false, wireOverlay: false, flatShading: false, outline: false },
    contour_cartoon:   { representation: 'ribbon', cartoonStyle: 'cartoon',   cartoonWire: false, wireOverlay: false, flatShading: true,  outline: true },
    space_filling:     { representation: 'spacefill', cartoonWire: false, wireOverlay: false, flatShading: false, outline: false },
    illustrated_atoms: { representation: 'spacefill', cartoonWire: false, wireOverlay: false, flatShading: true,  outline: true },
};

// The ribbon-family presets are authored for macromolecules; on a structure
// with no cartoon backbone (small molecules) the ribbon builder emits nothing
// and the preset would blank the figure. Map each ribbon preset to the atom
// representation that carries the same intent so presets work everywhere.
const SMALL_MOL_REP = {
    pretty: 'ballstick',
    publication: 'ballstick',
    technical: 'ballstick',
    b_factor_putty: 'ballstick',
    wire: 'wire',              // wireframe is the small-molecule "wire" look
    spring: 'ballstick',
    cylinders: 'ballstick',
    contour_cartoon: 'ballstick',   // flat + outline over balls & sticks
};

$('preset').addEventListener('change', (e) => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    const patch = { ...p };
    // Ribbon presets need a backbone; on small molecules fall back to the
    // atom representation with the same intent instead of an empty cartoon.
    if (patch.representation === 'ribbon' && !hasRibbonBackbone(mv.structure)) {
        patch.representation = SMALL_MOL_REP[e.target.value] || 'ballstick';
    }
    mv.setStyle(patch);
    syncUI();
    refresh();
});

function applyBinding(id, key, parse) {
    const el = $(id);
    const evt = el.type === 'range' || el.type === 'color' ? 'input' : 'change';
    el.addEventListener(evt, () => {
        const value = el.type === 'checkbox' ? el.checked : parse(el.value);
        const patch = { [key]: value };
        // Selecting the ORTEP representation implies the ellipsoids: keep the
        // showADPs flag in sync so the dropdown option always shows them
        // (the toolbar ADP button can still switch them off afterwards).
        // Ellipsoids belong to the ORTEP representation only: picking any
        // other representation switches them off so they can never leak into
        // ball-and-stick / sticks / wireframe / cartoon figures.
        if (key === 'representation') patch.showADPs = value === 'ortep';
        mv.setStyle(patch);
        refresh();
    });
}

for (const [id, key, parse] of BINDINGS) applyBinding(id, key, parse);

// Selecting a chain palette implies chain colouring: if the ribbon colour
// mode is not 'chain', switch to it so the palette takes effect immediately
// (otherwise the choice would silently do nothing in rainbow/ss/uniform).
$('chainPalette').addEventListener('change', (e) => {
    if (e.target.value === 'classic' || mv.style.ribbonColorMode === 'chain') return;
    mv.setStyle({ ribbonColorMode: 'chain' });
    $('ribbonColorMode').value = 'chain';
    refresh();
});

// Ellipsoid probability dropdown ↔ style.ellipsoidScale (mapping above). The
// dropdown offers the conventional ORTEP levels (30/50/70 %); the style keeps
// the size factor used by both renderers.
$('ellipsoidProb').addEventListener('change', () => {
    mv.setStyle({ ellipsoidScale: probToScale(parseFloat($('ellipsoidProb').value) / 100) });
    refresh();
});

// Push current style back into the panel (used by presets / sample loads).
function syncUI() {
    const s = mv.style;
    for (const [id, key] of BINDINGS) {
        const el = $(id);
        const v = s[key];
        if (el.type === 'checkbox') el.checked = !!v;
        else el.value = v;
    }
    // The probability dropdown is derived from the style's ellipsoidScale:
    // snap to the nearest conventional level (30/50/70 %).
    const prob = scaleToProb(s.ellipsoidScale) * 100;
    $('ellipsoidProb').value = String([30, 50, 70].reduce(
        (best, v) => Math.abs(v - prob) < Math.abs(best - prob) ? v : best));
    const sc = s.supercell || [0, 0, 0];
    $('sc-a').value = sc[0]; $('sc-b').value = sc[1]; $('sc-c').value = sc[2];
    updateRangeReadouts();
}

for (const [id, axis] of [['sc-a', 0], ['sc-b', 1], ['sc-c', 2]]) {
    $(id).addEventListener('change', (e) => {
        const sc = [...(mv.style.supercell || [0, 0, 0])];
        sc[axis] = Math.max(0, Math.min(4, parseInt(e.target.value) || 0));
        mv.setStyle({ supercell: sc });
        refresh();
    });
}

$('reset-view').addEventListener('click', () => {
    resetViewAndSync();
});

// --- panel resize handle ------------------------------------------------------
// Drag the slim handle between panel and viewer to widen the panel so long
// labels and selects fit. Width persists across sessions.
(() => {
    const panel = $('panel');
    const resizer = $('resizer');
    const MIN = 220, MAX = 640;
    const apply = (w) => {
        const width = Math.max(MIN, Math.min(MAX, Math.round(w)));
        panel.style.width = `${width}px`;
        panel.style.flexBasis = `${width}px`;
    };
    const saved = parseInt(localStorage.getItem('molvue-panel-w') || '', 10);
    if (saved >= MIN && saved <= MAX) apply(saved);
    resizer.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        resizer.classList.add('dragging');
        const move = (ev) => apply(ev.clientX - panel.getBoundingClientRect().left);
        const up = () => {
            resizer.classList.remove('dragging');
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            localStorage.setItem('molvue-panel-w', parseInt(panel.style.width, 10));
        };
        // Window-level listeners: the drag keeps working while the pointer
        // leaves the slim handle.
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    });
})();

// --- collapsible panel cards ---------------------------------------------------
// Each panel section is a <details> card; only "Structure" (upload) is open by
// default. The user's open/closed choices persist across sessions.
(() => {
    const KEY = 'molvue-panel-cards';
    const cards = Array.from(document.querySelectorAll('#panel details.card'));
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
    catch (e) { saved = {}; }
    for (const card of cards) {
        const id = card.dataset.card;
        if (id in saved) card.open = !!saved[id];
        card.addEventListener('toggle', () => {
            saved[id] = card.open;
            localStorage.setItem(KEY, JSON.stringify(saved));
        });
    }
})();

$('download-svg').addEventListener('click', () => {
    syncExportLabelScale();
    syncExportView();
    const name = (mv.info()?.title || 'molvue').replace(/[^\w.-]+/g, '_');
    mv.downloadSVG(`${name}.svg`);
});

// High-resolution PNG export: render the 3D view at print resolution and tag
// the file with its physical resolution so layout/print software sizes it
// correctly. Target = double-column journal width (174 mm); DPI is selectable
// (600 for most journals, 900 for high-resolution requirements).
const PNG_WIDTH_MM = 174;
async function exportPng(dpi) {
    const name = (mv.info()?.title || 'molvue').replace(/[^\w.-]+/g, '_');
    const targetPx = Math.round(PNG_WIDTH_MM / 25.4 * dpi);   // 600→≈4110, 900→≈6165 px
    const { blob } = await view3d.capturePNGBlob(targetPx);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // The browser may clamp the drawing buffer below the requested size (a
    // canvas/VRAM ceiling that MAX_RENDERBUFFER_SIZE does not report). Read
    // the real PNG width from the IHDR chunk so the DPI metadata always
    // matches the actual image and the printed size stays exactly PNG_WIDTH_MM.
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const pngWidth = dv.getUint32(16);   // IHDR width, bytes 16–19 (big-endian)
    const actualDpi = pngWidth / (PNG_WIDTH_MM / 25.4);
    const tagged = setPngDpi(bytes, actualDpi);
    const url = URL.createObjectURL(new Blob([tagged], { type: 'image/png' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}_${dpi}dpi.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}
$('download-png').addEventListener('click', () => exportPng(600));
$('download-png-900').addEventListener('click', () => exportPng(900));

// ---------------------------------------------------------------------------
// Animation / video export
//
// Turntable spin of the model (about X / Y / Z, speed + direction) and
// recording of one full 360° loop as WebM (real-time MediaRecorder) or
// animated GIF (offline frame-by-frame encode) — see js/export/VideoExport.js.
// ---------------------------------------------------------------------------

const spin = { axis: 'y', direction: 1, duration: 6 };
let spinPreview = false;    // live preview spin is running
let videoBusy = false;      // a recording/encode is in progress

function openAnimationCard() {
    const card = document.querySelector('[data-card="animation"]');
    if (!card) return;
    card.open = true;
    card.scrollIntoView({ block: 'nearest' });
}

// Reset view also restores the model orientation (ThreeViewer.resetView stops
// and unwinds any spin) — keep the preview button in sync.
function resetViewAndSync() {
    stopPreview();
    view3d.resetView();
}

// Restart the live preview with the current parameters (called on axis /
// direction / duration changes while a preview is running).
function restartPreviewIfOn() {
    if (!spinPreview) return;
    view3d.startSpin({
        axis: spin.axis,
        speed: 360 / spin.duration,
        direction: spin.direction,
    });
}

// Segmented button group (axis, direction): one active segment at a time.
function bindSegGroup(id, attr, onPick) {
    const group = $(id);
    for (const btn of group.querySelectorAll('button')) {
        btn.addEventListener('click', () => {
            for (const b of group.querySelectorAll('button'))
                b.classList.toggle('active', b === btn);
            onPick(btn.dataset[attr]);
        });
    }
}

bindSegGroup('spin-axis', 'axis', (v) => { spin.axis = v; restartPreviewIfOn(); });
bindSegGroup('spin-direction', 'dir', (v) => { spin.direction = parseInt(v, 10); restartPreviewIfOn(); });

$('spin-duration').addEventListener('input', () => {
    spin.duration = parseFloat($('spin-duration').value);
    restartPreviewIfOn();
});

function updatePreviewButton() {
    const btn = $('spin-preview');
    btn.innerHTML = spinPreview ? '&#9632; Stop preview' : '&#9654; Preview spin';
    btn.classList.toggle('accent', spinPreview);
}

function stopPreview() {
    if (!spinPreview) return;
    spinPreview = false;
    view3d.stopSpin();
    updatePreviewButton();
}

$('spin-preview').addEventListener('click', () => {
    if (videoBusy) return;
    spinPreview = !spinPreview;
    if (spinPreview) {
        view3d.startSpin({
            axis: spin.axis,
            speed: 360 / spin.duration,
            direction: spin.direction,
        });
    } else {
        view3d.stopSpin();
    }
    updatePreviewButton();
});

// Format select: the offline-capture options (width / frame rate) apply to GIF
// and APNG; the record button label follows the chosen format.
function updateFormatUI() {
    const fmt = $('video-format').value;
    const offline = fmt === 'gif' || fmt === 'apng';
    $('gif-options').style.display = offline ? '' : 'none';
    $('video-record').textContent =
        fmt === 'gif' ? 'Record GIF' : fmt === 'apng' ? 'Record APNG' : 'Record WebM';
}
$('video-format').addEventListener('change', updateFormatUI);

function setVideoProgress(p, label) {
    const bar = $('video-progress');
    bar.hidden = false;
    bar.value = Math.round(p * 100);
    if (label !== undefined) $('video-status').textContent = label;
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function animFilename(ext) {
    const name = (mv.info()?.title || 'molvue').replace(/[^\w.-]+/g, '_');
    return `${name}_loop.${ext}`;
}

$('video-record').addEventListener('click', async () => {
    if (videoBusy) return;
    const format = $('video-format').value;
    const status = $('video-status');
    if (format === 'webm' && !videoExportSupported()) {
        status.textContent =
            'WebM recording is not supported in this browser (no MediaRecorder / captureStream).';
        return;
    }
    if (document.hidden) {
        status.textContent =
            'Keep this tab visible while recording — background tabs do not render.';
        return;
    }
    stopPreview();
    videoBusy = true;
    const recordBtn = $('video-record');
    const previewBtn = $('spin-preview');
    recordBtn.disabled = true;
    previewBtn.disabled = true;
    status.textContent = '';
    try {
        if (format === 'webm') {
            const blob = await recordWebM(view3d, {
                durationSec: spin.duration,
                axis: spin.axis,
                direction: spin.direction,
                fps: 60,
            }, (p) => setVideoProgress(p, `Recording loop… ${Math.round(p * 100)}%`));
            const filename = animFilename('webm');
            downloadBlob(blob, filename);
            status.textContent =
                `Saved ${filename} — ${spin.duration}s loop · ${(blob.size / 1048576).toFixed(1)} MB`;
        } else if (format === 'apng') {
            const { blob, frames, width, height, fps } = await recordApng(view3d, {
                durationSec: spin.duration,
                fps: parseInt($('gif-fps').value, 10),
                width: parseInt($('gif-width').value, 10),
                axis: spin.axis,
                direction: spin.direction,
            }, (p) => setVideoProgress(p, `Encoding APNG… ${Math.round(p * 100)}%`));
            const filename = animFilename('png');
            downloadBlob(blob, filename);
            status.textContent =
                `Saved ${filename} — ${frames} frames · ${Math.round(fps)} fps · ${width}×${height} · lossless · ${(blob.size / 1048576).toFixed(1)} MB`;
        } else {
            const { blob, frames, width, height, fps } = await recordGif(view3d, {
                durationSec: spin.duration,
                fps: parseInt($('gif-fps').value, 10),
                width: parseInt($('gif-width').value, 10),
                axis: spin.axis,
                direction: spin.direction,
            }, (p) => setVideoProgress(p, `Encoding GIF… ${Math.round(p * 100)}%`));
            const filename = animFilename('gif');
            downloadBlob(blob, filename);
            status.textContent =
                `Saved ${filename} — ${frames} frames · ${Math.round(fps)} fps · ${width}×${height} · ${(blob.size / 1048576).toFixed(1)} MB`;
        }
    } catch (err) {
        status.textContent = 'Export failed: ' + err.message;
    } finally {
        videoBusy = false;
        recordBtn.disabled = false;
        previewBtn.disabled = false;
        setTimeout(() => { $('video-progress').hidden = true; }, 1500);
    }
});

// Projection toggle (perspective / orthographic).
$('projection').addEventListener('change', (e) => {
    view3d.setProjection(e.target.value);
    syncToolbar();
});

// --- file loading -----------------------------------------------------------

const dropzone = $('dropzone');

$('file').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) f.text().then(t => loadText(t, f.name));
});

for (const ev of ['dragenter', 'dragover']) {
    dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
}
for (const ev of ['dragleave', 'drop']) {
    dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); });
}
dropzone.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files[0];
    if (f) f.text().then(t => loadText(t, f.name));
});

// --- fetch by entry id (PDB / COD) ------------------------------------------

async function doFetch() {
    const src = $('fetchSource').value;
    const id = $('fetchId').value.trim();
    const st = $('fetchStatus');
    const btn = $('fetchBtn');
    st.hidden = false;
    st.classList.remove('err');
    if (!id) {
        st.classList.add('err');
        st.textContent = 'Enter an entry id first.';
        return;
    }
    btn.disabled = true;
    st.textContent = `Fetching ${id} from ${src === 'cod' ? 'COD' : 'PDB'}…`;
    try {
        const { text, filename } = await fetchStructure(src, id);
        loadText(text, filename);
        st.textContent = `Loaded ${filename}`;
    } catch (err) {
        st.classList.add('err');
        st.textContent = '';
        st.append(err.message);
        // COD CORS failure: offer the direct CIF so the user can download it
        // and load via File → Open instead.
        if (err.manualUrl) {
            st.append(' ');
            const a = document.createElement('a');
            a.href = err.manualUrl;
            a.target = '_blank';
            a.rel = 'noopener';
            a.textContent = 'Download the CIF manually';
            st.append(a, ', then File → Open.');
        }
    } finally {
        btn.disabled = false;
    }
}

$('fetchBtn').addEventListener('click', doFetch);
$('fetchId').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); doFetch(); }
});

// One-click manual download: open the raw archive CIF in a new tab. The COD
// server sends no CORS headers, so when the in-browser fetch (and its proxy
// fallbacks) can't reach it, the user can save the file and use File → Open.
$('fetchManual').addEventListener('click', () => {
    const id = $('fetchId').value.trim();
    if (!id) return;
    window.open(structureUrl($('fetchSource').value, id), '_blank', 'noopener');
});

// --- session config (File → Save / Load session) ------------------------------
// A session is the reproducible *configuration* of a figure — every style key
// plus camera orientation, projection, zoom and spin settings — as portable
// JSON. It deliberately does NOT embed the structure: load the coordinates
// first (File → Open or Fetch), then re-apply the session on top.

function collectSession() {
    const info = mv.info();
    return {
        app: 'molvue',
        version: 1,
        savedAt: new Date().toISOString(),
        structure: info
            ? { title: info.title, format: info.format, atoms: info.atoms }
            : null,
        projection: view3d.projection,
        zoom: mv.zoom,
        view: view3d.getViewBasis(),
        spin: { ...spin },
        style: { ...mv.style },
    };
}

function saveSession() {
    const name = (mv.info()?.title || 'molvue').replace(/[^\w.-]+/g, '_');
    downloadBlob(
        new Blob([JSON.stringify(collectSession(), null, 2)],
            { type: 'application/json' }),
        `${name}_session.json`);
}

function applySession(sess) {
    if (!sess || typeof sess !== 'object' || sess.app !== 'molvue') {
        throw new Error('not a molVUE session file');
    }
    if (sess.style && typeof sess.style === 'object') mv.setStyle(sess.style);
    if (sess.projection) {
        view3d.setProjection(sess.projection);
        $('projection').value = sess.projection;
    }
    if (typeof sess.zoom === 'number') mv.zoom = sess.zoom;
    if (sess.view) {
        view3d.setViewBasis(sess.view);
        mv.setView({ basis: sess.view });
    }
    if (sess.spin && typeof sess.spin === 'object') {
        Object.assign(spin, sess.spin);
        $('spin-duration').value = spin.duration;
        for (const [gid, attr, val] of [
            ['spin-axis', 'axis', String(spin.axis)],
            ['spin-direction', 'dir', String(spin.direction)],
        ]) {
            const g = $(gid);
            if (!g) continue;
            for (const b of g.querySelectorAll('button')) {
                b.classList.toggle('active', b.dataset[attr] === val);
            }
        }
        updatePreviewButton();
    }
    syncUI();
    refresh();
    syncToolbar();
}

function loadSessionFile(file) {
    file.text().then((text) => {
        try {
            applySession(JSON.parse(text));
        } catch (err) {
            alert('Could not load session: ' + err.message);
        }
    });
}

$('session-file').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) loadSessionFile(f);
    e.target.value = '';   // allow re-loading the same file
});

// --- floating toolbar (WebXTL view settings) ----------------------------------

function syncToolbar() {
    const s = mv.style;
    $('tb-cell').classList.toggle('active', !!s.showCell);
    $('tb-adp').classList.toggle('active', !!s.showADPs);
    $('tb-sym').classList.toggle('active', !!s.showSymmetry);
    $('tb-contacts').classList.toggle('active', !!s.symmetryBonds);
    $('tb-labels').classList.toggle('active', s.showLabels !== 'none');
    $('tb-numbers').classList.toggle('active', s.showLabels === 'cif');
    $('tb-ortho').classList.toggle('active', view3d.projection === 'orthographic');
}

// Set the label display mode ('none' | 'element' | 'cif'). The toolbar
// handlers call syncUI/refresh/syncToolbar right after, so this only needs to
// update the style (syncUI pushes the new value into the Labels dropdown).
function setLabelMode(mode) {
    mv.setStyle({ showLabels: mode });
}

$('tb-cell').addEventListener('click', () => {
    mv.setStyle({ showCell: !mv.style.showCell });
    syncUI(); refresh(); syncToolbar();
});

// Atom-number toggle: direct on/off for the deposited CIF labels (C1, O2…),
// independent of the label cycle button — the quick way to get numbered atoms.
$('tb-numbers').addEventListener('click', () => {
    setLabelMode(mv.style.showLabels === 'cif' ? 'none' : 'cif');
    syncUI(); refresh(); syncToolbar();
});

$('tb-adp').addEventListener('click', () => {
    // Switching the ellipsoids on implies the ORTEP representation (they are
    // only drawn there); switching them off keeps the current representation.
    const on = !mv.style.showADPs;
    mv.setStyle(on ? { showADPs: true, representation: 'ortep' } : { showADPs: false });
    syncUI(); refresh(); syncToolbar();
});

$('tb-sym').addEventListener('click', () => {
    mv.setStyle({ showSymmetry: !mv.style.showSymmetry });
    syncUI(); refresh(); syncToolbar();
});

$('tb-contacts').addEventListener('click', () => {
    mv.setStyle({ symmetryBonds: !mv.style.symmetryBonds });
    syncUI(); refresh(); syncToolbar();
});

// Labels cycle: none → element symbols → CIF atom labels.
$('tb-labels').addEventListener('click', () => {
    const order = ['none', 'element', 'cif'];
    const next = order[(order.indexOf(mv.style.showLabels) + 1) % order.length];
    setLabelMode(next);
    syncUI(); refresh(); syncToolbar();
});

$('tb-ortho').addEventListener('click', () => {
    view3d.setProjection(view3d.projection === 'orthographic' ? 'perspective' : 'orthographic');
    $('projection').value = view3d.projection;
    syncToolbar();
});

$('tb-reset').addEventListener('click', () => resetViewAndSync());

// Toolbar strip: file / export shortcuts (same handlers as the panel).
$('tool-open').addEventListener('click', () => $('file').click());
$('tool-svg').addEventListener('click', () => $('download-svg').click());
$('tool-png').addEventListener('click', () => $('download-png').click());
// Video export needs settings (axis, duration, format), so the toolbar button
// opens the Animation card instead of exporting immediately.
$('tool-video').addEventListener('click', () => openAnimationCard());

// --- menu bar -----------------------------------------------------------------

const menu = $('menu');

function closeMenus() {
    for (const mi of menu.querySelectorAll('.mi.open')) mi.classList.remove('open');
}

for (const mi of menu.querySelectorAll('.mi')) {
    mi.querySelector('.mi-title').addEventListener('click', (e) => {
        e.stopPropagation();
        const wasOpen = mi.classList.contains('open');
        closeMenus();
        mi.classList.toggle('open', !wasOpen);
    });
}

// Click outside closes; picking an item closes too.
document.addEventListener('click', closeMenus);

menu.addEventListener('click', (e) => {
    // Dynamic "Select all <element>" items in the Selection menu.
    const elBtn = e.target.closest('button[data-element]');
    if (elBtn) {
        closeMenus();
        view3d.selectElement(elBtn.dataset.element);
        return;
    }
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    closeMenus();
    const act = btn.dataset.action;
    if (act === 'about') showAbout();
    else if (act === 'open') $('file').click();
    else if (act === 'open-animation') openAnimationCard();
    else if (act === 'save-session') saveSession();
    else if (act === 'load-session') $('session-file').click();
    else $(act)?.click();   // delegate to the existing toolbar/panel handler
});

function showAbout() {
    let dlg = $('about-dialog');
    if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'about-dialog';
        dlg.innerHTML =
            '<h3>molVUE</h3>' +
            '<p>Molecular viewer for SC-XRD and protein structures — interactive ' +
            'WebGL viewing and publication-quality SVG/PNG export, in the browser.</p>' +
            '<p class="muted">Version ' + APP_VERSION +
            ' (build ' + APP_BUILD + ' · ' + APP_COMMIT + ')</p>' +
            '<p class="muted">Pure JavaScript · no server · MITNC-1.0 ' +
            '© 2026 Denis Spasyuk</p>' +
            '<form method="dialog"><button class="primary">Close</button></form>';
        document.body.appendChild(dlg);
    }
    dlg.showModal();
}

// --- atom selection / hiding ----------------------------------------------------

function updateSelectionUI(atoms, hiddenCount) {
    const el = $('sel-info');
    if (!atoms.length) {
        el.innerHTML = hiddenCount
            ? `Nothing selected · <b>${hiddenCount}</b> atoms hidden`
            : 'Click to select · Shift/Ctrl+click to toggle · Shift+drag to box-select';
    } else if (atoms.length === 1) {
        const a = atoms[0];
        el.innerHTML = `<b>${a.label || a.element}</b> · ${a.element}<br>` +
            `${a.cart.map(v => v.toFixed(3)).join(', ')} Å`;
    } else {
        el.innerHTML = `<b>${atoms.length}</b> atoms selected`;
    }
    updateFragmentUI();
    refreshElementMenu();
}

// --- fragment selection (protein / nucleic cartoon) ---------------------------

const SS_LABEL = { h: 'helix', e: 'strand', c: 'coil' };

// Sequence strip (bottom of the 3D view) + the Selection card's recolour
// block, shown whenever the selection contains residues. Cartoon clicks
// select whole secondary-structure fragments (ThreeViewer._fragmentAtomKeys),
// so a single click usually yields exactly one fragment here.
function updateFragmentUI() {
    const bar = $('seq-bar');
    const frags = view3d.getSelectionFragments();
    bar.hidden = !frags.length;
    if (!frags.length) return;
    // The swatch mirrors the selection's current colour (custom override if
    // one was applied, else the scheme colour) so "Apply" never silently
    // repaints the selection with a stale default.
    const cur = view3d.getSelectionColor();
    if (cur) $('sel-color').value = cur;
    const info = $('seq-bar-info');
    if (frags.length === 1) {
        const f = frags[0];
        info.innerHTML = `Chain <b>${f.chain || '—'}</b> · ${SS_LABEL[f.ss] || f.ss}` +
            ` · residues <b>${f.from}–${f.to}</b> · ${f.count} residues`;
    } else {
        const total = frags.reduce((n, f) => n + f.count, 0);
        info.innerHTML = `<b>${frags.length}</b> fragments · ${total} residues`;
    }
    $('seq-bar-text').textContent = frags.map(f => f.seq).join('\n');
}

$('seq-bar-copy').addEventListener('click', () => {
    const text = $('seq-bar-text').textContent;
    if (!text) return;
    const done = () => {
        const btn = $('seq-bar-copy');
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
    };
    if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(done, () => legacyCopy(text, done));
    } else {
        legacyCopy(text, done);
    }
});

function legacyCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* clipboard unavailable */ }
    ta.remove();
    done();
}

$('sel-color-apply').addEventListener('click', () => {
    view3d.applyColorToSelection($('sel-color').value);
    updateFragmentUI();   // refresh the swatch (override now wins)
});

$('sel-color-reset').addEventListener('click', () => {
    view3d.resetColorOverrides();
    updateFragmentUI();   // swatch falls back to the scheme colour
});

// "Select element" menu: lists the elements present among the visible atoms
// (with counts); picking one selects all of them. Rebuilt whenever the
// visible atom set changes — structure load, hide/show, selection changes —
// so it always matches what is drawn. Rebuilding also resets the menu to its
// placeholder, making each pick a one-shot action. The same list feeds the
// Selection menu in the menu bar (dynamic "Select all <element>" items).
function refreshElementMenu() {
    const counts = view3d.getElementCounts();
    const menu = $('sel-element-menu');
    if (menu) {
        menu.innerHTML = '<option value="">— choose —</option>';
        for (const [el, n] of counts) {
            const opt = document.createElement('option');
            opt.value = el;
            opt.textContent = `${el} · ${n}`;
            menu.appendChild(opt);
        }
    }
    const list = $('sel-menu-elements');
    const heading = $('sel-menu-heading');
    if (list) {
        list.innerHTML = '';
        for (const [el, n] of counts) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.element = el;
            btn.textContent = `Select all ${el} · ${n}`;
            list.appendChild(btn);
        }
    }
    if (heading) heading.style.display = counts.length ? '' : 'none';
}

view3d.setSelectionCallback(updateSelectionUI);

$('sel-element-menu').addEventListener('change', (e) => {
    if (e.target.value) view3d.selectElement(e.target.value);
});

$('sel-hide').addEventListener('click', () => view3d.hideSelected());
$('sel-element').addEventListener('click', () => view3d.hideSelectedElement());
$('sel-isolate').addEventListener('click', () => view3d.isolateSelected());
$('sel-show').addEventListener('click', () => view3d.showAllAtoms());
$('sel-clear').addEventListener('click', () => view3d.clearSelection());

// --- boot ------------------------------------------------------------------------

// Debug handle (also handy from the browser console).
window.molvue = { mv, view3d };

initRangeReadouts();
syncUI();
syncToolbar();
loadText(DEFAULT_STRUCTURE);
