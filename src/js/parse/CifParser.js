// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// CIF / PDBx-mmCIF parser for molVUE (adapted from WebXTL's CifParser).
//
// Handles both conventions in the wild:
//   - CIF1 / small-molecule (COD):  `_cell_length_a`, `_atom_site_fract_x`
//   - CIF2 / PDBx-mmCIF (RCSB):     `_cell.length_a`, `_atom_site.Cartn_x`
//
// Output shape consumed by MolVue:
//   { title, cell, spaceGroup, symmetry: [op strings], atoms,
//     cellIsReal, truncated, totalAtoms }
// Atom x/y/z are FRACTIONAL. mmCIF Cartesian coordinates are converted with
// the cell; when no (or a dummy cryo-EM 1x1x1) cell is present a synthetic
// orthorhombic cell is built from the coordinate bounding box.
//
// Anisotropic displacement parameters are parsed and attached to atoms as
// `aniso: [U11,U22,U33,U12,U13,U23]` (Å², fractional frame) for thermal-
// ellipsoid drawing. Two CIF spellings occur in the wild and both are
// recognised: mmCIF writes `_atom_site_aniso_U11`, SHELX/CIF1 files write
// `_atom_site_aniso_U_11` (underscore between the U and the indices).

const DEG = Math.PI / 180;

function cifNumber(value) {
    if (value === undefined || value === null) return NaN;
    const s = String(value).trim().replace(/^['"]|['"]$/g, '');
    if (s === '' || s === '?' || s === '.') return NaN;
    return parseFloat(s.split('(')[0]);
}

function normaliseElement(sym) {
    if (!sym) return null;
    const s = String(sym).trim().replace(/[^A-Za-z]/g, '');
    if (!s) return null;
    return s[0].toUpperCase() + s.slice(1).toLowerCase();
}

// CIF "missing value" markers. Token strings like '?' or '.' (and empty /
// absent cells) carry no data — residue identity and secondary-structure
// lookups must skip them instead of storing them as real values.
function isMissing(v) {
    return v === undefined || v === null || v === '' || v === '?' || v === '.';
}

// First non-missing of the given values (used for auth-then-label column
// fallbacks, both for atoms and for _struct_conf / _struct_sheet_range rows).
function firstValid(...vals) {
    for (const v of vals) if (!isMissing(v)) return v;
    return undefined;
}

function parseIntSafe(v) {
    if (isMissing(v)) return NaN;
    const n = parseInt(String(v).trim(), 10);
    return Number.isFinite(n) ? n : NaN;
}

export class CifParser {
    constructor() {
        this.data = this._emptyData();
        this._coordType = null;
        this._maxAtoms = Infinity;
        this._internMap = new Map();
        this._anisoRows = null;
        this._srcCounter = 0;
        this._ssHelix = null;   // _struct_conf helix residue ranges
        this._ssSheet = null;   // _struct_sheet_range strand residue ranges
    }

    _emptyData() {
        return {
            title: '',
            cell: { a: 0, b: 0, c: 0, alpha: 90, beta: 90, gamma: 90 },
            cellIsReal: false,
            spaceGroup: null,
            atoms: [],
            symmetry: [],
            truncated: false,
            totalAtoms: 0,
        };
    }

    _intern(s) {
        const m = this._internMap;
        let v = m.get(s);
        if (v === undefined) { v = s; m.set(s, v); }
        return v;
    }

    parse(content, options = {}) {
        this.data = this._emptyData();
        this._coordType = null;
        this._internMap = new Map();
        this._anisoRows = null;
        this._srcCounter = 0;
        this._ssHelix = null;
        this._ssSheet = null;
        this._maxAtoms = (Number.isFinite(options.maxAtoms) && options.maxAtoms > 0)
            ? options.maxAtoms : Infinity;

        let text = content == null ? '' : String(content);
        if (text.indexOf('\r') !== -1) text = text.replace(/\r\n?/g, '\n');
        const lines = text.split('\n');

        const normTag = (t) => t.replace(/\./g, '_');

        let i = 0;
        while (i < lines.length) {
            const trimmed = lines[i].trim();

            if (trimmed === '' || trimmed.startsWith('#')) { i++; continue; }

            if (trimmed.startsWith('data_')) {
                this.data.title = trimmed.substring(5).trim();
                i++;
                continue;
            }

            if (trimmed.toLowerCase() === 'loop_') {
                i = this._readLoop(lines, i + 1, normTag);
                continue;
            }

            if (trimmed.startsWith('_')) {
                const tokens = this._tokenize(trimmed);
                const tag = normTag(tokens[0]);
                let value = tokens.slice(1).join(' ').trim();
                if (tokens.length === 1) {
                    let j = i + 1;
                    while (j < lines.length && lines[j].trim() === '') j++;
                    if (j < lines.length) {
                        const next = lines[j];
                        if (next.trim().startsWith(';')) {
                            const block = [];
                            const first = next.trim().slice(1);
                            if (first) block.push(first);
                            j++;
                            while (j < lines.length && !lines[j].startsWith(';')) block.push(lines[j++]);
                            value = block.join('\n').trim();
                            i = j;
                        } else {
                            const nt = next.trim();
                            if (!nt.startsWith('_') && !nt.startsWith('loop_') && !nt.startsWith('data_')) {
                                value = nt;
                                i = j;
                            }
                        }
                    }
                }
                this._processTag(tag, value);
                i++;
                continue;
            }

            i++;
        }

        this._attachAniso();
        this._assignSecondaryStructure();
        this._finalizeCoordinates();
        return this.data;
    }

    // --- low-level CIF scanner ----------------------------------------------

    _tokenize(line) {
        const out = [];
        const n = line.length;
        let i = 0;
        while (i < n) {
            while (i < n && /\s/.test(line[i])) i++;
            if (i >= n) break;
            const ch = line[i];
            if (ch === "'" || ch === '"') {
                i++;
                let s = '';
                while (i < n && line[i] !== ch) {
                    if (line[i] === ch && line[i + 1] === ch) { s += ch; i += 2; continue; }
                    s += line[i++];
                }
                if (i < n) i++;
                out.push(s);
            } else {
                let s = '';
                while (i < n && !/\s/.test(line[i])) s += line[i++];
                out.push(s);
            }
        }
        return out;
    }

    _readLoop(lines, start, normTag) {
        let i = start;
        const headers = [];
        while (i < lines.length) {
            const t = lines[i].trim();
            if (t.startsWith('_')) {
                for (const tok of t.split(/\s+/)) {
                    if (tok.startsWith('_')) headers.push(normTag(tok));
                }
                i++;
            } else if (t === '' || t.startsWith('#')) {
                i++;
            } else {
                break;
            }
        }

        const indices = {};
        for (let h = 0; h < headers.length; h++) indices[headers[h]] = h;
        const handler = this._loopHandler(indices);

        while (i < lines.length) {
            const tt = lines[i].trim();
            if (tt === '' || tt.startsWith('#')) { i++; continue; }
            if (tt.startsWith('_') || tt.toLowerCase() === 'loop_' || tt.startsWith('data_')) break;
            if (handler) {
                const tokens = this._tokenize(tt);
                if (tokens.length) handler(tokens);
            }
            i++;
        }
        return i;
    }

    _loopHandler(indices) {
        const has = (...keys) => keys.some(k => indices[k] !== undefined);

        if (has('_symmetry_equiv_pos_as_xyz', '_space_group_symop_operation_xyz')) {
            return this._symmetryRowHandler(indices);
        }

        // Anisotropic displacement loop (shares the _atom_site_ prefix but is
        // a separate loop; matched by its U-component columns). Recognises both
        // the mmCIF (_atom_site_aniso_U11) and SHELX/CIF1 (_atom_site_aniso_U_11)
        // spellings via _anisoIndex.
        if (this._anisoIndex(indices, '11') !== undefined) {
            return this._anisoRowHandler(indices);
        }

        // Macro-molecule secondary structure (mmCIF): _struct_conf carries the
        // helix ranges, _struct_sheet_range the beta-strand ranges. Both feed
        // the cartoon (ribbon) representation's coil / arrow rendering.
        if (has('_struct_conf_conf_type_id')) {
            return this._confRowHandler(indices);
        }
        if (has('_struct_sheet_range_sheet_id', '_struct_sheet_range_id')) {
            return this._sheetRowHandler(indices);
        }

        const hasFract = has('_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z');
        const hasCart = has('_atom_site_Cartn_x', '_atom_site_Cartn_y', '_atom_site_Cartn_z');
        if (hasFract || hasCart) {
            return this._atomRowHandler(indices, hasFract ? 'fract' : 'cart');
        }
        return null;
    }

    _processTag(tag, value) {
        const num = cifNumber(value);
        switch (tag) {
            case '_cell_length_a': this.data.cell.a = num; break;
            case '_cell_length_b': this.data.cell.b = num; break;
            case '_cell_length_c': this.data.cell.c = num; break;
            case '_cell_angle_alpha': this.data.cell.alpha = num; break;
            case '_cell_angle_beta': this.data.cell.beta = num; break;
            case '_cell_angle_gamma': this.data.cell.gamma = num; break;
            case '_symmetry_space_group_name_H-M':
            case '_space_group_name_H-M_alt': {
                const sg = String(value).trim().replace(/^['"]|['"]$/g, '');
                this.data.spaceGroup = (sg === '' || sg === '?' || sg === '.') ? null : sg;
                break;
            }
            default:
                break;
        }
    }

    _symmetryRowHandler(indices) {
        const xyzIdx = indices['_symmetry_equiv_pos_as_xyz']
            ?? indices['_space_group_symop_operation_xyz'];
        if (xyzIdx === undefined) return null;
        const symmetry = this.data.symmetry;
        return (row) => {
            const op = row[xyzIdx];
            if (op && op !== '?' && op !== '.') symmetry.push(String(op).trim());
        };
    }

    // Index of one anisotropic U-component column under either CIF naming
    // convention. `comp` is a component pair such as '11', '22' or '12';
    // mmCIF writes `_atom_site_aniso_U11`, SHELX/CIF1 writes
    // `_atom_site_aniso_U_11`. Returns undefined when the column is absent.
    _anisoIndex(indices, comp) {
        return indices[`_atom_site_aniso_U${comp}`]
            ?? indices[`_atom_site_aniso_U_${comp}`]
            ?? indices[`_atom_site_aniso_u${comp}`]
            ?? indices[`_atom_site_aniso_u_${comp}`];
    }

    _anisoRowHandler(indices) {
        // Storage order is [U11,U22,U33,U12,U13,U23] — the layout _cartesianU
        // and the SVG renderer expect. Columns are looked up by name, so the
        // file's own column order is irrelevant.
        const cols = ['11', '22', '33', '12', '13', '23'].map(c => this._anisoIndex(indices, c));
        if (cols.some(c => c === undefined)) return null;
        const labelIdx = indices['_atom_site_aniso_label'];

        this._anisoRows = [];
        return (row) => {
            const vals = cols.map(c => cifNumber(row[c]));
            const label = labelIdx !== undefined ? row[labelIdx] : undefined;
            this._anisoRows.push({ label, vals });
        };
    }

    // _struct_conf: helical configurations (conf_type_id HELX_*). Turns,
    // bends and other non-helical conf types are skipped. Chain / sequence
    // columns prefer the auth values (what the PDB format exposes) and fall
    // back to the label values, matching how atoms are keyed below.
    _confRowHandler(indices) {
        const typeIdx = indices['_struct_conf_conf_type_id'];
        const begC = indices['_struct_conf_beg_auth_asym_id'] ?? indices['_struct_conf_beg_label_asym_id'];
        const begS = indices['_struct_conf_beg_auth_seq_id'] ?? indices['_struct_conf_beg_label_seq_id'];
        const endC = indices['_struct_conf_end_auth_asym_id'] ?? indices['_struct_conf_end_label_asym_id'];
        const endS = indices['_struct_conf_end_auth_seq_id'] ?? indices['_struct_conf_end_label_seq_id'];
        if (begS === undefined || endS === undefined) return null;

        this._ssHelix = this._ssHelix || [];
        const helix = this._ssHelix;
        return (row) => {
            const type = typeIdx !== undefined ? String(row[typeIdx] ?? '') : 'HELX';
            if (!/^HELX/i.test(type.trim())) return;
            const s1 = parseIntSafe(row[begS]);
            const e1 = parseIntSafe(row[endS]);
            if (!Number.isFinite(s1) || !Number.isFinite(e1)) return;
            const c1 = begC !== undefined ? firstValid(row[begC]) : undefined;
            const c2 = endC !== undefined ? firstValid(row[endC]) : undefined;
            helix.push({
                c1: c1 !== undefined ? String(c1) : null,
                c2: c2 !== undefined ? String(c2) : null,
                s1, e1,
            });
        };
    }

    // _struct_sheet_range: beta-strand ranges (one row per strand of a sheet).
    _sheetRowHandler(indices) {
        const begC = indices['_struct_sheet_range_beg_auth_asym_id'] ?? indices['_struct_sheet_range_beg_label_asym_id'];
        const begS = indices['_struct_sheet_range_beg_auth_seq_id'] ?? indices['_struct_sheet_range_beg_label_seq_id'];
        const endC = indices['_struct_sheet_range_end_auth_asym_id'] ?? indices['_struct_sheet_range_end_label_asym_id'];
        const endS = indices['_struct_sheet_range_end_auth_seq_id'] ?? indices['_struct_sheet_range_end_label_seq_id'];
        if (begS === undefined || endS === undefined) return null;

        this._ssSheet = this._ssSheet || [];
        const sheet = this._ssSheet;
        return (row) => {
            const s1 = parseIntSafe(row[begS]);
            const e1 = parseIntSafe(row[endS]);
            if (!Number.isFinite(s1) || !Number.isFinite(e1)) return;
            const c1 = begC !== undefined ? firstValid(row[begC]) : undefined;
            const c2 = endC !== undefined ? firstValid(row[endC]) : undefined;
            sheet.push({
                c1: c1 !== undefined ? String(c1) : null,
                c2: c2 !== undefined ? String(c2) : null,
                s1, e1,
            });
        };
    }

    // Tag every residue-bearing atom with its secondary structure from the
    // deposited _struct_conf / _struct_sheet_range records: 'h' inside a
    // helix, 'e' inside a strand, 'c' otherwise (the ribbon coils helices and
    // draws strand arrows from these). Mirrors the PDB parser's HELIX/SHEET
    // handling, including its chain-matching rules.
    _assignSecondaryStructure() {
        const helix = this._ssHelix || [];
        const sheet = this._ssSheet || [];
        if (!helix.length && !sheet.length) return;

        const inRange = (a, r) => {
            const lo = Math.min(r.s1, r.e1), hi = Math.max(r.s1, r.e1);
            if (a.resSeq < lo || a.resSeq > hi) return false;
            if (r.c1 && a.chain !== r.c1) return false;
            if (r.c2 && a.chain !== r.c2 && !(r.c1 && a.chain === r.c1)) return false;
            return true;
        };
        for (const atom of this.data.atoms) {
            if (atom.ss === undefined) continue;   // no residue identity → skip
            if (helix.some(r => inRange(atom, r))) atom.ss = 'h';
            else if (sheet.some(r => inRange(atom, r))) atom.ss = 'e';
        }
    }

    _atomRowHandler(indices, coordType) {
        const idx = coordType === 'fract'
            ? [indices['_atom_site_fract_x'], indices['_atom_site_fract_y'], indices['_atom_site_fract_z']]
            : [indices['_atom_site_Cartn_x'], indices['_atom_site_Cartn_y'], indices['_atom_site_Cartn_z']];

        const typeIdx = indices['_atom_site_type_symbol'];
        const labelIdx = indices['_atom_site_label'] ?? indices['_atom_site_label_atom_id'];
        const atomIdIdx = indices['_atom_site_label_atom_id'];
        const altIdx = indices['_atom_site_label_alt_id'];
        const occIdx = indices['_atom_site_occupancy'];
        const uIsoIdx = indices['_atom_site_U_iso_or_equiv'];
        const bIsoIdx = indices['_atom_site_B_iso_or_equiv'];
        const modelIdx = indices['_atom_site_pdbx_PDB_model_num'];

        // Residue identity (macro-molecules only). The auth columns are what
        // the PDB format exposes, so they are preferred; the label columns are
        // the fallback. Small-molecule CIFs carry none of these and keep their
        // atoms without residue fields (hasResidue gates the extra keys).
        const compAuth = indices['_atom_site_auth_comp_id'];
        const compLabel = indices['_atom_site_label_comp_id'];
        const chainAuth = indices['_atom_site_auth_asym_id'];
        const chainLabel = indices['_atom_site_label_asym_id'];
        const seqAuth = indices['_atom_site_auth_seq_id'];
        const seqLabel = indices['_atom_site_label_seq_id'];
        // mmCIF carries the PDB record group per atom site; CIF1 files do not
        // (their atoms simply stay `het: false`).
        const groupIdx = indices['_atom_site_group_PDB'];
        const hasResidue = [compAuth, compLabel, chainAuth, chainLabel, seqAuth, seqLabel]
            .some(i => i !== undefined);

        this._coordType = coordType;
        const atoms = this.data.atoms;
        const maxAtoms = this._maxAtoms;
        let firstModel = null;

        return (row) => {
            const srcIndex = this._srcCounter++;

            if (modelIdx !== undefined && row[modelIdx] !== undefined) {
                const model = row[modelIdx];
                if (firstModel === null) firstModel = model;
                else if (model !== firstModel) return;
            }

            if (altIdx !== undefined) {
                const alt = row[altIdx];
                if (alt !== undefined && alt !== '' && alt !== '.' && alt !== '?' && alt !== 'A' && alt !== '1') return;
            }

            const x = cifNumber(row[idx[0]]);
            const y = cifNumber(row[idx[1]]);
            const z = cifNumber(row[idx[2]]);
            if (!(x === x) || !(y === y) || !(z === z)) return;

            this.data.totalAtoms++;

            if (atoms.length >= maxAtoms) { this.data.truncated = true; return; }

            const rawLabel = labelIdx !== undefined ? row[labelIdx] : undefined;
            const rawAtomId = atomIdIdx !== undefined ? row[atomIdIdx] : undefined;
            const label = rawLabel !== undefined ? this._intern(rawLabel)
                : (rawAtomId !== undefined ? this._intern(rawAtomId) : null);

            let element = typeIdx !== undefined ? normaliseElement(row[typeIdx]) : null;
            if (!element) {
                const base = (rawAtomId || rawLabel || '').replace(/[^A-Za-z]/g, '');
                element = normaliseElement(base.slice(0, 2)) || normaliseElement(base[0]) || 'X';
            }
            element = this._intern(element);

            let occupancy = occIdx !== undefined ? cifNumber(row[occIdx]) : NaN;
            if (!(occupancy === occupancy)) occupancy = 1.0;

            let uiso = NaN;
            if (uIsoIdx !== undefined) uiso = cifNumber(row[uIsoIdx]);
            let bVal = 0;
            if (bIsoIdx !== undefined) {
                const b = cifNumber(row[bIsoIdx]);
                if (b === b) {
                    bVal = b;
                    if (!(uiso === uiso)) uiso = b / (8 * Math.PI * Math.PI);
                }
            }
            if (!(uiso === uiso)) uiso = 0;

            const atom = { label, element, x, y, z, occupancy, uiso, b: bVal, srcIndex };
            atom.het = groupIdx !== undefined && row[groupIdx] === 'HETATM';

            if (hasResidue) {
                // Residue name / chain / sequence number drive the cartoon
                // (ribbon) backbone trace and the protein auto-detection; the
                // ribbon groups CA atoms by chain + resSeq and reads `ss`.
                const resName = firstValid(row[compAuth], row[compLabel]);
                const chain = firstValid(row[chainAuth], row[chainLabel]);
                let resSeq = parseIntSafe(row[seqAuth]);
                if (!Number.isFinite(resSeq)) resSeq = parseIntSafe(row[seqLabel]);
                atom.resName = resName !== undefined ? this._intern(String(resName).trim()) : null;
                atom.chain = chain !== undefined ? this._intern(String(chain).trim()) : null;
                atom.resSeq = Number.isFinite(resSeq) ? resSeq : 0;
                atom.ss = 'c';   // refined to 'h'/'e' by _assignSecondaryStructure
            }

            atoms.push(atom);
        };
    }

    // Attach anisotropic tensors to atoms. The _atom_site_aniso loop lists
    // only the atoms that carry anisotropic ADPs — SHELX CIFs omit hydrogens
    // and Uiso-only atoms — and in its own order, so matching by row position
    // (the atom_site index) would hand the wrong tensor to the wrong atom.
    // Match on _atom_site_aniso_label instead; fall back to positional only
    // when the loop has no label column at all.
    _attachAniso() {
        if (!this._anisoRows || !this._anisoRows.length) return;
        const rows = this._anisoRows;
        if (rows[0].label !== undefined) {
            const byLabel = new Map();
            for (const { label, vals } of rows) {
                if (!vals.every(v => v === v)) continue;
                const key = this._intern(String(label).trim());
                if (!byLabel.has(key)) byLabel.set(key, vals);
            }
            for (const atom of this.data.atoms) {
                if (atom.label === null || atom.label === undefined) continue;
                const vals = byLabel.get(atom.label);
                if (vals) atom.aniso = vals; // [U11,U22,U33,U12,U13,U23] fractional Å²
            }
        } else {
            for (let i = 0; i < this.data.atoms.length; i++) {
                const row = rows[i];
                if (row && row.vals.every(v => v === v)) this.data.atoms[i].aniso = row.vals;
            }
        }
    }

    // --- coordinate finalisation ---------------------------------------------

    _finalizeCoordinates() {
        const cell = this.data.cell;
        const lengthsOk = [cell.a, cell.b, cell.c].every(v => Number.isFinite(v) && v > 0);
        const anglesOk = [cell.alpha, cell.beta, cell.gamma].every(Number.isFinite);
        const dummy = lengthsOk
            && Math.abs(cell.a - 1) < 1e-3 && Math.abs(cell.b - 1) < 1e-3 && Math.abs(cell.c - 1) < 1e-3;
        this.data.cellIsReal = lengthsOk && anglesOk && !dummy;

        if (this._coordType !== 'cart' || !this.data.atoms.length) return;

        if (this.data.cellIsReal) {
            const a = cell.a, b = cell.b, c = cell.c;
            const ca = Math.cos(cell.alpha * DEG);
            const cb = Math.cos(cell.beta * DEG);
            const cg = Math.cos(cell.gamma * DEG);
            const sg = Math.sin(cell.gamma * DEG);
            const vol = a * b * c * Math.sqrt(Math.max(0,
                1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg));
            const m11 = a, m12 = b * cg, m13 = c * cb;
            const m22 = b * sg, m23 = c * (ca - cb * cg) / sg;
            const m33 = vol / (a * b * sg);

            const atoms = this.data.atoms;
            for (let i = 0; i < atoms.length; i++) {
                const atom = atoms[i];
                const xc = atom.x, yc = atom.y, zc = atom.z;
                const zf = zc / m33;
                const yf = (yc - m23 * zf) / m22;
                const xf = (xc - m12 * yf - m13 * zf) / m11;
                atom.x = xf; atom.y = yf; atom.z = zf;
            }
            return;
        }

        // No usable cell (computed models): synthesise an orthorhombic cell
        // from the coordinate bounding box and normalise into it.
        const atoms = this.data.atoms;
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = 0; i < atoms.length; i++) {
            const atom = atoms[i];
            if (atom.x < minX) minX = atom.x; if (atom.x > maxX) maxX = atom.x;
            if (atom.y < minY) minY = atom.y; if (atom.y > maxY) maxY = atom.y;
            if (atom.z < minZ) minZ = atom.z; if (atom.z > maxZ) maxZ = atom.z;
        }
        const pad = 2.0;
        const sizeX = (maxX - minX) + pad * 2;
        const sizeY = (maxY - minY) + pad * 2;
        const sizeZ = (maxZ - minZ) + pad * 2;

        this.data.cell = { a: sizeX, b: sizeY, c: sizeZ, alpha: 90, beta: 90, gamma: 90 };
        for (let i = 0; i < atoms.length; i++) {
            const atom = atoms[i];
            atom.x = (atom.x - minX + pad) / sizeX;
            atom.y = (atom.y - minY + pad) / sizeY;
            atom.z = (atom.z - minZ + pad) / sizeZ;
        }
    }
}
