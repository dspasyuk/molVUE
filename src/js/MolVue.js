// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// MolVue — client-side molecular/structure drawing engine.
//
// Molecular viewer for SC-XRD and protein structures: a dependency-free,
// browser-based alternative to the figure export of PyMOL and Mercury.
// Load a CIF/PDB, style it, rotate it, and get publication-quality SVG (or
// PNG) — all in the browser.
//
// Usage:
//   import { MolVue } from 'molvue';
//
//   const mv = new MolVue({ width: 1200, height: 900 });
//   mv.load(cifText);                          // format auto-detected
//   mv.setStyle({ representation: 'ortep', supercell: [1, 1, 1] });
//   mv.setView({ azimuth: 30, elevation: 20 });
//
//   const svg = mv.render();                   // SVG string
//   mv.renderTo(document.getElementById('view')); // or straight to the DOM
//   mv.downloadSVG('figure.svg');
//   mv.downloadPNG('figure.png', 2);           // 2x rasterisation

import { CifParser } from './parse/CifParser.js';
import { PdbParser } from './parse/PdbParser.js';
import { Camera } from './render/Camera.js';
import { SceneBuilder, DEFAULT_STYLE } from './render/SceneBuilder.js';
import { SvgRenderer } from './render/SvgRenderer.js';

export class MolVue {
    /**
     * @param {Object} options
     * @param {number} options.width   canvas width px  (default 1200)
     * @param {number} options.height  canvas height px (default 900)
     * @param {Object} options.style   initial style overrides
     */
    constructor(options = {}) {
        this.width = options.width ?? 1200;
        this.height = options.height ?? 900;
        this.style = { ...DEFAULT_STYLE, ...(options.style || {}) };
        this.camera = new Camera({
            azimuth: options.azimuth ?? 25,
            elevation: options.elevation ?? 20,
        });
        this.zoom = 1;
        this.structure = null;
        this.lastScene = null;
        // Light rig mirrored from the WebGL viewer (ThreeViewer.getViewLighting)
        // so the SVG shades with the same lights; null = built-in default rig.
        this.lighting = null;
        // Keys of atoms hidden in the interactive viewer (selection → Hide).
        // The export drops them so hidden atoms stay hidden in the SVG; null
        // = nothing hidden. Set via setHiddenKeys().
        this.hiddenKeys = null;
        // Multiplier applied to style.labelSize for the SVG pipeline only.
        // The 3D viewer draws labels at a constant pixel size on screen; the
        // export canvas is taller than the viewport, so the exported figure
        // gets the same visual proportion by scaling with this factor (set by
        // the app from the viewer's height).
        this.labelScale = 1;
    }

    // --- loading ---------------------------------------------------------------

    /**
     * Load structure content.
     * @param {string} text    CIF or PDB file content
     * @param {Object} options { format: 'auto'|'cif'|'pdb', maxAtoms }
     */
    load(text, options = {}) {
        const format = options.format || this._guessFormat(text);
        const parser = format === 'pdb' ? new PdbParser() : new CifParser();
        this.structure = parser.parse(text, options);
        this.structure.format = format;
        this.fitView();
        return this.structure;
    }

    _guessFormat(text) {
        // Large PDB entries can have very long HEADER/REMARK blocks before the
        // first CRYST1/ATOM record, so scan a wide window and match on the
        // record names that open each format: CIF files start with a `data_`
        // block or `_tag` lines, PDB files with fixed-width record types.
        const head = String(text).slice(0, 65536);
        if (/^\s*data_\w|^\s*_\w+/m.test(head)) return 'cif';
        if (/^\s*(ATOM  |HETATM|CRYST1|HEADER|REMARK|TITLE\s|COMPND|MODEL\s)/m.test(head)) return 'pdb';
        return 'cif';
    }

    // --- styling / view ----------------------------------------------------------

    setStyle(partial) {
        Object.assign(this.style, partial);
        return this;
    }

    /**
     * Set the camera. Either by angles ({ azimuth, elevation }) or by an
     * exact orientation basis ({ basis: { right, up, view } }, as returned
     * by ThreeViewer.getViewBasis()) which can also carry roll — the way
     * the app mirrors the WebGL viewer's pose in the SVG export.
     */
    setView({ azimuth, elevation, zoom, basis, lighting } = {}) {
        if (basis) this.camera.setBasis(basis.right, basis.up, basis.view);
        else this.camera.setAngles(azimuth, elevation);
        if (zoom !== undefined) this.zoom = zoom;
        if (lighting !== undefined) this.lighting = lighting;
        return this;
    }

    // Mouse-drag rotation (dx, dy in px).
    rotateBy(dx, dy) {
        this.camera.rotateBy(dx * 0.4, -dy * 0.4);
        return this;
    }

    zoomBy(factor) {
        this.zoom = Math.max(0.05, Math.min(50, this.zoom * factor));
        return this;
    }

    // Re-fit: reset zoom to auto-fit.
    fitView() {
        this.zoom = 1;
        return this;
    }

    // --- rendering ---------------------------------------------------------------

    /**
     * Mirror the interactive viewer's hidden-atom set into the export so
     * atoms hidden on screen stay hidden in the rendered SVG.
     * @param {Set<string>|null} keys  atom keys (SceneBuilder.atomKey format)
     */
    setHiddenKeys(keys) {
        this.hiddenKeys = (keys && keys.size) ? keys : null;
        return this;
    }

    /** Build the scene (cache it for interactivity). */
    buildScene() {
        if (!this.structure) throw new Error('MolVue: no structure loaded');
        const style = this.labelScale !== 1
            ? { ...this.style, labelSize: this.style.labelSize * this.labelScale }
            : this.style;
        this.lastScene = SceneBuilder.build(
            this.structure, style, this.camera,
            this.width, this.height, this.zoom, this.hiddenKeys);
        return this.lastScene;
    }

    /** Render to an SVG document string. */
    render() {
        const scene = this.buildScene();
        return SvgRenderer.render(scene, {
            width: this.width,
            height: this.height,
            background: this.style.background,
            title: this.structure?.title,
            labelSize: this.style.labelSize * (this.labelScale ?? 1),
            labelColor: this.style.labelColor,
            labelFont: this.style.labelFont,
        });
    }

    /** Render straight into a DOM element (replaces its content). */
    renderTo(element) {
        element.innerHTML = this.render();
        return element;
    }

    // --- export -------------------------------------------------------------------

    downloadSVG(filename = 'molvue.svg') {
        const svg = this.render();
        this._download(new Blob([svg], { type: 'image/svg+xml' }), filename);
    }

    /** Rasterise the current SVG to PNG via an offscreen canvas. */
    downloadPNG(filename = 'molvue.png', scale = 2) {
        const svg = this.render();
        const blob = new Blob([svg], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = this.width * scale;
            canvas.height = this.height * scale;
            const ctx = canvas.getContext('2d');
            ctx.scale(scale, scale);
            ctx.drawImage(img, 0, 0);
            URL.revokeObjectURL(url);
            canvas.toBlob((png) => this._download(png, filename), 'image/png');
        };
        img.src = url;
    }

    _download(blob, filename) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }

    // --- info ------------------------------------------------------------------------

    info() {
        if (!this.structure) return null;
        const s = this.structure;
        return {
            title: s.title,
            format: s.format,
            spaceGroup: s.spaceGroup,
            cell: s.cell,
            cellIsReal: s.cellIsReal,
            atoms: s.atoms.length,
            truncated: s.truncated,
        };
    }
}

export { DEFAULT_STYLE };
