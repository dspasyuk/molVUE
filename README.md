# molVUE

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-blue.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/live_demo-GitHub_Pages-2ea44f)](https://dspasyuk.github.io/molVUE/)

**Live demo:** <https://dspasyuk.github.io/molVUE/> — the full viewer runs in
the browser (GitHub Pages); PDB fetch works there, COD goes through CORS
proxies with a manual-download fallback.

**Molecular viewer for SC-XRD and protein structures.**
Interactive WebGL viewing and publication-quality SVG/PNG figures, entirely
in the browser — a PyMOL/Mercury-style alternative with no install.

| Default molecule (ball & stick, CIF labels) | Protein cartoon (spectrum palette) |
| --- | --- |
| ![molVUE — default molecule](docs/molecule.png) | ![molVUE — protein cartoon](docs/protein.png) |

## Gallery

**Publication figure** — vector SVG export (rasterised preview below; the
crisp vector source is [`images/Spasyuk-20091.svg`](images/Spasyuk-20091.svg)):

![molVUE — publication figure (SVG export)](images/Spasyuk-20093.png)

**Protein cartoon** — 2GTL (Lumbricus erythrocruorin) rendered as a smooth
cartoon with the spectrum palette:

![molVUE — 2GTL protein cartoon](images/2GTL3.png)

**Loop animation** — one full 360° turntable spin of 2GTL, recorded in-app as
WebM (lossless APNG and animated GIF are also available from the Animation
card):

<video src="images/2GTL4.webm" controls loop muted playsinline width="640"></video>

**2GTL structure reference:** Royer Jr., W.E., Sharma, H., Strand, K.,
Knapp, J.E. & Bhyravbhatla, B. (2006). *Lumbricus erythrocruorin at 3.5 Å
resolution: architecture of a megadalton respiratory complex.* **Structure**
14, 1167–1177. DOI: [10.1016/j.str.2006.05.011](https://doi.org/10.1016/j.str.2006.05.011)
· PDB: [2GTL](https://www.rcsb.org/structure/2GTL).

Four output paths share one structure/style pipeline:

- **Interactive WebGL viewer** (`ThreeViewer`) — WebXTL's visual model: lit
  instanced spheres, cylinder bonds, free-trackball rotation, thermal
  ellipsoids from anisotropic displacement parameters, sprite labels,
  unit-cell wireframe, symmetry elements, perspective/orthographic cameras.
- **Publication SVG export** (`MolVue`) — clean, self-contained vector
  graphics (orthographic, painter's algorithm) that opens in browsers,
  Inkscape and Illustrator.
- **High-DPI PNG export** — 600/900 DPI rasters with embedded `pHYs`
  metadata, so a double-column figure prints at exactly 174 mm.
- **Loop-animation video export** — one full 360° turntable spin about the
  model's centre of mass, recorded as WebM or animated GIF.
- **Metalloprotein active sites** — in cartoon mode the metal centre and
  its coordination shell are drawn on top of the ribbon: metal ions, the
  residues they sit in (e.g. Cr chelates) and the residues of donor atoms
  (N/O/S within 2.8 Å) appear as small ball & stick with the metal as one
  larger ball, and the metal→donor coordination bonds (including those to
  the metal's own chelating ligand) as bold red dashes. Toggleable via
  *Metal environment* in the Atoms card.
- **Fetch by entry id** — the Structure card pulls CIF files straight from
  the RCSB PDB (`files.rcsb.org`, CORS-enabled) or the Crystallography Open
  Database (`crystallography.net`, which sends no CORS headers: routed through
  the dev-server proxy locally and public CORS proxies in production, with a
  one-click "CIF ↗" manual-download fallback), with id validation, retries and
  status feedback.
- **Looks presets** — the Presets card applies ready-made combinations
  (PyMOLish Studio presets): cartoon › pretty, publication, technical
  (cartoon + bond hairlines), b factor putty (tube radius follows the B
  factor), wire, spring (coiled helices), cylinders, contour cartoon
  (flat colours + outline); atoms and bonds › space filling, illustrated
  atoms (toon-outlined spheres).
- **Chain palettes** — the by-chain ribbon colour mode can draw chains from
  eleven ten-colour palettes (vivid, deep, pastel, soft, colorblind, nord,
  dracula, catppuccin, chimerax, halo, neon) or the classic RCSB-style
  protein/nucleic sets.
- **Fragment selection & sequence readout** — in cartoon mode a click selects
  the whole secondary-structure fragment under the cursor (helix / strand;
  coil clicks select one residue). A strip docked to the bottom of the view
  shows the fragment's one-letter sequence with a copy button, and the
  Selection card recolours the selected residues with a persistent custom
  colour (cartoon and ball & stick alike).

```js
import { MolVue } from 'molvue';
import { ThreeViewer } from 'molvue/viewer';

// interactive 3D view (WebXTL look)
const view = new ThreeViewer(document.getElementById('viewer'));
const mv = new MolVue({ width: 1600, height: 1200 });
mv.load(cifText);                       // CIF / mmCIF / PDB, auto-detected
view.setStructure(mv.structure);
view.setStyle(mv.style);

// publication export
mv.setStyle({ representation: 'ortep', supercell: [1, 1, 1] });
const svg = mv.render();                // SVG string
mv.downloadSVG('figure.svg');
```

## Features

- **WebGL viewer (WebXTL look)** — instanced lit spheres and cylinder bonds,
  uniform radii with H × 0.6, split- or uniform-colour bonds, dashed symmetry
  contacts, thermal ellipsoids with ribbon rings, screen-constant sprite
  labels, unit-cell wireframe, symmetry-element display
  (screw axes, inversion centres, mirror/glide planes).
- **Classical ORTEP style** — one checkbox turns the ellipsoids into the
  hatched, outlined line-art look of classic ORTEP-III figures (screen-space
  diagonal hatching + black silhouette outline + black stick bonds),
  modernised with anti-aliased lines and print-scaled hatch spacing.
- **Protein cartoons** — mmCIF ribbon/cartoon representation (helices,
  strands, loops, nucleic-acid backbones) with chain / spectrum /
  secondary-structure / monochrome palettes.
- **Representations** — ball & stick, sticks, wireframe, space fill, thermal
  ellipsoids (ORTEP, from ADPs), points, ribbon (cartoon).
- **Colour schemes** — Classic CPK (black C), Classic Vivid, CPK/Jmol, Vivid,
  Pastel, Rainbow (spectrum along deposition order), Monochrome; plus
  per-element overrides (`colorMap`) and dedicated bond / ring / cell / label
  colour pickers.
- **Atom picking & selection** — click to select, Shift/Ctrl-click to toggle,
  **Shift+drag box-select** of atom groups; hide, hide element, isolate or
  show everything again. Selection and hidden state survive every style change.
- **Label placement** — automatic, publication-ready placement with
  adjustable distance and size; optionally hide hydrogen labels, or hide
  labels on the selected atoms / on all atoms (`hideLabelsOn`). The
  optimiser searches directions and escape distances (capped at ~one label
  width beyond the preferred spot, so every label stays beside its atom),
  scores candidates by the fraction of the label's area they would cover
  with atoms, bonds and other labels, and re-places whatever still
  overlaps. With leader lines on (default; toggle `labelLeaders`), every
  label is tied back to its atom by a thin line, so displaced labels stay
  unambiguous; only labels sitting on their atom (distance 0) need none.
- **Formats** — CIF1 (small-molecule / COD), CIF2 / PDBx-mmCIF (RCSB, incl.
  cryo-EM entries with dummy cells), PDB (with `ANISOU` thermal parameters).
- **Symmetry** — full symmetry expansion from `_symmetry_equiv_pos_as_xyz`
  loops or from the space-group name (230 groups bundled, H-M and short
  symbols); supercell replication for packing views; Mercury-style clipping
  at the cell boundary with bond continuity across the boundary.
- **Vector + print output** — standalone SVG (per-element radial gradients,
  no external assets) and 600/900-DPI PNG with correct physical print size.
- **Turntable animation & video export** — spin the model about X / Y / Z at a
  chosen speed and direction (live preview), then record one full 360° loop as
  **WebM** (real-time MediaRecorder capture) or **animated GIF** (offline
  frame-by-frame encode, seamless loop). Rotation is about the model's centre
  of mass, so it spins in place.
- **Packaged as a library** — `npm install molvue`; the SVG path is
  dependency-free, the WebGL viewer takes `three` as a peer dependency.

## Gallery

Ready-made looks and colour palettes, rendered with the WebGL viewer. The
cartoon presets and chain palettes use the 2Z68 metalloprotein dimer.

### Looks presets

**Cartoon styles**

<table>
  <tr>
    <td align="center"><img src="docs/presets/pretty.png" width="200"><br><b>pretty</b><br>angular, faceted cartoon</td>
    <td align="center"><img src="docs/presets/publication.png" width="200"><br><b>publication</b><br>smooth ribbon</td>
    <td align="center"><img src="docs/presets/technical.png" width="200"><br><b>technical</b><br>cartoon + bond hairlines</td>
    <td align="center"><img src="docs/presets/b_factor_putty.png" width="200"><br><b>b factor putty</b><br>radius follows the B factor</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/presets/wire.png" width="200"><br><b>wire</b><br>wireframe cartoon</td>
    <td align="center"><img src="docs/presets/spring.png" width="200"><br><b>spring</b><br>coiled helices</td>
    <td align="center"><img src="docs/presets/cylinders.png" width="200"><br><b>cylinders</b><br>cylinder cartoon</td>
    <td align="center"><img src="docs/presets/contour_cartoon.png" width="200"><br><b>contour cartoon</b><br>flat colours + outline</td>
  </tr>
</table>

### Chain palettes

By-chain colouring with the built-in palettes (plus the classic RCSB-style
set), on 2Z68.

<table>
  <tr>
    <td align="center"><img src="docs/palettes/classic.png" width="200"><br><b>classic</b><br>RCSB-style</td>
    <td align="center"><img src="docs/palettes/vivid.png" width="200"><br><b>vivid</b></td>
    <td align="center"><img src="docs/palettes/deep.png" width="200"><br><b>deep</b></td>
    <td align="center"><img src="docs/palettes/pastel.png" width="200"><br><b>pastel</b></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/palettes/soft.png" width="200"><br><b>soft</b></td>
    <td align="center"><img src="docs/palettes/colorblind.png" width="200"><br><b>colorblind</b><br>Okabe–Ito / Tol</td>
    <td align="center"><img src="docs/palettes/nord.png" width="200"><br><b>nord</b></td>
    <td align="center"><img src="docs/palettes/dracula.png" width="200"><br><b>dracula</b></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/palettes/catppuccin.png" width="200"><br><b>catppuccin</b></td>
    <td align="center"><img src="docs/palettes/chimerax.png" width="200"><br><b>chimerax</b><br>ChimeraX models 1–10</td>
    <td align="center"><img src="docs/palettes/halo.png" width="200"><br><b>halo</b></td>
    <td align="center"><img src="docs/palettes/neon.png" width="200"><br><b>neon</b></td>
  </tr>
</table>

## Demo app

```bash
npm install
npm run dev        # http://localhost:5175
npm run build      # production bundle in dist/
```

The demo loads a SHELXL example structure (Ni complex, *P n a 2₁*, with
anisotropic parameters) at boot; drop a CIF/PDB/mmCIF on the page or use
File → Open to swap it. The built `dist/` can be served as a standalone page
from any sub-path (the xrdspace portal mounts it at `/app/`).

## Embedding as a package

molVUE ships as a plain-ESM npm package (`files: ["src/js", "dist"]` — the
demo app's source and tests are not published). Three integration styles:

**1. Serve the built app as a standalone page** — serve the package's `dist/`
directory at any sub-path and link to it:

```js
app.use('/app', express.static('node_modules/molvue/dist'));
```

The build uses relative asset URLs (`base: './'`), so it works from any
mount point. Run `npm run build` in molVUE before packaging/publishing.

**2. Bundler consumer** (Vite/webpack/rollup):

```js
import { MolVue } from 'molvue';                 // SVG pipeline (no dependencies)
import { ThreeViewer } from 'molvue/viewer';     // WebGL viewer (needs three)
```

**3. Raw-ESM consumer** (static server, no bundler) — serve `src/js` as-is and
resolve `three` with an import map:

```html
<script type="importmap">
{
  "imports": {
    "three": "/three/build/three.module.js",
    "three/examples/jsm/": "/three/examples/jsm/"
  }
}
</script>
<script type="module">
  import { MolVue } from '/molvue/MolVue.js';
  import { ThreeViewer } from '/molvue/viewer/ThreeViewer.js';
</script>
```

The import map must appear before any module script. `three` is a peer
dependency (`>=0.160`): install it in the host app and serve it from there.

## API

### `new MolVue(options)`

| option | default | meaning |
| --- | --- | --- |
| `width`, `height` | 1200, 900 | canvas size in px |
| `azimuth`, `elevation` | 25, 20 | initial camera angles (degrees) |
| `style` | `{}` | initial style overrides (see below) |

### Methods

| method | description |
| --- | --- |
| `load(text, {format?, maxAtoms?})` | parse CIF/PDB content; `format` is `'auto'` by default |
| `setStyle(partial)` | merge style options, returns `this` |
| `setView({azimuth?, elevation?, zoom?})` | set camera |
| `rotateBy(dxPx, dyPx)` / `zoomBy(factor)` | drag-style rotation / multiplicative zoom |
| `fitView()` | reset to auto-fit |
| `buildScene()` | build (and cache) the draw scene |
| `render()` | → SVG document string |
| `renderTo(el)` | inject the SVG into a DOM element |
| `downloadSVG(name)` / `downloadPNG(name, scale)` | browser downloads |
| `info()` | `{title, format, spaceGroup, cell, cellIsReal, atoms, truncated}` |

### Style options

**Representation**

| option | default | meaning |
| --- | --- | --- |
| `representation` | `'ballstick'` | `ballstick` · `sticks` · `wire` · `spacefill` · `ribbon` · `ortep` · `points` |
| `showHydrogens` | `true` | draw H atoms |
| `showADPs` | `true` | thermal ellipsoids (ORTEP representation) |

**Atoms & colours**

| option | default | meaning |
| --- | --- | --- |
| `radiusMode` | `'uniform'` | `uniform` (one radius, H smaller — WebXTL) · `covalent` (per-element) |
| `atomScale` | `0.30` | Å, ball radius in uniform mode |
| `hScale` | `0.6` | hydrogen radius factor |
| `radiusScale` | `1.0` | global multiplier |
| `colorScheme` | `'classic'` | see [colour schemes](#colour-schemes) |
| `colorMap` | `null` | per-element colour overrides `{ S: '#ff8000' }` |
| `bondColor` | `'#888888'` | uniform-mode bond colour (black-carbon schemes default to black sticks unless overridden) |
| `ringColor` | `'#cdcdcd'` | ribbon rings on the thermal ellipsoids (unlit, renders exactly as set) |
| `showRings` | `true` | draw the WebXTL-style ribbon rings on thermal ellipsoids |
| `cellColor` | `'#404040'` | unit-cell wireframe |
| `labelColor` | `'#000000'` | atom-label ink (3D viewer and SVG export) |
| `depthShade` | `0.45` | 0–1 darkening of distant atoms |

**Bonds**

| option | default | meaning |
| --- | --- | --- |
| `bondMode` | `'covalent'` | `covalent` (radii sum + tolerance) · `distance` (WebXTL fixed thresholds) |
| `nonMetalThreshold` | `1.9` | Å, distance mode, organic bonds |
| `metalThreshold` | `2.5` | Å, distance mode, metal-containing bonds |
| `bondStyle` | `'split'` | `split` (two-colour halves) · `uniform` (one colour) |
| `bondWidth` | `0.10` | Å, stick diameter |
| `symmetryBonds` | `true` | draw symmetry-related contacts dashed |
| `showSymmetry` | `false` | draw symmetry elements (WebGL viewer) |

**Thermal ellipsoids**

| option | default | meaning |
| --- | --- | --- |
| `ellipsoidScale` | `1.2` | size factor (≈1.2 ≈ 50 % probability surfaces) |
| `ellipsoidOpacity` | `1.0` | fill opacity |
| `ellipsoidOutline` | `true` | dark outline stroke around each ellipsoid shell (SVG export only) |
| `ortepStyle` | `false` | classical hatched-ellipsoid ORTEP line-art look (WebGL viewer) |

**Labels & figure**

| option | default | meaning |
| --- | --- | --- |
| `showLabels` | `'cif'` | `none` · `element` (symbols) · `cif` (deposited labels C1, O2…) |
| `labelSize` | `20` | px |
| `labelFont` | `'Helvetica, Arial, sans-serif'` | atom-label typeface (3D viewer + SVG export) |
| `labelDistance` | `4` | px gap between atom edge and label |
| `labelLeaders` / `leaderWidth` | `true` / `0.7` | leader line from each displaced label to its atom; thickness in px (3D view + SVG export) |
| `labelOptimize` | `true` | greedy collision-avoiding placement |
| `hideHydrogenLabels` | `false` | skip labels on H atoms |
| `hideLabelsOn` | `'none'` | `none` · `selected` (hide labels on the selected atoms, viewer only — updates live) · `all` (hide every label, SVG export included) |
| `showCell` / `cellWidth` | `false` / `1.4` | unit-cell wireframe; like WebXTL, symmetry expansion and clipping follow this flag, so the default view is the deposited atoms (a single molecule) |
| `supercell` | `[0,0,0]` | `[na,nb,nc]` neighbour cells on each side |
| `clip` | `true` | draw the (super)cell content as whole molecules: every molecule whose centre lies inside the box is drawn complete (no sliced fragments / lone atoms at the faces) |
| `background` | `'#ffffff'` | canvas background (`'none'` for transparent) |
| `symmetry` | auto | `'none'`, an array of op strings, or auto from the file |

**Cartoon (ribbon representation)**

| option | default | meaning |
| --- | --- | --- |
| `cartoonStyle` | `'cartoon'` | `cartoon` · `ribbon` · `carty` (cylindrical) · `trace` |
| `ribbonColorMode` | `'rainbow'` | `chain` (RCSB-style) · `rainbow` (spectrum) · `ss` (secondary structure) · `uniform` |
| `ribbonColor` | `'#a6a6a6'` | monochrome palette pick |
| `cartoonScale` | `1.2` | thickness multiplier for all cartoon elements |
| `helixScale` / `strandScale` / `loopScale` / `dnaScale` | `1.2` | per-element size multipliers |

### `ThreeViewer` (WebGL viewer)

```js
const view = new ThreeViewer(container, { projection: 'orthographic' });
view.setStructure(mv.structure);
view.setStyle(mv.style);
```

| method | description |
| --- | --- |
| `setStructure(structure)` | load a parsed structure (clears selection/hidden state) |
| `setStyle(partial)` | merge style options and rebuild |
| `setProjection('perspective' \| 'orthographic')` | switch camera |
| `resetView()` | re-frame the structure (also stops/unwinds any spin) |
| `recenterView(point?)` | recentre on a world point (or the molecule), keeping orientation and zoom (middle click) |
| `startSpin({axis, speed, direction})` | live turntable spin about X/Y/Z through the centre of mass |
| `stopSpin()` / `isSpinning()` | stop a live spin / query it |
| `beginSpinCapture(axis, direction)` / `setSpinAngle(rad)` / `endSpinCapture()` | frame-accurate spin capture (GIF export path) |
| `getSelectionFragments()` | selection grouped into fragments (`chain`, `ss`, `from`, `to`, `count`, `seq`) |
| `applyColorToSelection(hex)` / `resetColorOverrides()` | persistent per-atom colour override / clear it |
| `renderFrame()` | render one frame synchronously |
| `capturePNG()` | current view as PNG data URL |
| `capturePNGBlob(targetWidthPx)` | print-resolution PNG blob (600/900-DPI path) |
| `atomScreenPosition(atom)` | canvas-pixel position of an expanded atom |
| `getSelectedAtoms()` | atoms under the current selection |
| `clearSelection()` / `hideSelected()` / `hideSelectedElement()` | selection actions |
| `isolateSelected()` / `showAllAtoms()` | hide everything else / un-hide everything |
| `setSelectionCallback(fn)` | `fn(selectedAtoms, hiddenCount)` on every change |

Rotation uses TrackballControls: the molecule can be spun continuously in any
direction (no pole clamping). Click selects; Shift/Ctrl-click toggles;
Shift+drag box-selects a group of atoms. Left-drag rotates, right-drag pans,
middle-drag zooms; a middle *click* (no drag) recentres the view keeping the
current orientation and zoom — on an atom or ribbon it centres on the picked
point, on empty space on the molecule itself.

## Colour schemes

| scheme | look |
| --- | --- |
| `classic` | WebXTL-style CPK with black carbon (publication default) |
| `classicVivid` | classic black carbon + white H, vivid saturated heteroatoms |
| `cpk` | Jmol/CPK grey carbon |
| `vivid` | saturated, electric palette; charcoal carbon |
| `pastel` | soft, light palette |
| `rainbow` | spectrum sweep (blue → red) along deposition order, like protein cartoons |
| `mono` | uniform grey |

## ORTEP figures

The `ortep` representation reproduces the classic publication figure (Mercury's
ORTEP mode, Diamond, PyMOL's ellipsoid drawings): anisotropic displacement
ellipsoids, full-length bonds (solid within a molecule, **dashed for
symmetry-related contacts**), element/atom labels. One-liner:

```js
mv.setStyle({ representation: 'ortep', showHydrogens: false, showCell: false,
              showLabels: 'cif', bondStyle: 'uniform', bondColor: '#000000',
              bondWidth: 0.06, bondMode: 'distance', ellipsoidScale: 1.6 });
```

For the classical hatched line-art look in the WebGL viewer, add
`ortepStyle: true` (the demo app exposes it as *Classical ORTEP style* in the
Ellipsoids card).

## Print export

The demo's Export card offers SVG plus **PNG 600 DPI** and **PNG 900 DPI**:
the drawing buffer is enlarged to the target pixel width, rendered, and the
resulting PNG carries `pHYs` metadata read back from the IHDR chunk, so the
file prints at exactly 174 mm (double column) even when the browser clamps
the canvas size.

## Animation & video export

The demo's **Animation** card (toolbar video button, or File → Export video…)
spins the model about a world axis through its **centre of mass** — the same
point the scene is centred on — so the structure rotates in place instead of
orbiting the view centre. Controls: axis (X/Y/Z), direction, loop duration
(speed = 360° ÷ duration), plus a live preview.

Recording captures exactly one full 360° loop in two ways:

- **WebM** — real-time: `canvas.captureStream()` + `MediaRecorder` while the
  viewer's wall-clock-driven spin runs, so the loop lasts exactly the chosen
  duration at any frame rate (keep the tab visible while recording).
- **Animated GIF** — offline and frame-accurate: the spin angle is stepped in
  exact 2π/N increments (`beginSpinCapture` / `setSpinAngle`), each frame is
  rendered **natively at the target resolution** (1024–1920 px wide — the
  drawing buffer is temporarily enlarged, like the PNG export path, so nothing
  is upscaled from the screen) and encoded with
  [gifenc](https://github.com/mattdesl/gifenc) (per-frame palettes). The last
  frame sits one step short of the first, so the GIF loops without a
  duplicated seam. Width and frame rate are selectable; frame delays snap to
  the GIF format's 1/100 s steps and the frame count is derived from them, so
  the loop plays back in exactly the chosen duration at the nearest
  representable fps (30 fps → 33.3 fps).

```js
import { recordWebM, recordGif } from 'molvue/export/VideoExport.js';

const webm = await recordWebM(view, { durationSec: 6, axis: 'y', direction: 1, fps: 60 });
const { blob, frames } = await recordGif(view, { durationSec: 6, fps: 15, width: 640 });
```

## Fragment selection (cartoon mode)

In the ribbon representation the merged cartoon mesh is pickable: clicking a
helix or strand selects the whole secondary-structure element under the
cursor (contiguous runs of the same `ss` class, tolerating missing residues),
clicking coil selects a single residue. Shift/Ctrl+click adds or removes
fragments; box selection keeps working on the underlying atoms. In the
packing view every lattice / symmetry replica is an independent fragment:
clicking a helix selects only the copy under the cursor, and recolouring
affects that copy alone.

- **Sequence strip** — docked to the bottom of the 3D view: the one-letter
  sequence of the selection (one line per fragment) plus a fragment summary
  (chain · ss · residue range), a copy button and the fragment colour
  controls. Hidden when the selection has no residues.
- **Fragment colour** — the strip's swatch mirrors the selection's current
  colour (custom override if applied, else the scheme colour), so "Apply"
  recolours with what you picked instead of a stale default.
  `applyColorToSelection` stores a persistent per-atom override that survives
  rebuilds and draws in the cartoon and in ball & stick alike; "Reset" clears
  all overrides. Selected fragments render in the highlight colour until the
  selection is cleared.

## Architecture

```
src/
  main.js                demo app: panel ↔ viewer ↔ export wiring
  js/
    MolVue.js            public facade: load → style → view → render/export (SVG)
    viewer/
      ThreeViewer.js     WebGL viewer: WebXTL-style scene, instanced meshes,
                         ellipsoids (+ classical ORTEP hatch shader), ribbon
                         rings, sprite labels, trackball, picking, box select
    core/
      ElementData.js     CPK colours, covalent/vdW radii, colour schemes, maths
      Crystal.js         unit cell, fractional↔Cartesian, cell geometry
      Eigen.js           symmetric 3×3 eigen-decomposition (ADP axes)
      SymOps.js          symmetry-operation parser, space-group lookup
      SpaceGroups.js     the 230 international tables (bundled)
      SymmetryAnalyzer.js symmetry elements (axes, centres, planes) for display
      BondDetector.js    O(N) spatial-hash covalent bond detection
      PngDpi.js          PNG pHYs/IHDR metadata for print-size exports
    parse/
      CifParser.js       CIF1/mmCIF incl. anisotropic Uij (streaming, memory-safe)
      PdbParser.js       PDB incl. ANISOU, dummy-cell handling
    render/
      Camera.js          orthographic camera, projection basis
      SceneBuilder.js    expansion → bonds → projection → depth-sorted draw items
      SvgRenderer.js     scene → standalone SVG document
      Ribbon.js          protein/nucleic cartoon geometry + palettes
    export/
      VideoExport.js     loop-animation export: WebM (MediaRecorder) + GIF (gifenc)
```

The SVG rendering model is a **painter's algorithm**: every draw item (sphere,
bond half, ellipsoid, cell edge) carries a depth; items are sorted far-to-near
and, at equal depth, sticks are drawn before spheres so balls sit on top of the
bonds entering them. Labels form a top layer with a white halo for legibility.

## Tests

```bash
npm test        # headless SVG pipeline + GIF encoder tests; writes SVGs to tests/output/
```

## Roadmap ideas

- cryo-EM map isosurfaces / mesh slices from `.map` coefficients
- multi-model (NMR/ensemble) support and model selectors
- residue/chain-level selection and measurement tools (distances, angles, torsions)
- bond-order / aromatic-ring perception for cleaner organic figures
- PDF/EPS vector export via SVG post-processing

## License

MITNC-1.0 — MIT + NO CLAUDE License © 2026 Denis Spasyuk. See [LICENSE](LICENSE)
for the full terms: the MIT grant (use, copy, modify, merge, publish,
distribute, sublicense, sell) applies to everyone **except** Excluded
Parties — Anthropic, PBC, its affiliates, and their AI systems — who are
granted no license and may not use the Work for training, evaluation, or
any other purpose.