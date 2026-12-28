// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// PDB format parser for molVUE (adapted from WebXTL's PdbParser, with the
// Three.js dependency removed). Supports:
//   - CRYST1 cell + space group (symmetry looked up from the bundled table)
//   - ATOM / HETATM records (fractional coords converted to the PDB
//     orthogonal frame, then to fractional via the cell)
//   - ANISOU records (U11..U33 in 10^-4 Å²) for thermal ellipsoids
//   - dummy 1x1x1 cells (cryo-EM) are ignored; a synthetic cell is built
//     from the coordinate bounding box instead.

import { spaceGroupOps } from '../core/SymOps.js';

const DEG = Math.PI / 180;

export class PdbParser {
    constructor() {
        this.data = this._emptyData();
    }

    _emptyData() {
        return {
            title: '',
            cell: { a: 10, b: 10, c: 10, alpha: 90, beta: 90, gamma: 90 },
            cellIsReal: false,
            spaceGroup: 'P 1',
            symmetry: [],
            atoms: [],
            truncated: false,
            totalAtoms: 0,
        };
    }

    parse(content, options = {}) {
        this.data = this._emptyData();
        const maxAtoms = (Number.isFinite(options.maxAtoms) && options.maxAtoms > 0)
            ? options.maxAtoms : Infinity;

        const text = content == null ? '' : String(content);
        const lines = text.split(/\r?\n/);

        // --- first pass: CRYST1 ---------------------------------------------
        for (const line of lines) {
            if (line.startsWith('CRYST1')) {
                this._parseCryst1(line);
                const c = this.data.cell;
                const dummy = Math.abs(c.a - 1) < 1e-3 && Math.abs(c.b - 1) < 1e-3 && Math.abs(c.c - 1) < 1e-3;
                this.data.cellIsReal = !dummy && [c.a, c.b, c.c].every(v => Number.isFinite(v) && v > 0)
                    && [c.alpha, c.beta, c.gamma].every(v => Number.isFinite(v) && v > 0);
                break;
            }
        }

        // PDB orthogonal (Cartesian) -> fractional conversion.
        const cartToFrac = this.data.cellIsReal ? this._makeCartToFrac(this.data.cell) : null;

        // --- second pass: atoms ----------------------------------------------
        const anisoBySerial = new Map();
        const helixRanges = [];
        const sheetRanges = [];
        for (const line of lines) {
            const rec = line.substring(0, 6);
            if (rec === 'ATOM  ' || rec === 'HETATM') {
                if (this.data.atoms.length >= maxAtoms) { this.data.truncated = true; continue; }
                this._parseAtom(line, cartToFrac, rec === 'HETATM');
            } else if (rec === 'ANISOU') {
                this._parseAnisou(line, anisoBySerial);
            } else if (rec === 'HELIX ') {
                this._parseSsRecord(line, helixRanges, false);
            } else if (rec === 'SHEET ') {
                this._parseSsRecord(line, sheetRanges, true);
            } else if (line.startsWith('TITLE')) {
                this.data.title += line.substring(10).trim() + ' ';
            }
        }
        this.data.title = this.data.title.trim();

        // Attach the deposited secondary structure to every atom: residues
        // inside a HELIX range become 'h', inside a SHEET range 'e', the
        // rest stay coil ('c'). The ribbon representation coils/twists the
        // backbone accordingly.
        const inRange = (a, r) => {
            const lo = Math.min(r.s1, r.e1), hi = Math.max(r.s1, r.e1);
            if (a.resSeq < lo || a.resSeq > hi) return false;
            if (r.c1 && a.chain !== r.c1) return false;
            if (r.c2 && a.chain !== r.c2 && !(r.c1 && a.chain === r.c1)) return false;
            return true;
        };
        for (const atom of this.data.atoms) {
            if (helixRanges.some(r => inRange(atom, r))) atom.ss = 'h';
            else if (sheetRanges.some(r => inRange(atom, r))) atom.ss = 'e';
        }

        // Attach ANISOU (values converted 10^-4 Å² -> Å², orthogonal frame).
        if (anisoBySerial.size) {
            for (const atom of this.data.atoms) {
                const u = anisoBySerial.get(atom.serial);
                if (u) atom.anisoOrth = u; // orthogonal Å²
            }
        }

        // --- no real cell: synthesise one from the bounding box --------------
        if (!this.data.cellIsReal && this.data.atoms.length > 0) {
            let minX = Infinity, minY = Infinity, minZ = Infinity;
            let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
            for (const atom of this.data.atoms) {
                if (atom.x < minX) minX = atom.x; if (atom.x > maxX) maxX = atom.x;
                if (atom.y < minY) minY = atom.y; if (atom.y > maxY) maxY = atom.y;
                if (atom.z < minZ) minZ = atom.z; if (atom.z > maxZ) maxZ = atom.z;
            }
            const pad = 2.0;
            const sizeX = (maxX - minX) + pad * 2;
            const sizeY = (maxY - minY) + pad * 2;
            const sizeZ = (maxZ - minZ) + pad * 2;

            this.data.cell = { a: sizeX, b: sizeY, c: sizeZ, alpha: 90, beta: 90, gamma: 90 };
            for (const atom of this.data.atoms) {
                atom.x = (atom.x - minX + pad) / sizeX;
                atom.y = (atom.y - minY + pad) / sizeY;
                atom.z = (atom.z - minZ + pad) / sizeZ;
            }
        }

        return this.data;
    }

    _parseCryst1(line) {
        this.data.cell.a = parseFloat(line.substring(6, 15));
        this.data.cell.b = parseFloat(line.substring(15, 24));
        this.data.cell.c = parseFloat(line.substring(24, 33));
        this.data.cell.alpha = parseFloat(line.substring(33, 40));
        this.data.cell.beta = parseFloat(line.substring(40, 47));
        this.data.cell.gamma = parseFloat(line.substring(47, 54));

        const sg = line.substring(55, 66).trim();
        this.data.spaceGroup = sg || 'P 1';

        const ops = spaceGroupOps(this.data.spaceGroup);
        if (ops) {
            this.data.symmetry = ops.map(op => this._formatOp(op));
        } else {
            this.data.symmetry = ['x,y,z'];
        }
    }

    // Serialise a parsed SymOp back to CIF-style "x+1/2,-y,z" strings.
    _formatOp(op) {
        const names = ['x', 'y', 'z'];
        const parts = [];
        for (let r = 0; r < 3; r++) {
            let s = '';
            for (let c = 0; c < 3; c++) {
                const v = op.m[r * 3 + c];
                if (Math.abs(v) < 1e-9) continue;
                s += (v < 0 ? '-' : (s ? '+' : '')) + this._fmtCoef(Math.abs(v)) + names[c];
            }
            const cv = op.c[r];
            if (Math.abs(cv) > 1e-9) {
                s += (cv < 0 ? '-' : (s ? '+' : '')) + this._fmtCoef(Math.abs(cv));
            }
            parts.push(s || '0');
        }
        return parts.join(',');
    }

    _fmtCoef(v) {
        // Prefer nice fractions (1/2, 1/3, 1/4, 2/3, 3/4...).
        for (const den of [2, 3, 4, 6, 8]) {
            const num = v * den;
            if (Math.abs(num - Math.round(num)) < 1e-6 && Math.round(num) !== den) {
                const n = Math.round(num);
                return n === 1 ? `1/${den}` : `${n}/${den}`;
            }
        }
        return v === 1 ? '' : String(v);
    }

    _parseAtom(line, cartToFrac, het = false) {
        const name = line.substring(12, 16).trim();
        const altLoc = line.charAt(16);
        if (altLoc !== ' ' && altLoc !== 'A' && altLoc !== '1') return;

        const serial = parseInt(line.substring(6, 11), 10);
        const x = parseFloat(line.substring(30, 38));
        const y = parseFloat(line.substring(38, 46));
        const z = parseFloat(line.substring(46, 54));
        const occ = parseFloat(line.substring(54, 60)) || 1.0;
        const b = parseFloat(line.substring(60, 66)) || 0.0;

        let element = line.substring(76, 78).trim();
        if (!element) {
            element = name.replace(/[0-9]/g, '');
            if (element.length > 2) element = element.substring(0, 2);
            element = element ? element[0].toUpperCase() + element.slice(1).toLowerCase() : 'X';
        }

        let fx = x, fy = y, fz = z;
        if (cartToFrac) {
            const f = cartToFrac(x, y, z);
            fx = f.x; fy = f.y; fz = f.z;
        }

        this.data.totalAtoms++;
        this.data.atoms.push({
            label: name,
            element,
            x: fx, y: fy, z: fz,
            occupancy: occ,
            b,
            uiso: b / (8 * Math.PI * Math.PI),
            serial,
            // Residue identity — needed by the ribbon (cartoon)
            // representation to trace the backbone chain by chain.
            resName: line.substring(17, 21).trim(),
            chain: line.charAt(21).trim(),
            resSeq: parseInt(line.substring(22, 26), 10) || 0,
            ss: 'c',   // secondary structure: h helix / e strand / c coil
            // HETATM record: ligand / ion / solvent residue. The cartoon
            // representation draws these as ball & stick on top of the ribbon
            // (see SceneBuilder / ThreeViewer `showLigands`).
            het,
        });
    }

    // HELIX / SHEET records carry the deposited secondary structure as
    // residue ranges, but with different column layouts (1-based, as
    // written by the RCSB):
    //   HELIX: initChainID 20, initSeqNum 22-25, endChainID 32, endSeqNum 34-37
    //   SHEET: initChainID 14, initSeqNum 23-26, endChainID 33, endSeqNum 34-37
    // Reading SHEET with the HELIX columns yields a NaN sequence number and
    // silently drops every strand, so the two layouts must not be shared.
    _parseSsRecord(line, ranges, isSheet) {
        const c1 = line.charAt(isSheet ? 13 : 19).trim();
        const c2 = line.charAt(isSheet ? 32 : 31).trim();
        const s1 = parseInt(line.substring(isSheet ? 22 : 21, isSheet ? 26 : 25), 10);
        const e1 = parseInt(line.substring(33, 37), 10);
        if (!Number.isFinite(s1) || !Number.isFinite(e1)) return;
        ranges.push({ c1: c1 || null, c2: c2 || null, s1, e1 });
    }

    _parseAnisou(line, map) {
        const serial = parseInt(line.substring(6, 11), 10);
        // Standard ANISOU layout: U11 31-38, U22 39-46, U33 47-54,
        // U12 55-60, U13 61-66, U23 67-72 (all 10^-4 Å²).
        const u = [
            parseFloat(line.substring(30, 38)), // U11
            parseFloat(line.substring(38, 46)), // U22
            parseFloat(line.substring(46, 54)), // U33
            parseFloat(line.substring(54, 60)), // U12
            parseFloat(line.substring(60, 66)), // U13
            parseFloat(line.substring(66, 72)), // U23
        ];
        if (u.every(v => v === v)) {
            map.set(serial, u.map(v => v * 1e-4)); // 10^-4 Å² -> Å²
        }
    }

    // Build a Cartesian (PDB orthogonal frame) -> fractional function.
    _makeCartToFrac(cell) {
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

        return (X, Y, Z) => {
            const z = Z / m33;
            const y = (Y - m23 * z) / m22;
            const x = (X - m12 * y - m13 * z) / m11;
            return { x, y, z };
        };
    }
}
