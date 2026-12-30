// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// ThreeViewer: WebGL renderer for molVUE, reproducing WebXTL's visual model:
//
//   - white background, perspective camera (75°), TrackballControls
//   - AmbientLight + key/fill DirectionalLights + an optional spotlight;
//     all intensities live-controllable through style (_applyLighting)
//   - atoms as InstancedMesh spheres, MeshStandardMaterial
//     (roughness 0.3, metalness 0.1), CPK colours, uniform 0.3 Å radius
//     with H × 0.6 (WebXTL defaults)
//   - bonds as instanced cylinders (radius 0.05 Å, #888888), split or
//     uniform colouring; symmetry-related contacts as dashed lines
//   - thermal ellipsoids: opaque coloured ellipsoids with white ribbon
//     rings (WebXTL's "ribbons"), from the ADP tensor eigen-decomposition
//   - sprite labels, unit-cell wireframe
//   - turntable spin: live rotation of the model about X / Y / Z through its
//     centre of mass (speed + direction controllable), plus a frame-accurate
//     capture mode that drives the spin angle explicitly — the basis of the
//     loop-animation video export
//
// Structure expansion / clipping / bond detection are shared with the SVG
// pipeline (SceneBuilder helpers), so 3D and SVG figures stay consistent.

import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

import { Crystal } from '../core/Crystal.js';
import { BondDetector } from '../core/BondDetector.js';
import { schemeColor, rainbowColor, atomicMass, luminance } from '../core/ElementData.js';
import { SymmetryAnalyzer, axisLabel } from '../core/SymmetryAnalyzer.js';
import { SceneBuilder, sphereRadius, labelOffset, leaderSegment, RING_TUBE } from '../render/SceneBuilder.js';
import { buildRibbon, buildNucleic } from '../render/Ribbon.js';
import { eigenSymmetric3x3, PROBABILITY_FACTOR } from '../core/Eigen.js';
import { residueOneLetter } from '../core/ResidueData.js';

const DEFAULTS = {
    representation: 'ortep',
    showHydrogens: true,
    radiusMode: 'uniform',
    atomScale: 0.30,
    hScale: 0.6,
    radiusScale: 1.0,
    colorScheme: 'classic',
    depthShade: 0,
    bondMode: 'covalent',
    metalThreshold: 2.5,
    nonMetalThreshold: 1.9,
    bondStyle: 'split',
    bondColor: '#888888',
    bondWidth: 0.10,
    symmetryBonds: true,
    showSymmetry: false,
    showADPs: true,
    ellipsoidScale: 1.2,
    ellipsoidOutline: true,
    showRings: true,           // WebXTL ribbon rings on the ellipsoids
    ortepStyle: false,   // classical hatched-ellipsoid ORTEP line-art look
    showLabels: 'cif',
    labelSize: 20,
    labelColor: '#000000',
    labelFont: 'Helvetica, Arial, sans-serif',
    labelDistance: 4,
    leaderWidth: 0.7,        // leader-line thickness in px (3D + SVG export)
    labelOptimize: false,
    hideHydrogenLabels: false,
    hideLabelsOn: 'none',     // none | selected | all — label-hiding scope
    showCell: false,
    cellColor: '#404040',
    supercell: [0, 0, 0],
    clip: true,
    background: '#ffffff',

    // --- lighting (WebGL viewer only) ---------------------------------------
    ambientIntensity: 0.45,   // ambient fill
    keyIntensity: 0.55,       // key directional light at (10,10,10)
    fillIntensity: 0.2,       // fill directional light from the opposite side
    spotEnabled: true,        // focused spotlight (on by default)
    spotIntensity: 1.0,
    spotAngle: 35,            // cone half-angle, degrees
    spotPenumbra: 1.0,        // 0 = hard edge, 1 = fully soft
    spotFollowCamera: true,   // ride with the camera; false = fixed world spot

    ribbonColorMode: 'rainbow', // rainbow (spectrum) | chain | ss | uniform
    showLigands: true,         // cartoon: draw HETATM ligands as ball & stick
    ligandColor: '#e67e22',    // monochrome ligand colour over the cartoon

    // --- cartoon sizes (match SceneBuilder DEFAULT_STYLE) -------------------
    cartoonScale: 1.2,        // global cartoon thickness / width multiplier
    helixScale: 1.2,          // alpha-helix coil size multiplier
    strandScale: 1.2,         // beta-strand width multiplier (arrowheads follow)
    loopScale: 1.2,           // loop / coil tube thickness multiplier
    dnaScale: 1.2,            // nucleic-acid backbone tube radius multiplier

    // --- presets / looks (PyMOLish Studio style presets) --------------------
    chainPalette: 'classic',  // 'classic' | a palette name from Palettes.js
    metalEnv: true,           // cartoon: draw metal centres + coordination shell
    cartoonWire: false,       // draw the cartoon as a wire mesh (preset: wire)
    wireOverlay: false,       // atom bonds as hairlines over the cartoon (technical)
    flatShading: false,       // unlit flat colours (contour cartoon, illustrated)
    outline: false,           // silhouette / crease outline (contour, illustrated)
};

// Colour used to highlight selected atoms.
const HIGHLIGHT = '#ff7f0e';

// Residue identity key (chain + sequence number + copy: symmetry op /
// lattice translation) for fragment selection and recolouring — replicas of
// one chain are distinct residues in a packing view. Nucleic cartoon quads
// carry the same fields.
const residueKey = (chain, resSeq, sym) =>
    `${chain || ''}:${resSeq}:${sym || 0}`;

// Missing residues (gaps in the deposited numbering) tolerated inside one
// secondary-structure fragment — a helix with unresolved turns is still one
// fragment, but two separate helices never merge.
const FRAG_GAP = 4;

// Metal centres for the cartoon "metal environment" pass: biologically
// relevant metals (transition series + Mg/Ca/Na/K) and the donor elements
// that coordinate them. A donor within COORD_CUT Å of a metal pulls its
// whole residue into the drawn environment.
const METALS = new Set([
    'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn',
    'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd',
    'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi',
    'Mg', 'Ca', 'Sr', 'Ba', 'Na', 'K',
]);
const DONORS = new Set(['N', 'O', 'S']);
const COORD_CUT = 2.8;

// Turntable spin axes (world-space, through the model's centre of mass).
const SPIN_AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

// Classical ORTEP figures and the black-carbon publication schemes draw plain
// black sticks; a user-picked bond colour always wins over the scheme default.
function uniformBondColor(style) {
    const blackScheme = style.colorScheme === 'classic' || style.colorScheme === 'classicVivid';
    if (style.ortepStyle || (blackScheme && style.bondColor === '#888888')) return '#111111';
    return style.bondColor;
}

export class ThreeViewer {
    /**
     * @param {HTMLElement} container element the canvas fills
     * @param {Object} options { projection: 'perspective' | 'orthographic' }
     */
    constructor(container, options = {}) {
        this.container = container;
        this.structure = null;
        this.style = { ...DEFAULTS };
        this.projection = options.projection || 'perspective';

        // --- scene (WebXTL setup) -------------------------------------------
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0xffffff);

        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            preserveDrawingBuffer: true,   // enables PNG export
        });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        container.appendChild(this.renderer.domElement);

        this.perspCamera = new THREE.PerspectiveCamera(75, 1, 0.1, 5000);
        this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
        this.camera = this.projection === 'orthographic' ? this.orthoCamera : this.perspCamera;

        // TrackballControls: rotation is a pure quaternion rotation around an
        // arbitrary axis — no spherical coordinates, no poles, no clamping.
        // The molecule can be spun continuously in any direction. (OrbitControls
        // clamps phi to [0, pi], so rotation "stops after 180 degrees" when the
        // molecule is tilted up or down — that dead-lock cannot be fixed by
        // clamping; it is inherent to the spherical parameterization.)
        this.controls = new TrackballControls(this.camera, this.renderer.domElement);
        // TrackballControls measures rotation in radians via _getMouseOnCircle,
        // where a full-canvas-width drag spans Δ = 2.0. rotateSpeed = 1 gives
        // only ~114° per full-width drag (sluggish); π gives a full-screen drag
        // ≈ one full 360° turn, matching the old OrbitControls feel. Sign kept
        // positive so the drag direction matches molVUE's previous behaviour.
        this.controls.rotateSpeed = Math.PI;
        this.controls.staticMoving = false;        // keep inertia
        this.controls.dynamicDampingFactor = 0.1;  // match the old OrbitControls feel
        // Default (1.2) zooms ~1.4× per wheel notch — too coarse for
        // inspecting structures. 0.5 gives a gentle ~12% step per notch.
        this.controls.zoomSpeed = 0.5;

        // Middle *click* (no drag) recentres the view: on an atom/ribbon it
        // centres on the picked point, on empty space on the molecule itself.
        // TrackballControls uses the middle button for zoom *drags*, so a
        // press-and-release that barely moves is free to act as a recentre
        // shortcut; preventDefault keeps the browser's middle-click autoscroll
        // bubble away. The 10 px radius tolerates hand tremor on real clicks.
        let midDown = null;
        const dom = this.renderer.domElement;
        dom.addEventListener('mousedown', (e) => {
            if (e.button !== 1) return;
            e.preventDefault();
            midDown = [e.clientX, e.clientY];
        });
        dom.addEventListener('mouseup', (e) => {
            if (e.button !== 1 || !midDown) return;
            const dx = e.clientX - midDown[0];
            const dy = e.clientY - midDown[1];
            midDown = null;
            if (dx * dx + dy * dy > 100) return;   // was a drag
            this.recenterView(this._pickPoint(e.clientX, e.clientY));
        });

        // Key + fill + ambient. The fill from the opposite side lifts the
        // shadow side so ribbons read as satin rather than flat matte; the
        // sum stays ≤1.0 on fully-lit faces to avoid washing colours out.
        // All intensities (and the optional spotlight below) are live-
        // controllable through style — see _applyLighting().
        this._lights = {};
        this._lights.ambient = new THREE.AmbientLight(0xffffff, 0.45);
        this.scene.add(this._lights.ambient);
        this._lights.key = new THREE.DirectionalLight(0xffffff, 0.55);
        this._lights.key.position.set(10, 10, 10);
        this.scene.add(this._lights.key);
        this._lights.fill = new THREE.DirectionalLight(0xffffff, 0.2);
        this._lights.fill.position.set(-10, -4, -8);
        this.scene.add(this._lights.fill);
        // Spotlight (off by default): a focused beam that adds depth cues to
        // spheres and ribbons. decay 0 + distance 0 keep the intensity
        // constant regardless of scene scale — Å-scale structures sit far
        // outside the range where three.js' physical falloff is meaningful.
        this._lights.spot = new THREE.SpotLight(
            0xffffff, 0, 0, THREE.MathUtils.degToRad(35), 0.4, 0);
        this._lights.spotTarget = new THREE.Object3D();
        this.scene.add(this._lights.spotTarget);
        this._lights.spot.target = this._lights.spotTarget;
        this.scene.add(this._lights.spot);
        // Scratch vectors for the per-frame follow-camera placement.
        this._spotUp = new THREE.Vector3();
        this._spotRight = new THREE.Vector3();
        this._applyLighting();

        this.group = new THREE.Group();
        this.scene.add(this.group);

        this._labelCache = new Map(); // text -> Sprite material
        this._labelSprites = [];
        // Leader lines tying displaced labels back to their atoms; the
        // buffer is refilled when a placement pass finishes. Fat lines
        // (LineSegments2) because WebGL ignores LineBasicMaterial.linewidth —
        // this is what makes the leader-thickness control live in 3D.
        const leaderGeom = new LineSegmentsGeometry();
        this._leaderMat = new LineMaterial({ color: 0x000000, linewidth: 1 });
        this._leaderMat.resolution.set(1, 1);   // updated in resize()/renderFrame()
        this._leaderLines = new LineSegments2(leaderGeom, this._leaderMat);
        this._leaderLines.renderOrder = 998;   // under the label sprites
        this._leaderLines.frustumCulled = false;
        this.group.add(this._leaderLines);
        this._animating = false;

        // --- turntable spin (model rotation animation) -----------------------
        // Rotates the model group — not the camera — about a world axis through
        // the model's centre of mass (the pivot is kept pinned to the origin by
        // _applyCenterPivot): lights sweep across the rotating structure, and
        // labels / cell / symmetry elements stay rigidly attached to the model.
        // Two modes share one orientation state:
        //   live      (enabled)    — the animation loop advances the angle by
        //                             wall-clock dt (preview, WebM recording)
        //   capturing (capturing)  — setSpinAngle() is driven explicitly per
        //                             frame (frame-accurate GIF recording)
        this._spin = {
            enabled: false,
            capturing: false,
            axis: 'y',          // 'x' | 'y' | 'z'
            speed: 60,          // degrees per second (live mode)
            direction: 1,       // +1 / -1
            angle: 0,           // accumulated rotation, radians
            base: null,         // group quaternion at angle 0 (spin start)
            lastT: 0,
        };
        this._spinQuat = new THREE.Quaternion();
        this._spinAxisVec = new THREE.Vector3();

        // Model centre (group-local coordinates) — the centre of mass, and the
        // pivot every rotation is applied about. See _applyCenterPivot().
        this._modelCenter = null;
        this._pivotTmp = new THREE.Vector3();

        // Label re-layout bookkeeping: while the camera moves (including the
        // damping tail) re-place labels at most every ~80 ms; when it settles,
        // one final layout runs. This keeps rotation smooth even when there
        // are thousands of labels.
        this._labelsDirty = true;
        this._lastLabelLayout = 0;
        this._layoutState = null;   // in-flight time-sliced placement pass

        // --- selection / hiding ------------------------------------------------
        // Stable per-atom keys survive rebuilds, so hidden/selected state is
        // preserved across style changes and camera moves.
        this._hidden = new Set();      // hidden atom keys
        this._selected = new Set();    // selected atom keys
        this._colorOverrides = new Map(); // atom key → custom hex (fragment recolour)
        this._pickables = [];          // meshes with userData.picks metadata
        this._currentAtoms = [];       // atoms of the last rebuild
        this._selectionCallback = null;
        this._attachPicking();

        // Box selection (Shift+drag rubber band). See _attachBoxSelect().
        this._boxSelect = null;        // in-flight box-selection gesture
        this._marquee = null;          // rubber-band overlay element
        this._attachBoxSelect();

        this._resizeObserver = new ResizeObserver(() => this.resize());
        this._resizeObserver.observe(container);
        this.resize();

        this._startLoop();
    }

    // --- public API -----------------------------------------------------------

    setStructure(structure) {
        // A genuinely new structure invalidates old atom keys; re-applying
        // the same structure after a style change must keep hidden/selected
        // state (keys are positional and survive rebuilds).
        if (structure !== this.structure) {
            this._hidden.clear();
            this._selected.clear();
            this._colorOverrides.clear();
        }
        this.structure = structure;
        this._applyLighting();
        this.rebuild();
        this._emitSelection();
        return this;
    }

    setStyle(partial) {
        Object.assign(this.style, partial);
        this._applyLighting();
        this.rebuild();
        return this;
    }

    /**
     * Push the lighting style keys onto the scene lights. Called from the
     * constructor, setStyle and setStructure — the demo app replaces
     * `view3d.style` wholesale on every refresh (bypassing setStyle), so
     * setStructure is the reliable hook for live lighting updates.
     */
    _applyLighting() {
        const s = this.style;
        const L = this._lights;
        L.ambient.intensity = s.ambientIntensity ?? 0.45;
        L.key.intensity = s.keyIntensity ?? 0.55;
        L.fill.intensity = s.fillIntensity ?? 0.2;
        L.spot.visible = !!s.spotEnabled;
        L.spot.intensity = s.spotIntensity ?? 1;
        L.spot.angle = THREE.MathUtils.degToRad(s.spotAngle ?? 35);
        L.spot.penumbra = s.spotPenumbra ?? 1;
        this._updateSpotPosition();
    }

    // Place the spotlight: following the camera it rides just up-and-right
    // of the eye (a 3/4 key light that always lights what you look at);
    // fixed, it sits at (15,15,15) and aims at the scene origin. The target
    // follows the orbit target in follow mode so the beam stays centred.
    _updateSpotPosition() {
        const L = this._lights;
        if (!L.spot.visible) return;
        if (this.style.spotFollowCamera !== false) {
            const cam = this.camera;
            this._spotUp.set(0, 1, 0).applyQuaternion(cam.quaternion);
            this._spotRight.set(1, 0, 0).applyQuaternion(cam.quaternion);
            L.spot.position.copy(cam.position)
                .addScaledVector(this._spotUp, 6)
                .addScaledVector(this._spotRight, 4);
            L.spotTarget.position.copy(this.controls.target);
        } else {
            L.spot.position.set(15, 15, 15);
            L.spotTarget.position.set(0, 0, 0);
        }
        L.spotTarget.updateMatrixWorld();
    }

    setProjection(kind) {
        this.projection = kind;
        const pos = this.camera.position.clone();
        const target = this.controls.target.clone();
        const up = this.camera.up.clone();
        this.camera = kind === 'orthographic' ? this.orthoCamera : this.perspCamera;
        this.camera.position.copy(pos);
        // TrackballControls rotates the camera's up vector along with the view,
        // so carry it over too — otherwise the view would roll on projection switch.
        this.camera.up.copy(up);
        this.controls.object = this.camera;
        this.resize();
        return this;
    }

    /**
     * Rasterise the current view to a PNG data URL.
     * @param {number} scale supersampling factor (default 3 → 3× linear
     *        resolution). The drawing buffer is temporarily enlarged while
     *        the CSS size stays put, then restored.
     */
    capturePNG(scale = 3) {
        const canvas = this.renderer.domElement;
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        if (!w || !h) return canvas.toDataURL('image/png');
        // Keep the buffer within common WebGL/canvas limits.
        const s = Math.min(scale, 8192 / Math.max(w, h));
        const pr = this.renderer.getPixelRatio();
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(Math.round(w * s), Math.round(h * s), false);
        this.renderer.render(this.scene, this.camera);
        const url = canvas.toDataURL('image/png');
        // Restore the on-screen size.
        this.renderer.setPixelRatio(pr);
        this.renderer.setSize(w, h);
        this.renderer.render(this.scene, this.camera);
        return url;
    }

    /**
     * Render the scene at a specific drawing-buffer width and return the
     * result as a PNG blob — the print-resolution path (e.g. 600-DPI figures).
     * Height follows the current aspect ratio; the buffer is temporarily
     * enlarged while the CSS size stays put, then restored. The width is
     * capped at the GPU's maximum renderbuffer/texture size, so the resolved
     * { width, height } may be smaller than requested on limited hardware.
     *
     * @param {number} targetWidthPx  desired drawing-buffer width in pixels
     * @returns {Promise<{ blob: Blob, width: number, height: number }>}
     */
    capturePNGBlob(targetWidthPx) {
        const canvas = this.renderer.domElement;
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        if (!w || !h) {
            return new Promise((resolve) => canvas.toBlob(
                (blob) => resolve({ blob, width: canvas.width, height: canvas.height }),
                'image/png'));
        }
        const gl = this.renderer.getContext();
        const maxDim = Math.min(
            gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 8192,
            gl.getParameter(gl.MAX_TEXTURE_SIZE) || 8192,
        );
        let tw = Math.round(targetWidthPx);
        let th = Math.round(tw * h / w);
        const cap = Math.min(1, maxDim / Math.max(tw, th));
        tw = Math.round(tw * cap);
        th = Math.round(th * cap);

        const pr = this.renderer.getPixelRatio();
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(tw, th, false);
        this.renderer.render(this.scene, this.camera);
        return new Promise((resolve) => {
            canvas.toBlob((blob) => {
                // Restore the on-screen size.
                this.renderer.setPixelRatio(pr);
                this.renderer.setSize(w, h);
                this.renderer.render(this.scene, this.camera);
                resolve({ blob, width: tw, height: th });
            }, 'image/png');
        });
    }

    // --- turntable spin / rotation animation ------------------------------------

    /**
     * Start a live spin of the model about a world axis. The animation loop
     * advances the angle by wall-clock dt, so one full turn takes exactly
     * 360/speed seconds regardless of the frame rate. Angle 0 is the model's
     * orientation at the moment of the call.
     *
     * @param {Object} opts { axis: 'x'|'y'|'z', speed: deg/s, direction: +1|-1 }
     */
    startSpin({ axis = 'y', speed = 60, direction = 1 } = {}) {
        const s = this._spin;
        s.axis = SPIN_AXES[axis] ? axis : 'y';
        s.speed = speed;
        s.direction = direction < 0 ? -1 : 1;
        s.angle = 0;
        s.base = this.group.quaternion.clone();
        s.enabled = true;
        s.capturing = false;
        s.lastT = performance.now();
        return this;
    }

    /** Stop a live spin (the model keeps its current orientation). */
    stopSpin() {
        this._spin.enabled = false;
        return this;
    }

    /** True while a live spin is running. */
    isSpinning() { return this._spin.enabled; }

    /**
     * Begin a frame-accurate spin capture (GIF export): angle 0 is the model's
     * current orientation and the live loop will NOT advance the angle — the
     * caller drives it with setSpinAngle() and renders with renderFrame().
     */
    beginSpinCapture(axis = 'y', direction = 1) {
        const s = this._spin;
        s.axis = SPIN_AXES[axis] ? axis : 'y';
        s.direction = direction < 0 ? -1 : 1;
        s.angle = 0;
        s.base = this.group.quaternion.clone();
        s.enabled = false;
        s.capturing = true;
        return this;
    }

    /**
     * Set the absolute spin angle (radians) about the capture axis, measured
     * from the orientation captured by beginSpinCapture()/startSpin().
     */
    setSpinAngle(rad) {
        const s = this._spin;
        if (!s.base) return;
        s.angle = rad;
        const a = SPIN_AXES[s.axis] || SPIN_AXES.y;
        this._spinAxisVec.set(a[0], a[1], a[2]);
        this._spinQuat.setFromAxisAngle(this._spinAxisVec, rad);
        // World-axis rotation: q = qAxis · qBase (the group's parent is the
        // scene, so the parent frame is the world frame).
        this.group.quaternion.copy(this._spinQuat).multiply(s.base);
        // Keep the centre of mass pinned to the world origin — without this
        // the model would orbit the view centre instead of spinning in place.
        this._applyCenterPivot();
    }

    /**
     * Pin the model's centre (this._modelCenter, group-local coordinates) to
     * the world origin whatever the group orientation. The group transform is
     * world = position + R·p, so mapping centre C → 0 requires
     * position = −R·C. rebuild() calls this when centring the assembly; the
     * spin calls it after every orientation change so the turntable rotates
     * about the centre of mass.
     */
    _applyCenterPivot() {
        const c = this._modelCenter;
        if (!c) { this.group.position.set(0, 0, 0); return; }
        this._pivotTmp.copy(c).applyQuaternion(this.group.quaternion);
        this.group.position.copy(this._pivotTmp).negate();
    }

    /** End a spin capture; the model returns to the captured (angle-0) pose. */
    endSpinCapture() {
        const s = this._spin;
        s.capturing = false;
        if (s.base) this.group.quaternion.copy(s.base);
        s.base = null;
        s.angle = 0;
        // Re-pin the centre: the group position still reflects the last
        // capture angle's pivot compensation.
        this._applyCenterPivot();
        return this;
    }

    /** Render one frame synchronously (for capture pipelines). */
    renderFrame() {
        this._syncLeaderResolution();
        this.renderer.render(this.scene, this.camera);
        return this;
    }

    /**
     * Recentre the view on the molecule, keeping orientation and zoom. The
     * model's centre of mass is pinned to the world origin by
     * _applyCenterPivot(), so recentring moves the orbit target back to the
     * origin while preserving the camera offset (view direction + distance).
     * Bound to a middle click on the viewer (see the constructor).
     */
    recenterView(point) {
        const t = this.controls.target;
        const off = this.camera.position.clone().sub(t);
        if (point) t.copy(point); else t.set(0, 0, 0);
        this.camera.position.copy(t).add(off);
        this.controls.update();
        return this;
    }

    // World-space point under (clientX, clientY), or null on empty space.
    // Same raycast as the click-selection, without touching the selection.
    _pickPoint(clientX, clientY) {
        if (!this._raycaster) return null;
        const el = this.renderer.domElement;
        const rect = el.getBoundingClientRect();
        this._mouse.set(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1);
        this.scene.updateMatrixWorld(true);
        this._raycaster.setFromCamera(this._mouse, this.camera);
        const hits = this._raycaster.intersectObjects(this._pickables, false);
        return hits.length ? hits[0].point : null;
    }

    /**
     * Current camera orientation as an orthonormal basis { right, up, view }
     * expressed in MODEL coordinates (the structure's Cartesian frame — the
     * same coordinates the SVG pipeline projects). `view` points from the
     * model toward the camera; right × up = view.
     *
     * Two rotations shape what the viewer shows: the trackball camera
     * rotation (camera.quaternion) and the turntable spin of the model group
     * (group.quaternion). Composing the camera basis with the INVERSE group
     * rotation folds both into one orientation of the camera relative to the
     * untransformed structure, so the SVG export can mirror the on-screen
     * pose exactly — including the roll a trackball drag produces, which
     * azimuth/elevation cannot express.
     */
    getViewBasis() {
        const qInv = this.group.quaternion.clone().invert();
        const axis = (x, y, z) => new THREE.Vector3(x, y, z)
            .applyQuaternion(this.camera.quaternion)
            .applyQuaternion(qInv)
            .toArray();
        return {
            right: axis(1, 0, 0),
            up: axis(0, 1, 0),
            view: axis(0, 0, 1),   // camera +Z points toward the viewer
        };
    }

    /**
     * The viewer's live light rig as { ambient, key, fill, spot } with unit
     * directions pointing TOWARD each light, expressed in MODEL coordinates
     * (the group's spin folded out, same frame as getViewBasis) plus the
     * current intensities. The SVG pipeline feeds these straight into its
     * linear-space diffuse term so both renderers shade with the identical
     * rig instead of two ad-hoc ones.
     */
    getViewLighting() {
        const s = this.style;
        const qInv = this.group.quaternion.clone().invert();
        const toModel = (v) => v.clone().normalize().applyQuaternion(qInv).toArray();
        const L = this._lights;
        const rig = {
            ambient: s.ambientIntensity ?? 0.45,
            key: {
                dir: toModel(L.key.position),
                intensity: s.keyIntensity ?? 0.55,
            },
            fill: {
                dir: toModel(L.fill.position),
                intensity: s.fillIntensity ?? 0.2,
            },
        };
        if (s.spotEnabled !== false) {
            // Direction from the lit point (spot target) toward the lamp.
            const d = L.spot.position.clone().sub(L.spotTarget.position);
            rig.spot = {
                dir: toModel(d),
                intensity: (s.spotIntensity ?? 1) * 0.5,  // cone-averaged
                enabled: true,
            };
        }
        return rig;
    }

    /**
     * Restore a camera orientation previously reported by getViewBasis()
     * (e.g. from a saved session). Stops any spin and unwinds the model group
     * so the basis maps 1:1 onto the camera, keeps the current view distance,
     * and re-aims the camera along the saved view direction.
     */
    setViewBasis({ right, up, view } = {}) {
        if (!right || !up || !view) return this;
        this.stopSpin();
        this._spin.base = null;
        this._spin.angle = 0;
        this.group.quaternion.identity();
        this._applyCenterPivot();
        const m = new THREE.Matrix4().makeBasis(
            new THREE.Vector3(...right),
            new THREE.Vector3(...up),
            new THREE.Vector3(...view));
        const q = new THREE.Quaternion().setFromRotationMatrix(m);
        const dist = this.camera.position.distanceTo(this.controls.target)
            || (this._lastRadius || 10) * 3;
        this.camera.quaternion.copy(q);
        this.camera.up.set(...up).normalize();
        this.camera.position.copy(this.controls.target)
            .addScaledVector(new THREE.Vector3(...view).normalize(), dist);
        this.controls.update();
        return this;
    }

    /** Reset the camera to the default orientation and re-frame. */
    resetView() {
        // A reset restores the whole default view — including the model's
        // orientation, so any running spin is stopped and unwound.
        this.stopSpin();
        this._spin.base = null;
        this._spin.angle = 0;
        this.group.quaternion.identity();
        this._applyCenterPivot();
        this.camera.position.set(0, 0, 1);
        // TrackballControls mutates camera.up while rotating; restore it so the
        // reset view is not rolled.
        this.camera.up.set(0, 1, 0);
        this.controls.target.set(0, 0, 0);
        // Snap the internal state so damping doesn't fight the reset.
        this.controls.update();
        if (this._lastRadius) this._frameCamera(this._lastRadius);
        return this;
    }

    // --- selection / hiding API ------------------------------------------------

    /** Stable identity key for an expanded atom (survives rebuilds). */
    _atomKey(a) {
        return `${a.element}|${a.label || ''}|${a.cart[0].toFixed(3)},${a.cart[1].toFixed(3)},${a.cart[2].toFixed(3)}`;
    }

    /** Currently selected atoms (from the last rebuild). */
    getSelectedAtoms() {
        return this._currentAtoms.filter(a => this._selected.has(this._atomKey(a)));
    }

    /** Number of hidden atoms. */
    getHiddenCount() { return this._hidden.size; }

    /**
     * Keys (SceneBuilder.atomKey format) of the currently hidden atoms, for
     * mirroring the on-screen hiding into the SVG export.
     */
    getHiddenKeys() { return this._hidden; }

    /** Called with (selectedAtoms, hiddenCount) whenever selection changes. */
    setSelectionCallback(fn) {
        this._selectionCallback = fn;
        return this;
    }

    clearSelection() {
        this._selected.clear();
        this.rebuild();
        this._emitSelection();
        return this;
    }

    /** Hide every selected atom. */
    hideSelected() {
        for (const a of this.getSelectedAtoms()) this._hidden.add(this._atomKey(a));
        this._selected.clear();
        this.rebuild();
        this._emitSelection();
        return this;
    }

    /** Hide every atom of the first selected atom's element. */
    hideSelectedElement() {
        const sel = this.getSelectedAtoms();
        if (!sel.length) return this;
        const el = sel[0].element;
        for (const a of this._currentAtoms)
            if (a.element === el) this._hidden.add(this._atomKey(a));
        this.rebuild();
        this._emitSelection();
        return this;
    }

    /** Show only the selected atoms (hide everything else). */
    isolateSelected() {
        const sel = this.getSelectedAtoms();
        if (!sel.length) return this;
        const keep = new Set(sel.map(a => this._atomKey(a)));
        // Additive: atoms hidden by earlier Hide operations must keep their
        // keys — replacing the set would resurrect them on the next rebuild.
        for (const a of this._currentAtoms)
            if (!keep.has(this._atomKey(a))) this._hidden.add(this._atomKey(a));
        this._selected = keep;
        this.rebuild();
        this._emitSelection();
        return this;
    }

    /** Un-hide everything. */
    showAllAtoms() {
        this._hidden.clear();
        this.rebuild();
        this._emitSelection();
        return this;
    }

    /** Select every visible atom of one element (replaces the selection). */
    selectElement(el) {
        this._selected = new Set(
            this._currentAtoms.filter(a => a.element === el).map(a => this._atomKey(a)));
        this.rebuild();
        this._emitSelection();
        return this;
    }

    // --- fragment selection (protein / nucleic cartoon) -------------------------

    /**
     * Residues of the visible atoms grouped per chain *copy* (chain + symTag),
     * in residue order, each with its ss class and atom keys. Replicas of one
     * chain in a packing view share resSeq but are distinct fragments, and
     * ss-run expansion must never walk from one copy into another.
     */
    _residueGroups() {
        const groups = new Map();   // chain|symTag → residue list
        for (const a of this._currentAtoms) {
            if (a.resSeq === undefined || a.resSeq === null) continue;
            const gk = `${a.chain || ''}|${a.symTag || 0}`;
            let list = groups.get(gk);
            if (!list) groups.set(gk, list = []);
            let r = list.find(x => x.resSeq === a.resSeq);
            if (!r) {
                r = { resSeq: a.resSeq, ss: a.ss || 'c',
                      resName: a.resName || '', keys: [] };
                list.push(r);
            }
            r.keys.push(this._atomKey(a));
        }
        for (const list of groups.values())
            list.sort((p, q) => p.resSeq - q.resSeq);
        return groups;
    }

    /**
     * Atom keys of the fragment at (chain, resSeq): the contiguous run of the
     * same secondary-structure class (helix / strand) around the residue, or
     * the single residue when it is coil. Numbering gaps up to FRAG_GAP
     * (missing density) stay inside one fragment.
     */
    _fragmentAtomKeys(chain, resSeq, sym) {
        const list = this._residueGroups().get(`${chain || ''}|${sym || 0}`);
        if (!list) return [];
        const i = list.findIndex(r => r.resSeq === resSeq);
        if (i < 0) return [];
        const r = list[i];
        if (r.ss !== 'h' && r.ss !== 'e') return r.keys.slice();
        let lo = i, hi = i;
        while (lo > 0 && list[lo - 1].ss === r.ss &&
               list[lo].resSeq - list[lo - 1].resSeq <= FRAG_GAP) lo--;
        while (hi + 1 < list.length && list[hi + 1].ss === r.ss &&
               list[hi + 1].resSeq - list[hi].resSeq <= FRAG_GAP) hi++;
        const keys = [];
        for (let j = lo; j <= hi; j++) keys.push(...list[j].keys);
        return keys;
    }

    /**
     * The current selection grouped into fragments — contiguous same-ss runs
     * per chain — each with its one-letter sequence, for the Selection card.
     * @returns {Array<{chain:string, ss:string, from:number, to:number,
     *                  count:number, seq:string}>}
     */
    getSelectionFragments() {
        const res = new Map();   // chain|symTag → Map(resSeq → {ss, resName})
        for (const a of this.getSelectedAtoms()) {
            if (a.resSeq === undefined || a.resSeq === null) continue;
            // Per chain copy: the same residue number in two lattice copies
            // is two fragments, not one.
            const gk = `${a.chain || ''}|${a.symTag || 0}`;
            let m = res.get(gk);
            if (!m) res.set(gk, m = new Map());
            if (!m.has(a.resSeq))
                m.set(a.resSeq, { ss: a.ss || 'c', resName: a.resName || '' });
        }
        const frags = [];
        for (const [gk, m] of res) {
            const ch = gk.slice(0, gk.indexOf('|'));
            let cur = null;
            for (const seq of [...m.keys()].sort((p, q) => p - q)) {
                const r = m.get(seq);
                if (cur && cur.ss === r.ss && seq - cur.to <= FRAG_GAP) {
                    cur.to = seq;
                    cur.count++;
                    cur.seq += residueOneLetter(r.resName);
                } else {
                    cur = {
                        chain: ch, ss: r.ss, from: seq, to: seq, count: 1,
                        seq: residueOneLetter(r.resName),
                    };
                    frags.push(cur);
                }
            }
        }
        return frags;
    }

    /**
     * Effective current colour of the selection: a custom override when one
     * was applied to any selected atom, else the scheme colour of the first
     * selected atom. Pre-fills the sequence strip's colour swatch so "Apply"
     * never repaints with a stale default.
     */
    getSelectionColor() {
        const atoms = this.getSelectedAtoms();
        if (!atoms.length) return null;
        for (const a of atoms) {
            const ov = this._colorOverrides.get(this._atomKey(a));
            if (ov) return ov;
        }
        return this._baseColor ? this._baseColor(atoms[0]) : null;
    }

    /**
     * Custom colour for every selected atom (persists across rebuilds and
     * representations); returns the number of atoms coloured.
     */
    applyColorToSelection(color) {
        const atoms = this.getSelectedAtoms();
        for (const a of atoms) this._colorOverrides.set(this._atomKey(a), color);
        this.rebuild();
        return atoms.length;
    }

    /** Drop all custom colours. */
    resetColorOverrides() {
        this._colorOverrides.clear();
        this.rebuild();
        return this;
    }

    /** [element, count] pairs among the visible atoms, most numerous first. */
    getElementCounts() {
        const counts = new Map();
        for (const a of this._currentAtoms)
            counts.set(a.element, (counts.get(a.element) || 0) + 1);
        return [...counts.entries()].sort((p, q) => q[1] - p[1]);
    }

    _emitSelection() {
        if (this._selectionCallback) this._selectionCallback(this.getSelectedAtoms(), this._hidden.size);
    }

    /** Canvas-pixel position of an expanded atom (for tests / overlays). */
    atomScreenPosition(atom) {
        const v = new THREE.Vector3(
            atom.cart[0] + this.group.position.x,
            atom.cart[1] + this.group.position.y,
            atom.cart[2] + this.group.position.z);
        v.project(this.camera);
        const rect = this.renderer.domElement.getBoundingClientRect();
        return [(v.x * 0.5 + 0.5) * rect.width, (-v.y * 0.5 + 0.5) * rect.height];
    }

    resize() {
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        if (!w || !h) return;

        const aspect = w / h;
        this.perspCamera.aspect = aspect;
        this.perspCamera.updateProjectionMatrix();

        const frustum = this._frustumSize || 40;
        this.orthoCamera.left = -frustum * aspect / 2;
        this.orthoCamera.right = frustum * aspect / 2;
        this.orthoCamera.top = frustum / 2;
        this.orthoCamera.bottom = -frustum / 2;
        this.orthoCamera.updateProjectionMatrix();

        this.renderer.setSize(w, h);
        this._syncLeaderResolution();

        // TrackballControls needs fresh screen dimensions for its rotate/pan math.
        this.controls.handleResize();
        this._layoutLabels();
    }

    dispose() {
        this._animating = false;
        this._resizeObserver.disconnect();
        this._clearGroup();
        if (this._marquee) { this._marquee.remove(); this._marquee = null; }
        this.controls.dispose();
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }

    // --- scene construction ------------------------------------------------------

    rebuild() {
        if (!this.structure) return;
        this._clearGroup();
        this._pickables = [];

        const style = this.style;
        const structure = this.structure;
        const crystal = new Crystal(structure.cell);
        const hasCell = structure.cellIsReal !== false;
        const bg = style.background && style.background !== 'none' ? style.background : '#ffffff';
        this.scene.background = new THREE.Color(bg);

        // 1. symmetry expansion + supercell + clipping (shared with SVG path)
        const ops = SceneBuilder._resolveOps(structure, style);
        let atoms = SceneBuilder._expand(structure.atoms, ops, style, crystal, hasCell);

        if (!style.showHydrogens) {
            atoms = atoms.filter(a => a.element !== 'H');
        }

        // user-hidden atoms (selection menu)
        if (this._hidden.size) {
            atoms = atoms.filter(a => !this._hidden.has(this._atomKey(a)));
        }

        // 2. bonds (same detector/modes as the SVG pipeline). Point clouds and
        //    cartoons draw no bonds, so skip detection entirely — on a large
        //    protein this saves a full O(N) neighbour search on every rebuild.
        //    Exception: the 'technical' preset (wireOverlay) draws the bonds as
        //    hairlines over the cartoon, so it must run detection even in
        //    ribbon mode or the overlay would have nothing to draw.
        const noBonds = (style.representation === 'points' || style.representation === 'ribbon')
            && !style.wireOverlay;
        const bondAtoms = noBonds ? []
            : atoms.map(a => ({ element: a.element, x: a.cart[0], y: a.cart[1], z: a.cart[2] }));
        let bonds = bondAtoms.length > 1
            ? BondDetector.detect(bondAtoms, {
                crystal: null, periodic: false,
                mode: style.bondMode,
                metalThreshold: style.metalThreshold,
                nonMetalThreshold: style.nonMetalThreshold,
            })
            : [];

        // Cell content as whole molecules (shared with the SVG path): keep the
        // components centred in the (super)cell, drawn complete.
        if (style.clip && hasCell && style.showCell !== false) {
            const [na, nb, nc] = style.supercell || [0, 0, 0];
            SceneBuilder.selectWholeMolecules(atoms, bonds, crystal,
                [-na, -nb, -nc], [1 + na, 1 + nb, 1 + nc]);
        }

        // clip: draw only atoms inside the box
        if (atoms.some(a => a.visible === false)) {
            const indexMap = new Map();
            const drawn = [];
            for (let i = 0; i < atoms.length; i++) {
                if (atoms[i].visible) { indexMap.set(i, drawn.length); drawn.push(atoms[i]); }
            }
            bonds = bonds
                .filter(b => indexMap.has(b.a) && indexMap.has(b.b))
                .map(b => ({ a: indexMap.get(b.a), b: indexMap.get(b.b) }));
            atoms = drawn;
        }
        this._currentAtoms = atoms;

        // 3. centre the assembly on its centre of mass (mass-weighted over the
        //    visible atoms; bounding-box centre when no masses are known). The
        //    same point is the turntable-spin pivot — see _applyCenterPivot().
        let min = [Infinity, Infinity, Infinity];
        let max = [-Infinity, -Infinity, -Infinity];
        for (const a of atoms) {
            for (let k = 0; k < 3; k++) {
                if (a.cart[k] < min[k]) min[k] = a.cart[k];
                if (a.cart[k] > max[k]) max[k] = a.cart[k];
            }
        }
        if (!atoms.length && hasCell) {
            for (let i = 0; i < 2; i++)
                for (let j = 0; j < 2; j++)
                    for (let k = 0; k < 2; k++) {
                        const c = crystal.fracToCart(i, j, k);
                        for (let d = 0; d < 3; d++) {
                            if (c[d] < min[d]) min[d] = c[d];
                            if (c[d] > max[d]) max[d] = c[d];
                        }
                    }
        }
        let center = null;
        if (atoms.length) {
            let mass = 0;
            const com = [0, 0, 0];
            for (const a of atoms) {
                const w = atomicMass(a.element);
                if (w <= 0) continue;
                mass += w;
                com[0] += w * a.cart[0];
                com[1] += w * a.cart[1];
                com[2] += w * a.cart[2];
            }
            if (mass > 0) center = [com[0] / mass, com[1] / mass, com[2] / mass];
        }
        if (!center) {
            center = atoms.length || hasCell
                ? [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
                : [0, 0, 0];
        }
        this._modelCenter = new THREE.Vector3(center[0], center[1], center[2]);
        this._applyCenterPivot();

        let radius = 0;
        for (const a of atoms) {
            const d = Math.hypot(a.cart[0] - center[0], a.cart[1] - center[1], a.cart[2] - center[2]);
            if (d > radius) radius = d;
        }
        if (!atoms.length && hasCell) {
            radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
        }
        radius = Math.max(radius, 1) + 1.5; // WebXTL padding

        // 4. meshes
        const colorOf = (el) => {
            if (style.colorMap && style.colorMap[el]) return style.colorMap[el];
            return schemeColor(el, style.colorScheme);
        };
        // Per-atom colour resolver: the 'rainbow' scheme sweeps the spectrum
        // along deposition order (srcIndex) — the protein-cartoon convention —
        // while every other scheme is element-based.
        const baseColor = (() => {
            if (style.colorScheme !== 'rainbow') return (a) => colorOf(a.element);
            let maxSrc = 0;
            for (const a of atoms) maxSrc = Math.max(maxSrc, a.srcIndex || 0);
            return (a) => rainbowColor(maxSrc > 0 ? (a.srcIndex || 0) / maxSrc : 0);
        })();
        // Per-atom custom colours (sequence strip → "Apply") win over the
        // scheme, in every representation.
        const atomColor = (a) =>
            this._colorOverrides.get(this._atomKey(a)) || baseColor(a);
        this._baseColor = baseColor;   // for getSelectionColor()

        const isOrtep = style.representation === 'ortep';
        const isRibbon = style.representation === 'ribbon';
        const showSpheres = !['sticks', 'wire', 'ribbon'].includes(style.representation);
        // Ellipsoids belong to the ORTEP representation — switching
        // representation elsewhere must never leave them drawn over
        // ball-and-stick / sticks / wireframe / cartoon figures.
        const showEllipsoids = style.showADPs && isOrtep;
        const uniformBonds = style.bondStyle === 'uniform' || isOrtep;

        if (isRibbon) {
            // --- cartoon: one merged ribbon mesh along the backbone --------
            this._buildRibbon(atoms, style);
            // 'technical' preset: the cartoon plus every bond as a hairline.
            // The overlay is drawn depth-test-off so the hairlines read through
            // the ribbon — otherwise they sit inside the cartoon and the preset
            // is indistinguishable from a plain publication cartoon.
            if (style.wireOverlay) {
                // bonds are {a, b} index pairs; _buildBonds wants {A, B} atom
                // objects (the atom path converts them the same way).
                const solid = [];
                for (const b of bonds) {
                    if (style.symmetryBonds && atoms[b.a].molTag !== atoms[b.b].molTag) continue;
                    solid.push({ A: atoms[b.a], B: atoms[b.b] });
                }
                this._buildBonds(solid, atomColor,
                    { ...style, representation: 'wire', bondWidth: 0.06, overlay: true }, false);
            }
            // Metalloproteins: the cartoon alone hides the HETATM metal and
            // its coordination shell — draw them as ball & stick on top.
            if (style.metalEnv) this._buildMetalEnv(atoms, style, atomColor);
            // Organic ligands and ions: same treatment, one accent colour.
            if (style.showLigands) this._buildLigands(atoms, style, atomColor);
            this._labelBonds = [];
        } else {
            // --- atoms ---------------------------------------------------------
            if (showSpheres) {
                // In ORTEP the spheres of atoms with ADPs are replaced by their
                // ellipsoid shells — with the ADP *overlay* the spheres stay
                // visible (WebXTL behaviour: atoms do not vanish).
                // In the "points" rep sphereRadius() returns a small dot radius,
                // so atoms render as a shaded point cloud without bonds.
                const replaceSpheres = isOrtep && showEllipsoids;
                this._buildAtoms(atoms, atomColor, style, replaceSpheres);
            }

            // --- bonds (the "points" rep is a pure atom-site cloud: no bonds) ----
            if (style.representation !== 'points') {
                const solidBonds = [];
                const contactBonds = [];
                for (const b of bonds) {
                    const A = atoms[b.a], B = atoms[b.b];
                    const isContact = style.symmetryBonds && A.molTag !== B.molTag;
                    (isContact ? contactBonds : solidBonds).push({ A, B });
                }
                this._buildBonds(solidBonds, atomColor, style, uniformBonds);
                if (contactBonds.length) this._buildDashedContacts(contactBonds, style);
                this._labelBonds = solidBonds.concat(contactBonds);
            } else {
                this._labelBonds = [];
            }

            // --- thermal ellipsoids (WebXTL: opaque shell + white ribbon rings) ------
            if (showEllipsoids) {
                this._buildEllipsoids(atoms, crystal, atomColor, style);
            }
        }

        // --- unit cell -------------------------------------------------------------
        if (style.showCell && hasCell) {
            this._buildCell(crystal, style);
        }

        // --- symmetry elements (WebXTL: axes, inversion centres, planes) -------------
        if (style.showSymmetry && hasCell) {
            // Symmetry elements come from the deposited symmetry even when the
            // cell view is off — _resolveOps() collapses to the identity op in
            // the molecular view, which would leave tb-sym drawing nothing.
            const symOps = SceneBuilder._resolveOps(structure, { ...style, showCell: true });
            this._buildSymmetry(crystal, symOps, style);
        }

        // --- labels -------------------------------------------------------------------
        this._labelAtoms = atoms;
        // Frame first: the placement pass inside _buildLabels then runs with
        // the final camera (framing afterwards would waste a full pass).
        this._frameCamera(radius);
        // Reference world-units-per-pixel at the fitted view. Label world
        // height = size × this, so a label reads `size` px when framed and
        // then scales with the structure as the user zooms (proportional).
        {
            const pxH = this.renderer.domElement.clientHeight || 1;
            if (this.camera.isOrthographicCamera) {
                this._labelWorldPerPx = (this.camera.top - this.camera.bottom) /
                    (this.camera.zoom || 1) / pxH;
            } else {
                const d0 = this.camera.position.distanceTo(this.controls.target);
                this._labelWorldPerPx = 2 * d0 *
                    Math.tan(((this.camera.fov || 50) * Math.PI / 180) / 2) / pxH;
            }
        }
        if (style.showLabels !== 'none' && style.hideLabelsOn !== 'all') {
            this._buildLabels(atoms, style);
        } else {
            // Labels suppressed: the leader buffer is persistent across
            // rebuilds (_clearGroup keeps it), so it must be emptied here or
            // stale leader lines keep drawing for labels that no longer exist.
            // Dropping the in-flight layout state stops a half-finished pass
            // from re-adding them / moving dead sprites on re-enable.
            this._layoutState = null;
            this._labelItems = [];
            this._rebuildLeaders();
        }
    }

    // --- mesh builders ---------------------------------------------------------------

    _buildAtoms(atoms, atomColor, style, hideWithEllipsoids, radiusOf) {
        // One instanced mesh with per-instance colour: element-based schemes
        // and the per-atom rainbow scheme both fit, and the whole point cloud
        // stays a single draw call.
        const list = [];
        for (const a of atoms) {
            // radiusOf(a) (optional) overrides the per-atom size — used by
            // the metal-environment pass to draw metals as big balls.
            const r = radiusOf ? (radiusOf(a) ?? sphereRadius(a, style))
                               : sphereRadius(a, style);
            if (r <= 0) continue;
            if (hideWithEllipsoids && (a.aniso || a.anisoOrth || a.uiso > 0)) continue;
            list.push({ a, r, c: atomColor(a) });
        }
        if (!list.length) return;

        // 40×40 segments: smooth silhouettes even when a print-resolution
        // export draws each atom hundreds of pixels across.
        const geo = new THREE.SphereGeometry(1, 40, 40);
        const mat = style.flatShading
            ? new THREE.MeshBasicMaterial({ color: 0xffffff })
            : new THREE.MeshStandardMaterial({
                color: 0xffffff, roughness: 0.3, metalness: 0.1,
            });
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        // Overlay pass (cartoon ligands): depth-test-off so the balls read on
        // top of the ribbon instead of hiding inside the fold.
        if (style.overlay) {
            mat.depthTest = false;
            mat.depthWrite = false;
            mesh.renderOrder = 10;
        }
        const dummy = new THREE.Object3D();
        const color = new THREE.Color();
        const picks = [];
        list.forEach((it, i) => {
            dummy.position.set(it.a.cart[0], it.a.cart[1], it.a.cart[2]);
            dummy.scale.setScalar(it.r);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            const key = this._atomKey(it.a);
            picks.push({ key, atom: it.a, element: it.a.element });
            // White base material + per-instance colour so selected atoms can
            // be highlighted without rebuilding the material.
            mesh.setColorAt(i, color.set(this._selected.has(key) ? HIGHLIGHT : it.c));
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.userData.picks = picks;
        this._pickables.push(mesh);
        this.group.add(mesh);
        if (style.outline) {
            // Illustrated atoms: inverted-hull outline — backfaces of a
            // slightly larger sphere give the classic toon silhouette.
            const dark = luminance(style.background || '#ffffff') > 0.5;
            const omat = new THREE.MeshBasicMaterial({
                color: dark ? '#111111' : '#f2f2f2', side: THREE.BackSide,
            });
            const omesh = new THREE.InstancedMesh(geo, omat, list.length);
            list.forEach((it, i) => {
                dummy.position.set(it.a.cart[0], it.a.cart[1], it.a.cart[2]);
                dummy.scale.setScalar(it.r * 1.07);
                dummy.updateMatrix();
                omesh.setMatrixAt(i, dummy.matrix);
            });
            omesh.instanceMatrix.needsUpdate = true;
            this.group.add(omesh);
        }
    }

    _buildBonds(bonds, atomColor, style, uniform) {
        if (!bonds.length) return;
        // Wireframe: hairline segments instead of 3D cylinders.
        if (style.representation === 'wire') {
            this._buildWireBonds(bonds, atomColor, style, uniform);
            return;
        }
        const radius = Math.max(style.bondWidth / 2, 0.01);
        // 24 radial segments (was 12): a 12-gon prism is visibly faceted at
        // print resolution; 24 reads as a smooth cylinder.
        const geo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
        const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.05 });
        const mesh = new THREE.InstancedMesh(geo, mat, bonds.length * (uniform ? 1 : 2));
        // Overlay pass (cartoon ligands): see _buildAtoms — sticks stay on
        // top of the ribbon instead of hiding inside the fold.
        if (style.overlay) {
            mat.depthTest = false;
            mat.depthWrite = false;
            mesh.renderOrder = 10;
        }

        const dummy = new THREE.Object3D();
        const up = new THREE.Vector3(0, 1, 0);
        const dir = new THREE.Vector3();
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        const mid = new THREE.Vector3();
        const color = new THREE.Color();
        let idx = 0;

        const segment = (p1, p2, col) => {
            a.set(p1[0], p1[1], p1[2]);
            b.set(p2[0], p2[1], p2[2]);
            dir.subVectors(b, a);
            const len = dir.length();
            if (len < 1e-6) return;
            mid.addVectors(a, b).multiplyScalar(0.5);
            dummy.position.copy(mid);
            dummy.quaternion.setFromUnitVectors(up, dir.normalize());
            dummy.scale.set(radius, len, radius);
            dummy.updateMatrix();
            mesh.setMatrixAt(idx, dummy.matrix);
            mesh.setColorAt(idx, color.set(col));
            idx++;
        };

        for (const { A, B } of bonds) {
            if (uniform) {
                segment(A.cart, B.cart, uniformBondColor(style));
            } else {
                segment(A.cart, [(A.cart[0] + B.cart[0]) / 2, (A.cart[1] + B.cart[1]) / 2, (A.cart[2] + B.cart[2]) / 2], atomColor(A));
                segment([(A.cart[0] + B.cart[0]) / 2, (A.cart[1] + B.cart[1]) / 2, (A.cart[2] + B.cart[2]) / 2], B.cart, atomColor(B));
            }
        }
        mesh.count = idx;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        this.group.add(mesh);
    }

    // Wireframe bonds: thin coloured line segments (split at the midpoint
    // like the two-colour sticks, or uniform bond colour).
    _buildWireBonds(bonds, atomColor, style, uniform) {
        const positions = [];
        const colors = [];
        const color = new THREE.Color();
        const push = (p, col) => {
            positions.push(p[0], p[1], p[2]);
            color.set(col);
            colors.push(color.r, color.g, color.b);
        };
        for (const { A, B } of bonds) {
            if (uniform) {
                push(A.cart, uniformBondColor(style));
                push(B.cart, uniformBondColor(style));
            } else {
                const m = [(A.cart[0] + B.cart[0]) / 2,
                           (A.cart[1] + B.cart[1]) / 2,
                           (A.cart[2] + B.cart[2]) / 2];
                push(A.cart, atomColor(A));
                push(m, atomColor(A));
                push(m, atomColor(B));
                push(B.cart, atomColor(B));
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        // The wireOverlay (technical preset) draws its hairlines in the
        // transparent pass, depth-test-off and with a high renderOrder, so the
        // lines read on top of the cartoon instead of hiding inside it; a plain
        // wireframe keeps normal depth behaviour.
        const overlay = !!style.overlay;
        const mat = new THREE.LineBasicMaterial({
            vertexColors: true,
            depthTest: !overlay,
            depthWrite: !overlay,
            transparent: overlay,
        });
        const lines = new THREE.LineSegments(geo, mat);
        if (overlay) lines.renderOrder = 10;
        this.group.add(lines);
    }

    // Cartoon metal-environment pass (metalloproteins). The ribbon alone
    // hides every HETATM, so a metal centre and the residues holding it
    // vanish from the figure. This draws, on top of the cartoon:
    //   - every metal ion's residue (e.g. a Cr chelate) and the residues of
    //     donor atoms (N/O/S) within COORD_CUT Å of the metal, as ball &
    //     stick (their internal bonds via the shared detector, minus any
    //     metal-involving pair — those are coordination contacts);
    //   - the metal→donor contacts as dashed lines, like symmetry bonds.
    // Waters are skipped so the shell reads as the protein environment.
    // Cartoon + ligands (PyMOL's `show sticks, not polymer`): every HETATM
    // residue except waters draws as ball & stick on top of the cartoon. One
    // monochrome accent colour makes each ligand read as a single object
    // against the rainbow backbone. Metal centres belong to _buildMetalEnv.
    _buildLigands(atoms, style, atomColor) {
        const lig = atoms.filter(a => a.het && a.resName !== 'HOH' && !METALS.has(a.element));
        if (!lig.length) return;
        // Bonds within the ligand subset only — a small set, so the neighbour
        // search is cheap even on a large protein.
        const sub = lig.length > 1
            ? BondDetector.detect(
                lig.map(a => ({
                    element: a.element, x: a.cart[0], y: a.cart[1], z: a.cart[2],
                })),
                {
                    crystal: null, periodic: false, mode: 'covalent',
                    metalThreshold: style.metalThreshold,
                    nonMetalThreshold: style.nonMetalThreshold,
                })
            : [];
        const solid = sub.map(b => ({ A: lig[b.a], B: lig[b.b] }));
        // Stick-like balls (a fraction of the full atom scale) so the ligand
        // reads as fine detail next to the cartoon, like the metal shell.
        const as = style.atomScale ?? 0.3;
        const ligStyle = {
            ...style,
            representation: 'ballstick',
            atomScale: as * 1.1,
            bondWidth: (style.bondWidth ?? 0.1) * 1.2,
            overlay: true,
        };
        const ligColor = style.ligandColor || '#e67e22';
        this._buildAtoms(lig, () => ligColor, ligStyle, false, null);
        this._buildBonds(solid, () => ligColor, ligStyle, false);
    }

    _buildMetalEnv(atoms, style, atomColor) {
        const metals = atoms.filter(a => METALS.has(a.element));
        if (!metals.length) return;
        const rKey = (a) => residueKey(a.chain, a.resSeq, a.symTag);
        const envRes = new Set();
        const coord = [];
        for (const m of metals) {
            envRes.add(rKey(m));
            for (const a of atoms) {
                if (a === m || !DONORS.has(a.element)) continue;
                // Donors inside the metal's own residue (a chelating ligand)
                // count too — the metal must stay connected to its ligand.
                if (a.resName === 'HOH') continue;
                const d = Math.hypot(a.cart[0] - m.cart[0],
                                     a.cart[1] - m.cart[1],
                                     a.cart[2] - m.cart[2]);
                if (d <= COORD_CUT) {
                    envRes.add(rKey(a));
                    coord.push({ A: m, B: a });
                }
            }
        }
        const envAtoms = atoms.filter(a => envRes.has(rKey(a)));
        if (!envAtoms.length) return;

        // Bonds within the shell only — a small subset, so the neighbour
        // search is cheap even on a large protein.
        const sub = BondDetector.detect(
            envAtoms.map(a => ({
                element: a.element, x: a.cart[0], y: a.cart[1], z: a.cart[2],
            })),
            {
                crystal: null, periodic: false, mode: 'covalent',
                metalThreshold: style.metalThreshold,
                nonMetalThreshold: style.nonMetalThreshold,
            });
        const metalSet = new Set(metals);
        const solid = sub
            .filter(b => !metalSet.has(envAtoms[b.a]) && !metalSet.has(envAtoms[b.b]))
            .map(b => ({ A: envAtoms[b.a], B: envAtoms[b.b] }));

        // Small balls on the regular atoms (stick-like, so the shell reads as
        // a fine detail next to the ribbon) with the metal as one prominent
        // larger ball. The style is posed as ballstick because sphereRadius()
        // keys off the representation (the ribbon branch returns a label
        // keep-out dot); the metal override goes through radiusOf().
        const as = style.atomScale ?? 0.3;
        const envStyle = {
            ...style,
            representation: 'ballstick',
            atomScale: as * 0.6,
            bondWidth: (style.bondWidth ?? 0.1) * 1.2,
        };
        this._buildAtoms(envAtoms, atomColor, envStyle, false,
            (a) => (METALS.has(a.element) ? as * 2.2 : null));
        this._buildBonds(solid, atomColor, envStyle, style.bondStyle === 'uniform');
        this._buildCoordDashes(coord);
    }

    // Coordination bonds as dashed cylinders: the 1 px dashed lines used for
    // symmetry contacts are too faint to read at whole-protein zooms, so the
    // metal's coordination sphere gets bold red dashes instead.
    _buildCoordDashes(contacts) {
        if (!contacts.length) return;
        const radius = 0.06;
        const dash = 0.22, gap = 0.14;
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        const dir = new THREE.Vector3();
        const up = new THREE.Vector3(0, 1, 0);
        const dummy = new THREE.Object3D();
        const segs = [];
        for (const { A, B } of contacts) {
            a.set(A.cart[0], A.cart[1], A.cart[2]);
            b.set(B.cart[0], B.cart[1], B.cart[2]);
            dir.subVectors(b, a);
            const len = dir.length();
            if (len < 1e-6) continue;
            dir.normalize();
            for (let t = 0; t + dash <= len; t += dash + gap) {
                segs.push([a.clone().addScaledVector(dir, t),
                           a.clone().addScaledVector(dir, t + dash)]);
            }
        }
        if (!segs.length) return;
        const geo = new THREE.CylinderGeometry(radius, radius, 1, 8, 1, true);
        const mat = new THREE.MeshBasicMaterial({ color: '#c62828' });
        const mesh = new THREE.InstancedMesh(geo, mat, segs.length);
        const d = new THREE.Vector3();
        segs.forEach(([p1, p2], i) => {
            d.subVectors(p2, p1);
            const len = d.length();
            dummy.position.addVectors(p1, p2).multiplyScalar(0.5);
            dummy.quaternion.setFromUnitVectors(up, d.normalize());
            dummy.scale.set(1, len, 1);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
        this.group.add(mesh);
    }

    _buildDashedContacts(contacts, style) {
        const positions = [];
        for (const { A, B } of contacts) positions.push(...A.cart, ...B.cart);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const mat = new THREE.LineDashedMaterial({
            color: style.bondColor, dashSize: 0.2, gapSize: 0.1,
            transparent: true, opacity: 0.7,
        });
        const lines = new THREE.LineSegments(geo, mat);
        lines.computeLineDistances();
        this.group.add(lines);
    }

    // Classical ORTEP shell material: pale element-coloured fill with
    // screen-space diagonal hatching and a strong black silhouette outline —
    // the hatched-ellipsoid look of classic ORTEP-III figures, modernised
    // (anti-aliased lines, colour fills, live rotation). The hatch spacing
    // tracks the drawing-buffer height so the pattern keeps its physical
    // size on screen and in high-DPI print exports alike.
    _ortepShellMaterial(opacity) {
        return new THREE.ShaderMaterial({
            uniforms: {
                uSpacing: { value: 8.0 },
                uWidth:   { value: 1.2 },
                uInk:     { value: new THREE.Color('#111111') },
                uOpacity: { value: opacity },
            },
            vertexShader: /* glsl */`
                varying vec3 vN;
                varying vec3 vV;
                #ifdef USE_INSTANCING_COLOR
                    varying vec3 vIC;
                #endif
                void main() {
                    #ifdef USE_INSTANCING
                        mat4 im = instanceMatrix;
                    #else
                        mat4 im = mat4(1.0);
                    #endif
                    vec4 mv = modelViewMatrix * im * vec4(position, 1.0);
                    vN = normalize(normalMatrix * (mat3(im) * normal));
                    vV = normalize(-mv.xyz);
                    #ifdef USE_INSTANCING_COLOR
                        vIC = instanceColor;
                    #endif
                    gl_Position = projectionMatrix * mv;
                }
            `,
            fragmentShader: /* glsl */`
                uniform float uSpacing;
                uniform float uWidth;
                uniform vec3 uInk;
                uniform float uOpacity;
                varying vec3 vN;
                varying vec3 vV;
                #ifdef USE_INSTANCING_COLOR
                    varying vec3 vIC;
                #endif
                void main() {
                    vec3 base = vec3(1.0);
                    #ifdef USE_INSTANCING_COLOR
                        base = vIC;
                    #endif
                    // Line art lives on white: keep the fill pale so the
                    // hatching and outline carry the form.
                    base = mix(base, vec3(1.0), 0.55);
                    float ndv = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
                    // 45° screen-space hatching, fixed to the page like a
                    // printed ORTEP figure; fades on the near-facing cap so
                    // the ellipsoid still reads as a volume.
                    float d = mod(gl_FragCoord.x + gl_FragCoord.y, uSpacing);
                    float hatch = 1.0 - smoothstep(uWidth - 0.75, uWidth + 0.75, d);
                    float shade = 1.0 - ndv;
                    float hatchAmt = hatch * smoothstep(0.06, 0.45, shade);
                    // Strong black outline at the silhouette.
                    float rim = smoothstep(0.28, 0.10, ndv);
                    vec3 col = mix(base, uInk, clamp(hatchAmt * 0.85 + rim, 0.0, 1.0));
                    gl_FragColor = vec4(col, uOpacity);
                }
            `,
            transparent: opacity < 1,
        });
    }

    // Thermal ellipsoids via eigen-decomposition of the Cartesian U tensor,
    // WebXTL style: coloured shell + three ribbon rings (uniform grey so the
    // rings read on both dark and white shells). In classical ORTEP style the
    // rings give way to hatched, outlined shells.
    _buildEllipsoids(atoms, crystal, atomColor, style) {
        const ortep = !!style.ortepStyle;
        // Higher segment counts so ellipsoid shells and their ribbon rings stay
        // smooth in print-resolution exports (20×20 / 8×40 facetted badly).
        const shellGeo = new THREE.SphereGeometry(1, 40, 40);
        const ringGeo = new THREE.TorusGeometry(1.0, RING_TUBE, 16, 64);
        // Unlit (MeshBasicMaterial) so the ring colour renders exactly as set —
        // a lit MeshStandardMaterial multiplied a near-white ring colour down
        // to mid-grey, which is why the ribbons never read as white.
        const ringMat = new THREE.MeshBasicMaterial({ color: style.ringColor || '#cdcdcd' });

        const shells = [];   // { M, color, key, atom }
        const rings = [];    // { Mr }

        const probScale = style.ellipsoidScale * PROBABILITY_FACTOR;

        for (const atom of atoms) {
            const U = SceneBuilder._cartesianU(atom, crystal);
            if (!U) continue;
            const eig = eigenSymmetric3x3(U);
            if (!eig) continue;

            // Hydrogen ellipsoids follow the H size slider so they stay
            // clearly smaller than the heavy atoms.
            const hFac = atom.element === 'H' ? style.hScale : 1;
            const axes = eig.values.map(v => Math.sqrt(Math.max(v, 1e-10)) * probScale * hFac);
            const [v1, v2, v3] = eig.vectors; // column vectors

            const R = new THREE.Matrix4().makeBasis(
                new THREE.Vector3(...v1), new THREE.Vector3(...v2), new THREE.Vector3(...v3));
            const S = new THREE.Matrix4().makeScale(axes[0], axes[1], axes[2]);
            const M = new THREE.Matrix4().multiplyMatrices(R, S);
            M.setPosition(atom.cart[0], atom.cart[1], atom.cart[2]);
            shells.push({ M, color: atomColor(atom), key: this._atomKey(atom), atom });

            // Ribbon rings in the three principal planes (WebXTL ribbons).
            // Hydrogen gets no ribbons — its ellipsoid is small and pale,
            // the rings would only clutter it.
            if (atom.element !== 'H') {
                const basis = [v1, v2, v3];
                for (let i = 0; i < 3; i++) {
                    const j = (i + 1) % 3, k = (i + 2) % 3;
                    const Rr = new THREE.Matrix4().makeBasis(
                        new THREE.Vector3(...basis[j]), new THREE.Vector3(...basis[k]), new THREE.Vector3(...basis[i]));
                    const Sr = new THREE.Matrix4().makeScale(axes[j], axes[k], 1);
                    const Mr = new THREE.Matrix4().multiplyMatrices(Rr, Sr);
                    Mr.setPosition(atom.cart[0], atom.cart[1], atom.cart[2]);
                    rings.push({ Mr });
                }
            }
        }
        if (!shells.length) return;

        // Shells: single instanced mesh, white base material, per-instance
        // colour (element colour, or highlight when selected). In classical
        // ORTEP style the shell uses the hatched line-art shader instead.
        const op = style.ellipsoidOpacity !== undefined ? style.ellipsoidOpacity : 1;
        const dummy = new THREE.Object3D();
        const color = new THREE.Color();
        const shellMat = ortep ? this._ortepShellMaterial(op) : new THREE.MeshStandardMaterial({
            color: 0xffffff, roughness: 0.3, metalness: 0.1,
            transparent: op < 1, opacity: op, depthWrite: op >= 0.95,
        });
        const shellMesh = new THREE.InstancedMesh(shellGeo, shellMat, shells.length);
        if (ortep) {
            // Keep the hatch at a constant physical size regardless of canvas
            // size (screen buffer or 600-DPI export buffer).
            shellMesh.onBeforeRender = (renderer) => {
                const spacing = Math.max(3, renderer.domElement.height / 130);
                shellMat.uniforms.uSpacing.value = spacing;
                shellMat.uniforms.uWidth.value = spacing * 0.15;
            };
        }
        const picks = [];
        shells.forEach((s, i) => {
            dummy.matrix.copy(s.M);
            shellMesh.setMatrixAt(i, dummy.matrix);
            picks.push({ key: s.key, atom: s.atom, element: s.atom.element });
            shellMesh.setColorAt(i, color.set(this._selected.has(s.key) ? HIGHLIGHT : s.color));
        });
        shellMesh.instanceMatrix.needsUpdate = true;
        if (shellMesh.instanceColor) shellMesh.instanceColor.needsUpdate = true;
        shellMesh.userData.picks = picks;
        this._pickables.push(shellMesh);
        this.group.add(shellMesh);

        if (rings.length && !ortep && style.showRings !== false) {
            const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, rings.length);
            rings.forEach((r, i) => { dummy.matrix.copy(r.Mr); ringMesh.setMatrixAt(i, dummy.matrix); });
            ringMesh.instanceMatrix.needsUpdate = true;
            this.group.add(ringMesh);
        }
    }

    _buildCell(crystal, style) {
        const pts = [];
        for (const [[f1, f2, f3], [g1, g2, g3]] of crystal.cellEdges()) {
            pts.push(...crystal.fracToCart(f1, f2, f3), ...crystal.fracToCart(g1, g2, g3));
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        const mat = new THREE.LineBasicMaterial({ color: style.cellColor });
        this.group.add(new THREE.LineSegments(geo, mat));
    }

    // Symmetry elements, WebXTL style:
    //   rotation / screw axes  → coloured cylinders + order labels
    //   inversion centres      → yellow spheres + "i"
    //   mirror / glide planes  → translucent cyan polygons + plane labels
    _buildSymmetry(crystal, ops, style) {
        const elements = SymmetryAnalyzer.analyze(ops);
        if (!elements.length) return;

        const axisColor = (order) =>
            order === 2 ? 0xff0000 : order === 3 ? 0x00ff00 :
            order === 4 ? 0x0000ff : order === 6 ? 0xff00ff : 0xffffff;

        for (const el of elements) {
            if (el.type === 'inversion') {
                const p = crystal.fracToCart(el.pos[0], el.pos[1], el.pos[2]);
                const mesh = new THREE.Mesh(
                    new THREE.SphereGeometry(0.5, 16, 16),
                    new THREE.MeshBasicMaterial({
                        color: 0xffff00, depthTest: false, depthWrite: false,
                    }));
                mesh.position.set(p[0], p[1], p[2]);
                mesh.renderOrder = 900;
                this.group.add(mesh);
                this._addSymLabel('i', p, 0.6);
            } else if (el.type === 'rotation') {
                const o = crystal.fracToCart(0, 0, 0);
                const d = crystal.fracToCart(el.axis[0], el.axis[1], el.axis[2]);
                const dir = new THREE.Vector3(d[0] - o[0], d[1] - o[1], d[2] - o[2]).normalize();
                const p = crystal.fracToCart(el.pos[0], el.pos[1], el.pos[2]);
                // Span exactly the cell's extent along the axis: project the 8
                // cell corners onto dir for the [m0,m1] span, then centre the
                // cylinder on the axis line at that span's midpoint. (Centring
                // it at p — whose along-axis parameter is 0 — shifted every axis
                // by half its length out of the cell.)
                let m0 = Infinity, m1 = -Infinity;
                for (const c of crystal.corners()) {
                    const q = crystal.fracToCart(c[0], c[1], c[2]);
                    const t = q[0] * dir.x + q[1] * dir.y + q[2] * dir.z;
                    if (t < m0) m0 = t;
                    if (t > m1) m1 = t;
                }
                const tP = p[0] * dir.x + p[1] * dir.y + p[2] * dir.z;
                const sC = (m0 + m1) / 2 - tP;
                const len = (m1 - m0) || 1;
                const centre = [
                    p[0] + dir.x * sC, p[1] + dir.y * sC, p[2] + dir.z * sC,
                ];
                const mesh = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.05, 0.05, len, 8),
                    new THREE.MeshBasicMaterial({ color: axisColor(el.order) }));
                mesh.position.set(centre[0], centre[1], centre[2]);
                mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
                this.group.add(mesh);
                this._addSymLabel(axisLabel(el.order, el.screw), centre, 0.3);
            } else if (el.type === 'plane') {
                const pts = SymmetryAnalyzer.planeCubeIntersection(el.normal, el.constant);
                if (pts.length < 3) continue;
                const cart = pts.map(p => crystal.fracToCart(p[0], p[1], p[2]));
                const verts = [];
                for (let i = 1; i < cart.length - 1; i++) {
                    // Single winding; the material is DoubleSide, so emitting
                    // the reverse winding too would double-blend the
                    // transparent plane (twice the intended opacity).
                    verts.push(...cart[0], ...cart[i], ...cart[i + 1]);
                }
                const geo = new THREE.BufferGeometry();
                geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
                const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
                    color: 0x00ffff, opacity: 0.2, transparent: true,
                    side: THREE.DoubleSide, depthWrite: false,
                }));
                mesh.renderOrder = 800;
                this.group.add(mesh);
                const cen = [0, 0, 0];
                cart.forEach(p => { cen[0] += p[0] / cart.length; cen[1] += p[1] / cart.length; cen[2] += p[2] / cart.length; });
                this._addSymLabel(el.label, cen, 0);
            }
        }
    }

    // Screen-constant sprite label for a symmetry element.
    _addSymLabel(text, p, offset) {
        const sprite = this._labelSprite(text, 14, '#000000', this.style.labelFont);
        sprite.position.set(p[0] + offset, p[1] + offset, p[2] + offset);
        this._labelSprites.push(sprite);
        this.group.add(sprite);
    }

    _buildLabels(atoms, style) {
        // NOTE: _labelSprites is reset by _clearGroup(); symmetry-element
        // labels added earlier in the rebuild must survive.
        //
        // Positions are assigned by _layoutLabels() (greedy screen-space
        // placement); here we only create the sprites and register items.
        this._labelItems = [];
        for (const atom of atoms) {
            // Optionally skip hydrogens (same element test as showHydrogens).
            if (style.hideHydrogenLabels && atom.element === 'H') continue;
            // Scope-based hiding: labels stay off for the selected atoms.
            // Selection changes rebuild the scene, so this updates live.
            if (style.hideLabelsOn === 'selected' &&
                this._selected.has(this._atomKey(atom))) continue;
            const text = style.showLabels === 'cif'
                ? (atom.label || atom.element || '')
                : atom.element;
            if (!text) continue;
            const sprite = this._labelSprite(text, style.labelSize,
                style.labelColor || '#000000', style.labelFont);
            sprite.position.set(atom.cart[0], atom.cart[1], atom.cart[2]);
            this._labelSprites.push(sprite);
            this._labelItems.push({ sprite, atom, text });
            this.group.add(sprite);
        }
        // Clear stale leader lines; the placement pass refills them.
        this._rebuildLeaders();
        this._layoutLabels();
    }

    // Cartoon (ribbon) representation: one merged mesh of the quads from the
    // shared ribbon builder (protein + nucleic acids) — a single draw call
    // for the whole structure, satin-shaded by face normal.
    _buildRibbon(atoms, style) {
        const quads = buildRibbon(atoms, style)
            .concat(buildNucleic(atoms, style));
        if (!quads.length) return;
        // Selection highlight and per-residue custom colours override the
        // scheme. Quads carry the residue they belong to (Ribbon.js tags
        // every push with chain + resSeq), so the mapping is exact.
        const selRes = new Set();
        const ovRes = new Map();
        for (const a of atoms) {
            if (a.resSeq === undefined || a.resSeq === null) continue;
            const key = residueKey(a.chain, a.resSeq, a.symTag);
            if (this._selected.has(this._atomKey(a))) selRes.add(key);
            const ov = this._colorOverrides.get(this._atomKey(a));
            if (ov) ovRes.set(key, ov);
        }
        for (const q of quads) {
            if (q.res === undefined) continue;
            const key = residueKey(q.chain, q.res, q.sym);
            if (selRes.has(key)) q.color = HIGHLIGHT;
            else if (ovRes.has(key)) q.color = ovRes.get(key);
        }
        // Weld coincident ring vertices so computeVertexNormals() averages
        // across facets — a smooth tube instead of a faceted prism.
        const pos = [], col = [], index = [];
        const seen = new Map();
        const c = new THREE.Color();
        const vid = (p) => {
            const key = Math.round(p[0] * 1e4) + ',' +
                Math.round(p[1] * 1e4) + ',' + Math.round(p[2] * 1e4);
            let id = seen.get(key);
            if (id === undefined) {
                id = pos.length / 3;
                seen.set(key, id);
                pos.push(p[0], p[1], p[2]);
                col.push(c.r, c.g, c.b);
            }
            return id;
        };
        for (const q of quads) {
            c.set(q.color);
            const id0 = vid(q.pts[0]), id1 = vid(q.pts[1]);
            const id2 = vid(q.pts[2]), id3 = vid(q.pts[3]);
            index.push(id0, id1, id2, id0, id2, id3);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setIndex(index);
        geo.computeVertexNormals();
        // Satin finish: low-ish roughness gives the soft specular sheen of
        // RCSB/mol* cartoons without washing the colour out.
        const mat = style.flatShading
            ? new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })
            : new THREE.MeshStandardMaterial({
                vertexColors: true,
                side: THREE.DoubleSide,
                roughness: 0.42,
                metalness: 0.05,
            });
        if (style.cartoonWire) mat.wireframe = true;
        const mesh = new THREE.Mesh(geo, mat);
        if (style.outline && !style.cartoonWire) {
            // Contour cartoon: crease + silhouette lines in the contrasting
            // ink (dark on light backgrounds, light on dark ones).
            const dark = luminance(style.background || '#ffffff') > 0.5;
            this.group.add(new THREE.LineSegments(
                new THREE.EdgesGeometry(geo, 28),
                new THREE.LineBasicMaterial({ color: dark ? '#111111' : '#f2f2f2' })));
        }
        // Cartoon picking: the merged geometry holds exactly two triangles per
        // quad, in push order, so faceIndex / 2 indexes the residue metadata.
        const meta = quads.map(q => (q.res === undefined ? null :
            { res: { chain: q.chain || '', resSeq: q.res, sym: q.sym || 0 } }));
        mesh.userData.pickFor = (hit) =>
            meta[Math.floor(hit.faceIndex / 2)] || null;
        this.group.add(mesh);
        this._pickables.push(mesh);
    }

    // Greedy screen-space label placement: for each atom try candidate
    // positions (radial outward first, then rotated around the atom) and
    // pick one that avoids atoms, bonds and already-placed labels. Re-run
    // whenever the camera moves so labels stay clear from any angle.
    //
    // Small structures place synchronously in a single pass; large ones are
    // time-sliced across animation frames (_layoutLabelsChunk) so rotation
    // never blocks on the placement loop.
    _layoutLabels() {
        this._beginLabelLayout();
        const st = this._layoutState;
        if (st && st.order.length <= LAYOUT_SYNC_LIMIT) this._layoutLabelsChunk(Infinity);
    }

    // Build the screen-space projection and collision grids for one placement
    // pass; the pass itself runs incrementally in _layoutLabelsChunk().
    _beginLabelLayout() {
        this._layoutState = null;
        const items = this._labelItems;
        if (!items || !items.length || !this._labelAtoms) return;
        const cam = this.camera;
        const dom = this.renderer.domElement;
        const W = dom.clientWidth || 1;
        const H = dom.clientHeight || 1;
        const style = this.style;
        // Greedy collision-avoiding placement can be switched off
        // (style.labelOptimize); labels then sit at a fixed radial offset, which
        // is far cheaper to re-run while the camera moves.
        const optimize = style.labelOptimize !== false;
        const v = new THREE.Vector3();
        const tmp = new THREE.Vector3();

        // 1. project atoms → screen pixels, screen radius, NDC depth
        const byAtom = new Map();
        let cx = 0, cy = 0;
        for (const a of this._labelAtoms) {
            let pps;
            if (cam.isOrthographicCamera) {
                pps = H / ((cam.top - cam.bottom) / cam.zoom);
            } else {
                const d = cam.position.distanceTo(tmp.set(a.cart[0], a.cart[1], a.cart[2]));
                pps = H / (2 * Math.tan(((cam.fov || 50) * Math.PI / 180) / 2) * Math.max(d, 1e-6));
            }
            v.set(a.cart[0], a.cart[1], a.cart[2]).project(cam);
            const rW = sphereRadius(a, style);
            const hasADP = a.aniso || a.anisoOrth || a.uiso > 0;
            const pt = {
                a, pps, z: v.z,
                // On-screen magnification of world-constant labels relative to
                // the fitted view (1 at fit, = zoom when magnified). Collision
                // extents must scale with it or placements computed at fit
                // size overlap once zoomed in.
                mag: this._labelWorldPerPx ? this._labelWorldPerPx * pps : 1,
                x: (v.x * 0.5 + 0.5) * W,
                y: (0.5 - v.y * 0.5) * H,
                r: Math.max(rW > 0 ? rW : (hasADP ? 0.3 : 0.15), 0.08) * pps,
            };
            byAtom.set(a, pt);
            cx += pt.x; cy += pt.y;
        }
        const n = this._labelAtoms.length || 1;
        cx /= n; cy /= n;

        // 2–3. collision inputs. The bond-segment list and the hash grids are
        //    only consumed by the greedy pass, so when placement is not
        //    optimised we skip building them — that is the expensive part on
        //    bond-heavy structures (thousands of bonds × candidate cells).
        //    Atoms and placed labels go into hash grids (items are inserted
        //    into every cell their collision reach covers, so a single-cell
        //    lookup at a candidate is exact); bonds go into a coarse
        //    occupancy mask — an O(1) set lookup replaces the per-candidate
        //    segment-distance loop.
        const atomGrid = new Map();
        const bondMask = new Set();
        const placedGrid = new Map();
        if (optimize) {
            const segs = [];
            for (const { A, B } of this._labelBonds || []) {
                const pa = byAtom.get(A), pb = byAtom.get(B);
                if (!pa || !pb) continue;
                segs.push({ x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y,
                            w: style.bondWidth * pa.pps,
                            mag: Math.max(pa.mag, pb.mag) });
            }
            for (const pt of byAtom.values()) {
                const R = pt.r + 40 * pt.mag;   // screen radius + label reach
                gridInsert(atomGrid, pt, pt.x - R, pt.y - R, pt.x + R, pt.y + R);
            }
            for (const s of segs) {
                const R = 15 * s.mag + s.w / 2 + 10;   // label half-extents + pad
                for (let ix = Math.floor((Math.min(s.x1, s.x2) - R) / BOND_CELL);
                     ix <= Math.floor((Math.max(s.x1, s.x2) + R) / BOND_CELL); ix++)
                    for (let iy = Math.floor((Math.min(s.y1, s.y2) - R) / BOND_CELL);
                         iy <= Math.floor((Math.max(s.y1, s.y2) + R) / BOND_CELL); iy++) {
                        const mx = ix * BOND_CELL + BOND_CELL / 2;
                        const my = iy * BOND_CELL + BOND_CELL / 2;
                        if (segPointDist(mx, my, s) <= R) bondMask.add(gridKey(ix, iy));
                    }
            }
        }

        // 4. greedy placement — outer atoms first (they have room outside)
        const order = items.slice().sort((p, q) => {
            const dp = byAtom.get(p.atom), dq = byAtom.get(q.atom);
            return (dq ? Math.hypot(dq.x - cx, dq.y - cy) : 0) -
                   (dp ? Math.hypot(dp.x - cx, dp.y - cy) : 0);
        });
        this._layoutState = {
            order, idx: 0, byAtom, atomGrid, bondMask, placedGrid,
            cam, W, H, cx, cy, v,
            optimize,
            phase: 1,          // 1 = first pass, 2 = refinement of overlaps
            retry: null,
            labelDistance: style.labelDistance ?? 4,
            // Fewer candidate directions once the label count explodes:
            // placement quality saturates long before 12 on dense atoms.
            nCand: items.length > 1200 ? 6 : 12,
        };
        this._lastLabelLayout = performance.now();
    }

    // Place labels until the time budget runs out (or the pass finishes).
    // Driven by the animation loop while a pass is in flight.
    _layoutLabelsChunk(budgetMs) {
        const st = this._layoutState;
        if (!st) return;
        const t0 = performance.now();
        const list = st.phase === 1 ? st.order : st.retry;
        while (st.idx < list.length) {
            this._placeLabel(st, list[st.idx++]);
            if (performance.now() - t0 > budgetMs) return;   // resume next frame
        }
        if (st.phase === 1) {
            // Refinement: re-place the labels that still overlap something,
            // worst first, now that every other label has its final spot.
            st.phase = 2;
            st.retry = st.order.filter(it => it._score > 0)
                .sort((a, b) => b._score - a._score);
            st.idx = 0;
            if (st.retry.length) return;
        }
        this._layoutState = null;
        this._lastLabelLayout = performance.now();
        this._rebuildLeaders();
    }

    // Push the leader segments of the finished placement pass into the
    // fat-line buffer (world space, at the atoms' depth). LineMaterial
    // linewidth is in pixels, so the style's leaderWidth applies directly.
    _rebuildLeaders() {
        const pos = [];
        for (const it of this._labelItems) if (it._leader) pos.push(...it._leader);
        this._leaderMat.color.set(this.style.labelColor || '#000000');
        this._leaderMat.linewidth = Math.max(0.25, this.style.leaderWidth ?? 0.7);
        this._leaderLines.geometry.setPositions(pos);
    }

    // LineMaterial converts its pixel linewidth through `resolution`, which
    // must equal the current drawing-buffer size. The buffer is temporarily
    // enlarged for print-resolution captures, so re-sync it per frame too.
    _syncLeaderResolution() {
        if (!this._leaderMat) return;
        const dom = this.renderer.domElement;
        this._leaderMat.resolution.set(dom.width || 1, dom.height || 1);
    }

    // One label: search candidate directions × escape distances, score
    // against the collision grids, unproject the winner back to world space.
    _placeLabel(st, item) {
        const pt = st.byAtom.get(item.atom);
        if (!pt) return;
        const size = item.sprite.userData.size;
        // World-constant labels read size×mag on screen (mag=1 at the fitted
        // view, = zoom when magnified), so collision extents and the atom→label
        // gap scale with mag to stay truthful at any zoom.
        const mag = pt.mag || 1;
        const es = size * mag;
        const hw = es * (0.3 + 0.16 * item.text.length);
        const hh = es * 0.55 + 1;
        const base = Math.atan2(pt.y - st.cy, pt.x - st.cx);
        // 0 → label on the atom; ≥4 → gap between atom edge and label edge
        // (see labelOffset in SceneBuilder). Direction-aware half-extent: the
        // label is a rectangle, so clear the box along `base` (max(hw,hh)
        // under-estimates diagonals and lets a corner clip the atom).
        const support = hw * Math.abs(Math.cos(base)) +
            hh * Math.abs(Math.sin(base));
        const off = labelOffset(pt.r, support, (st.labelDistance ?? 4) * mag);
        // Escape distances: a crowded first ring is not a dead end — the
        // label may step one half-label further out, paying a small penalty
        // so it stays as close as a free spot allows. The cap (~one label
        // width beyond the preferred distance) keeps every label beside its
        // atom; a leader line bridges any remaining gap.
        const step = Math.max(hw, hh) + 2;
        const rings = st.optimize ? 2 : 1;

        // Drop this item's previous placement before rescoring: a retry must
        // not be blocked by its own old rectangle.
        if (item._entry) {
            gridRemove(st.placedGrid, item._keys, item._entry);
            item._entry = null;
        }

        let best = null;
        let bestScore = 0;
        if (!st.optimize) {
            // Fixed radial placement (no collision search): the label sits
            // directly outward from the view centre at the user-set distance.
            best = { x: pt.x + Math.cos(base) * off, y: pt.y + Math.sin(base) * off };
        } else {
            bestScore = Infinity;
            for (let ring = 0; ring < rings; ring++) {
                const rad = off + ring * step;
                for (let k = 0; k < st.nCand; k++) {
                    const ang = base + (k * 2 * Math.PI) / st.nCand;
                    const lx = pt.x + Math.cos(ang) * rad;
                    const ly = pt.y + Math.sin(ang) * rad;
                    const score = this._labelScore(st, item, pt, lx, ly, hw, hh, ring);
                    if (score < bestScore) {
                        bestScore = score;
                        best = { x: lx, y: ly };
                    }
                }
            }
            // Reach covers the largest future label half-extents (scaled by mag).
            item._entry = { x: best.x, y: best.y, hw, hh, item };
            item._keys = gridInsert(st.placedGrid, item._entry,
                best.x - hw - 30 * mag, best.y - hh - 16 * mag,
                best.x + hw + 30 * mag, best.y + hh + 16 * mag);
        }
        item._score = bestScore;
        // unproject the chosen screen position back to world space
        const un = (x, y) => {
            st.v.set((x / st.W) * 2 - 1, -((y / st.H) * 2 - 1), pt.z)
                .unproject(st.cam);
            return [st.v.x, st.v.y, st.v.z];
        };
        item.sprite.position.set(...un(best.x, best.y));
        // Leader line: tie the label back to its atom (toggle: labelLeaders);
        // null only when the label touches the atom.
        const seg = this.style.labelLeaders !== false
            ? leaderSegment(pt.x, pt.y, pt.r, best.x, best.y, hw, hh)
            : null;
        item._leader = seg ? [...un(seg.x1, seg.y1), ...un(seg.x2, seg.y2)] : null;
    }

    // Overlap mass of a candidate label rectangle: the fraction of the
    // label's area covered by atoms, bonds and already-placed labels, plus
    // a small penalty per escape ring. Continuous — unlike the old binary
    // hit counts, near-misses and ties resolve sensibly instead of all
    // candidates at the preferred distance tying at the same score.
    _labelScore(st, item, pt, lx, ly, hw, hh, ring) {
        let score = ring * 0.6;
        const area = hw * hh;
        for (const o of gridLookup(st.atomGrid, lx, ly)) {
            if (o === pt) continue;
            const ox = hw + o.r - Math.abs(lx - o.x);
            const oy = hh + o.r - Math.abs(ly - o.y);
            if (ox > 0 && oy > 0) score += (ox * oy) / area;
        }
        if (st.bondMask.has(gridKey(Math.floor(lx / BOND_CELL),
                                    Math.floor(ly / BOND_CELL)))) score += 0.75;
        for (const p of gridLookup(st.placedGrid, lx, ly)) {
            if (p.item === item) continue;
            const ox = hw + p.hw - Math.abs(lx - p.x);
            const oy = hh + p.hh - Math.abs(ly - p.y);
            if (ox > 0 && oy > 0) score += 1.5 * (ox * oy) / area;
        }
        return score;
    }

    // Labels are world-constant: their world height is size × _labelWorldPerPx
    // (reference captured at the fitted view), so they scale WITH the structure
    // on zoom instead of staying screen-constant — they never read "smaller"
    // than the molecule. To stay crisp while magnified, each on-screen sprite's
    // baked texture is upgraded to a higher-resolution cached material once the
    // current on-screen size outgrows it (off-screen labels keep the cheap one,
    // bounding texture memory).
    _updateLabelScales() {
        if (!this._labelSprites || !this._labelSprites.length) return;
        const cam = this.camera;
        const px = this.renderer.domElement.clientHeight || 1;
        const ratio = this.renderer.getPixelRatio();
        const tanHalf = Math.tan(((cam.fov || 50) * Math.PI / 180) / 2);
        const zoom = cam.zoom || 1;
        const ref = this._labelWorldPerPx || 0.045;
        const tmp = new THREE.Vector3();
        for (const sprite of this._labelSprites) {
            const size = sprite.userData.size;
            const h = size * ref;                      // world-constant height
            sprite.scale.set(h * (sprite.userData.aspect || 2), h, 1);
            // Current on-screen device-pixel height of this label.
            const wpp = cam.isOrthographicCamera
                ? (cam.top - cam.bottom) / zoom / px
                : 2 * cam.position.distanceTo(sprite.getWorldPosition(tmp)) *
                  tanHalf / px / zoom;
            const want = this._labelTexBucket(h / wpp * ratio);
            if (want > (sprite.userData.texH || 0)) {
                sprite.getWorldPosition(tmp).project(cam);
                const onScreen = tmp.z < 1 &&
                    Math.abs(tmp.x) < 1.2 && Math.abs(tmp.y) < 1.2;
                if (onScreen) {
                    const mat = this._labelMaterial(
                        sprite.userData.text, size, sprite.userData.color, want,
                        sprite.userData.font);
                    sprite.material = mat;
                    sprite.userData.texH = want;
                    sprite.userData.aspect = mat.userData.aspect;
                    sprite.scale.set(h * sprite.userData.aspect, h, 1);
                }
            }
        }
    }

    // Smallest power-of-two texture height covering the on-screen device-pixel
    // size with a little supersample; capped so a deep zoom can't blow up
    // texture memory (beyond the cap glyphs soften slightly).
    _labelTexBucket(devicePx) {
        let b = 32;
        const need = devicePx * 1.33;
        while (b < need && b < 256) b *= 2;
        return b;
    }

    // Cached label material at an explicit texture height; aspect (canvas
    // width / height) is stored on the material so sprites keep proportions
    // when swapped between resolution buckets.
    _labelMaterial(text, size, color, texH, font = 'Helvetica, Arial, sans-serif') {
        const key = `${text}|${size}|${color}|${texH}|${font}`;
        let material = this._labelCache.get(key);
        if (material) return material;
        // Glyph height is fixed by texH; the width grows with the text so
        // long labels ("C18A", "H14B") never clip.
        const probe = document.createElement('canvas').getContext('2d');
        probe.font = `900 ${Math.round(texH * 0.68)}px ${font}`;
        const canvasW = Math.ceil(Math.max(texH * 2,
            probe.measureText(text).width * 1.12 + texH * 0.4));
        const canvas = document.createElement('canvas');
        canvas.width = canvasW;
        canvas.height = texH;
        const ctx = canvas.getContext('2d');
        // Heavy weight + a stroke pass in the label ink thickens the glyph
        // core so the text stays solid when the sprite is minified.
        ctx.font = `900 ${Math.round(texH * 0.68)}px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        // White halo: lifts the label off dark atoms and backgrounds.
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(2, texH * 0.07);
        ctx.strokeText(text, canvas.width / 2, texH / 2);
        // Ink pass in the label colour thickens the glyph core.
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, texH * 0.05);
        ctx.strokeText(text, canvas.width / 2, texH / 2);
        ctx.fillStyle = color;
        ctx.fillText(text, canvas.width / 2, texH / 2);
        const tex = new THREE.CanvasTexture(canvas);
        tex.anisotropy = 4;
        // Mipmaps + trilinear filtering: the sprite can still be minified
        // (print-resolution exports supersample the drawing buffer), and
        // without mips bilinear minification undersamples the high-contrast
        // glyph edges and leaves a grey fringe.
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        material = new THREE.SpriteMaterial({
            map: tex, depthTest: false, transparent: true,
        });
        material.renderOrder = 999;
        material._cached = true;   // reused across rebuilds — never dispose
        material.userData = { aspect: canvasW / texH };
        this._labelCache.set(key, material);
        return material;
    }

    _labelSprite(text, size, color = '#000000',
                 font = 'Helvetica, Arial, sans-serif') {
        // Bake at the resolution the label is drawn at in the fitted view;
        // _updateLabelScales upgrades it if zoom magnifies past this.
        const dom = this.renderer.domElement;
        const ratio = (dom.height || 1) / (dom.clientHeight || 1);
        const texH = this._labelTexBucket(size * ratio);
        const material = this._labelMaterial(text, size, color, texH, font);
        const sprite = new THREE.Sprite(material);
        sprite.userData.size = size;
        sprite.userData.text = text;
        sprite.userData.color = color;
        sprite.userData.font = font;
        sprite.userData.texH = texH;
        sprite.userData.aspect = material.userData.aspect;
        const h = size * (this._labelWorldPerPx || 0.045);
        sprite.scale.set(h * sprite.userData.aspect, h, 1);
        return sprite;
    }

    // --- camera framing ---------------------------------------------------------------

    _frameCamera(radius) {
        this._lastRadius = radius;
        // Keep the current viewing direction, set the distance to fit.
        const dir = this.camera.position.clone().sub(this.controls.target);
        if (dir.lengthSq() < 1e-9) dir.set(0, 0, 1);
        dir.normalize();

        // Fit the model's silhouette — the extent of all atoms projected onto
        // the camera's right/up axes — rather than its bounding sphere. The
        // sphere fit leaves elongated structures (or structures whose outer
        // atoms stretch along the view direction) tiny in the frame; the
        // silhouette fills the viewport for any shape. Falls back to the
        // sphere radius when there are no atoms yet.
        let halfW = 0, halfH = 0;
        const atoms = this._currentAtoms;
        if (atoms && atoms.length) {
            const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
            const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
            const q = this.group.quaternion;
            const p = new THREE.Vector3();
            for (const a of atoms) {
                p.set(a.cart[0], a.cart[1], a.cart[2])
                 .applyQuaternion(q).add(this.group.position);
                const u = Math.abs(p.dot(right));
                const v = Math.abs(p.dot(up));
                if (u > halfW) halfW = u;
                if (v > halfH) halfH = v;
            }
        }
        if (halfW <= 0 && halfH <= 0) halfW = halfH = radius;
        const PAD = 1.15;   // breathing room + visual radius of outer atoms
        const el = this.renderer.domElement;
        const aspect = (el.clientWidth || 1) / (el.clientHeight || 1);

        if (this.camera.isPerspectiveCamera) {
            const vFov = this.camera.fov * Math.PI / 180;
            const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
            const dist = Math.max(
                halfH * PAD / Math.tan(vFov / 2),
                halfW * PAD / Math.tan(hFov / 2));
            this.camera.position.copy(dir.multiplyScalar(dist));
            this._frustumSize = radius * 2.2;
        } else {
            this._frustumSize = Math.max(halfH, halfW / aspect) * 2 * PAD;
            this.camera.position.copy(dir.multiplyScalar(radius * 3));
        }
        this.controls.target.set(0, 0, 0);
        this.camera.near = 0.01;
        this.camera.far = Math.max(1000, radius * 20);
        this.camera.updateProjectionMatrix();
        this.resize();
    }

    // --- internals ---------------------------------------------------------------------

    // Click (not drag) on an atom selects it; shift/ctrl/meta-click adds or
    // removes it from the selection.
    _attachPicking() {
        const el = this.renderer.domElement;
        this._raycaster = new THREE.Raycaster();
        this._raycaster.params.Points.threshold = 0.15;
        this._mouse = new THREE.Vector2();
        let downX = 0, downY = 0;

        el.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; });
        el.addEventListener('pointerup', (e) => {
            if (e.button !== 0) return;
            if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return; // was a drag
            this._pickSelect(e.clientX, e.clientY, e.shiftKey || e.ctrlKey || e.metaKey);
        });
    }

    // Raycast at (clientX, clientY) and update the selection. additive=true
    // toggles the hit atom in/out of the current selection; additive=false
    // replaces the selection with the hit atom (empty space clears it).
    _pickSelect(clientX, clientY, additive) {
        const el = this.renderer.domElement;
        const rect = el.getBoundingClientRect();
        this._mouse.set(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1);
        // rebuild() may have created the pickable meshes within this same
        // frame — their world matrices are still the identity until the
        // next render. Refresh first so a click right after a rebuild
        // (e.g. fast consecutive clicks) still picks correctly.
        this.scene.updateMatrixWorld(true);
        this._raycaster.setFromCamera(this._mouse, this.camera);
        const hits = this._raycaster.intersectObjects(this._pickables, false);
        const hit = hits.find(h => h.object.userData.picks || h.object.userData.pickFor);
        if (!hit) { this.clearSelection(); return; }
        const ud = hit.object.userData;
        const pick = ud.pickFor ? ud.pickFor(hit)
            : ud.picks[hit.instanceId !== undefined ? hit.instanceId : hit.index];
        if (!pick) { this.clearSelection(); return; }
        // Cartoon hits carry a residue identity instead of an atom: the
        // selection becomes the whole secondary-structure fragment at that
        // point (or the single coil residue).
        const keys = pick.res
            ? this._fragmentAtomKeys(pick.res.chain, pick.res.resSeq, pick.res.sym)
            : [pick.key];
        if (!keys.length) { this.clearSelection(); return; }
        if (additive) {
            const all = keys.every(k => this._selected.has(k));
            for (const k of keys) {
                if (all) this._selected.delete(k);
                else this._selected.add(k);
            }
        } else {
            this._selected = new Set(keys);
        }
        this.rebuild();
        this._emitSelection();
    }

    // --- box selection (Shift+drag rubber band) --------------------------------
    //
    // Holding Shift and dragging draws a rectangle; on release every atom whose
    // projected screen position falls inside it becomes the selection (Ctrl/Meta
    // held as well adds to the existing selection instead of replacing it).
    //
    // The pointerdown listener sits on the container in the CAPTURE phase, so it
    // runs before TrackballControls' pointerdown on the canvas. stopPropagation()
    // keeps the drag from also rotating the camera — and because TrackballControls
    // only attaches its move/up listeners from inside its own (now-blocked)
    // pointerdown, nothing else reacts to this gesture. The move/up tracking runs
    // on window so the box keeps working while the pointer leaves the canvas.
    _attachBoxSelect() {
        const container = this.container;
        const canvas = this.renderer.domElement;

        container.addEventListener('pointerdown', (e) => {
            if (!this.structure) return;
            if (!e.shiftKey || e.button !== 0) return;
            if (e.target !== canvas) return;
            e.preventDefault();
            e.stopPropagation();

            const box = {
                id: e.pointerId,
                x0: e.clientX, y0: e.clientY,
                x1: e.clientX, y1: e.clientY,
                active: false,                    // becomes true past the drag threshold
                additive: e.ctrlKey || e.metaKey, // union with the current selection
            };
            this._boxSelect = box;

            const onMove = (ev) => {
                if (ev.pointerId !== box.id) return;
                box.x1 = ev.clientX;
                box.y1 = ev.clientY;
                if (!box.active && Math.hypot(box.x1 - box.x0, box.y1 - box.y0) > 4) {
                    box.active = true;
                    this._showMarquee();
                }
                if (box.active) this._updateMarquee(box);
            };
            const onUp = (ev) => {
                if (ev.pointerId !== box.id) return;
                window.removeEventListener('pointermove', onMove, true);
                window.removeEventListener('pointerup', onUp, true);
                window.removeEventListener('pointercancel', onUp, true);
                this._hideMarquee();
                this._boxSelect = null;
                if (ev.type === 'pointercancel') return;   // gesture aborted — no selection
                // Extend the box to the exact release point. A real drag's last
                // pointermove is already here; this also covers a pointerup that
                // arrives without a final move.
                box.x1 = ev.clientX;
                box.y1 = ev.clientY;
                ev.preventDefault();
                ev.stopPropagation();
                if (box.active) this._selectInBox(box);
                // Released without dragging: treat as a Shift+click so the old
                // toggle-the-atom-under-the-cursor behaviour still works.
                else this._pickSelect(ev.clientX, ev.clientY, true);
            };
            window.addEventListener('pointermove', onMove, true);
            window.addEventListener('pointerup', onUp, true);
            window.addEventListener('pointercancel', onUp, true);
        }, true);
    }

    // Select every atom whose projected screen position lies inside the box
    // (client coordinates). additive → union with the current selection.
    _selectInBox(box) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1);
        const y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
        const v = new THREE.Vector3();
        const gp = this.group.position;
        const keys = [];
        for (const a of this._currentAtoms) {
            v.set(a.cart[0] + gp.x, a.cart[1] + gp.y, a.cart[2] + gp.z).project(this.camera);
            const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left;
            const sy = (0.5 - v.y * 0.5) * rect.height + rect.top;
            if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) keys.push(this._atomKey(a));
        }
        if (box.additive) for (const k of keys) this._selected.add(k);
        else this._selected = new Set(keys);
        this.rebuild();
        this._emitSelection();
    }

    // --- rubber-band overlay for box selection --------------------------------

    _showMarquee() {
        if (!this._marquee) {
            const d = document.createElement('div');
            d.className = 'marquee';
            this.container.appendChild(d);
            this._marquee = d;
        }
        this._marquee.style.display = 'block';
    }

    _updateMarquee(box) {
        const m = this._marquee;
        if (!m) return;
        // Positioned against the canvas box (the marquee's containing block is
        // the viewer's padding box, which the canvas fills exactly).
        const rect = this.renderer.domElement.getBoundingClientRect();
        m.style.left = `${Math.min(box.x0, box.x1) - rect.left}px`;
        m.style.top = `${Math.min(box.y0, box.y1) - rect.top}px`;
        m.style.width = `${Math.abs(box.x1 - box.x0)}px`;
        m.style.height = `${Math.abs(box.y1 - box.y0)}px`;
    }

    _hideMarquee() {
        if (this._marquee) this._marquee.style.display = 'none';
    }

    _clearGroup() {
        const disposeMat = (m) => {
            if (!m || m._cached) return;
            if (m.map) m.map.dispose();
            m.dispose();
        };
        this.group.traverse((obj) => {
            // The leader-line buffer is persistent — never dispose it.
            if (obj === this._leaderLines) return;
            // Sprites share an internal geometry — never dispose it.
            if (obj.geometry && !obj.isSprite) obj.geometry.dispose();
            if (obj.material) {
                if (Array.isArray(obj.material)) obj.material.forEach(disposeMat);
                else disposeMat(obj.material);
            }
        });
        this.group.clear();
        this.group.add(this._leaderLines);
        this._labelSprites = [];
        this._labelItems = [];
        this._labelAtoms = [];
        this._labelBonds = [];
        this._layoutState = null;   // drop any in-flight placement pass
    }

    _startLoop() {
        this._animating = true;
        const tick = () => {
            if (!this._animating) return;
            this.controls.update();
            // Advance a live turntable spin. Wall-clock dt keeps the loop
            // duration exact even when the frame rate drops (or a background
            // tab throttles rAF — the dt is clamped so a throttled tab cannot
            // make the model jump a huge angle in one step).
            const s = this._spin;
            if (s.enabled) {
                const now = performance.now();
                const dt = Math.min((now - s.lastT) / 1000, 0.25);
                s.lastT = now;
                this.setSpinAngle(
                    s.angle + THREE.MathUtils.degToRad(s.speed * s.direction * dt));
            }
            // Keep a camera-following spotlight glued to the view, including
            // through the damping tail of a drag.
            if (this._lights.spot.visible) this._updateSpotPosition();
            this._updateLabelScales();
            if (this._cameraMoved()) {
                this._labelsDirty = true;
                // Throttle: damping keeps the camera "moving" for many frames
                // after a drag ends. A fresh pass starts at most every ~80 ms;
                // a pass in flight is never restarted — it finishes (slightly
                // stale) and the dirty flag triggers a follow-up pass.
                const now = performance.now();
                if (!this._layoutState &&
                    now - this._lastLabelLayout > LABEL_LAYOUT_INTERVAL) {
                    this._beginLabelLayout();
                    this._labelsDirty = false;
                }
            } else if (this._labelsDirty && !this._layoutState) {
                // Camera settled — one final, exact layout.
                this._beginLabelLayout();
                this._labelsDirty = false;
            }
            // Continue a time-sliced placement pass without blocking the frame.
            if (this._layoutState) this._layoutLabelsChunk(LAYOUT_CHUNK_MS);
            this.renderer.render(this.scene, this.camera);
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    // True (and caches the snapshot) when the camera moved since last call —
    // label layout only needs to re-run then.
    _cameraMoved() {
        const c = this.camera;
        const q = c.quaternion;
        const moved = !this._camPrevPos ||
            this._camPrevPos.distanceToSquared(c.position) > 1e-10 ||
            this._camPrevZoom !== c.zoom ||
            Math.abs(this._camPrevQ[0] - q.x) > 1e-6 ||
            Math.abs(this._camPrevQ[1] - q.y) > 1e-6 ||
            Math.abs(this._camPrevQ[2] - q.z) > 1e-6 ||
            Math.abs(this._camPrevQ[3] - q.w) > 1e-6;
        if (moved) {
            this._camPrevPos = c.position.clone();
            this._camPrevZoom = c.zoom;
            this._camPrevQ = [q.x, q.y, q.z, q.w];
        }
        return moved;
    }
}

// --- screen-space hash grid helpers for label placement ----------------------
//
// Items are inserted into every cell their collision reach covers, so a
// single-cell lookup at a candidate position is exact. Bonds instead use a
// coarse occupancy mask: an O(1) set lookup replaces the per-candidate
// segment-distance loop that dominated protein label placement.
const LAYOUT_SYNC_LIMIT = 600;   // labels ≤ this place in one synchronous pass
const LAYOUT_CHUNK_MS = 2.5;     // per-frame budget for time-sliced passes
const GRID_CELL = 128;           // px — atom / placed-label hash grid
const BOND_CELL = 16;            // px — bond occupancy mask
const LABEL_LAYOUT_INTERVAL = 80;   // ms between re-layout passes while moving

const gridKey = (ix, iy) => ix * 73856093 ^ iy * 19349663;
const GRID_EMPTY = [];

function gridInsert(grid, item, x0, y0, x1, y1) {
    const keys = [];
    for (let ix = Math.floor(x0 / GRID_CELL); ix <= Math.floor(x1 / GRID_CELL); ix++)
        for (let iy = Math.floor(y0 / GRID_CELL); iy <= Math.floor(y1 / GRID_CELL); iy++) {
            const k = gridKey(ix, iy);
            let arr = grid.get(k);
            if (!arr) grid.set(k, arr = []);
            arr.push(item);
            keys.push(k);
        }
    return keys;
}

// Remove a previously inserted item. Label retries need this: the label's
// own old rectangle must not block its new search.
function gridRemove(grid, keys, item) {
    for (const k of keys) {
        const arr = grid.get(k);
        if (!arr) continue;
        const i = arr.indexOf(item);
        if (i >= 0) arr.splice(i, 1);
        if (!arr.length) grid.delete(k);
    }
}

function gridLookup(grid, x, y) {
    return grid.get(gridKey(Math.floor(x / GRID_CELL),
                             Math.floor(y / GRID_CELL))) || GRID_EMPTY;
}

// Distance from point (px, py) to the segment (s.x1, s.y1)-(s.x2, s.y2).
function segPointDist(px, py, s) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - s.x1) * dx + (py - s.y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}