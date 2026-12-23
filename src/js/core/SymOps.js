// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Symmetry operation parsing and application.
//
// Handles the full range of CIF/H-M symmetry notation:
//   "x,y,z"  "-x+1/2,y+1/2,-z"  "1/2-x, -y, z+1/2"  "-y+1/4,x+3/4,z"
// Each operation becomes a 3x3 matrix + translation vector so it can be
// applied to thousands of atoms with plain arithmetic.

import { SpaceGroupsData } from './SpaceGroups.js';

// Parse one component like "x", "-y", "z+1/2", "-x+1/2", "1/2-x", "-1/2+y".
// Returns { m: [mx,my,mz], c } or null on failure.
function parseComponent(term) {
    term = term.trim().toLowerCase().replace(/\s+/g, '');
    if (term === '' || term === '0') return { m: [0, 0, 0], c: 0 };

    let m = [0, 0, 0];
    let c = 0;
    let i = 0;
    const n = term.length;
    let sawAnything = false;

    while (i < n) {
        const ch = term[i];

        if (ch === '+' || ch === '-') {
            const sign = ch === '-' ? -1 : 1;
            i++;
            // numeric constant (possibly a fraction) or a variable
            const varMatch = term[i] && 'xyz'.includes(term[i]);
            if (varMatch) {
                const v = 'xyz'.indexOf(term[i]);
                m[v] += sign;
                i++;
                // optional "/den" after the variable, e.g. "x/2"
                if (term[i] === '/') {
                    i++;
                    let d = '';
                    while (i < n && /\d/.test(term[i])) d += term[i++];
                    if (d) { const f = sign / parseFloat(d); m[v] = f; }
                }
                sawAnything = true;
            } else {
                let num = '';
                while (i < n && /[\d.]/.test(term[i])) num += term[i++];
                if (term[i] === '/') {
                    i++;
                    let den = '';
                    while (i < n && /\d/.test(term[i])) den += term[i++];
                    c += sign * parseFloat(num || '1') / parseFloat(den);
                } else {
                    c += sign * parseFloat(num || '0');
                }
                sawAnything = true;
            }
        } else if ('xyz'.includes(ch)) {
            m['xyz'.indexOf(ch)] += 1;
            i++;
            if (term[i] === '/') {
                i++;
                let d = '';
                while (i < n && /\d/.test(term[i])) d += term[i++];
                if (d) m['xyz'.indexOf(ch)] = 1 / parseFloat(d);
            }
            sawAnything = true;
        } else if (/[\d.]/.test(ch)) {
            // leading constant, e.g. "0.5x" handled below via variable pass
            let num = '';
            while (i < n && /[\d.]/.test(term[i])) num += term[i++];
            if (term[i] === '/') {
                i++;
                let den = '';
                while (i < n && /\d/.test(term[i])) den += term[i++];
                num = String(parseFloat(num || '1') / parseFloat(den));
            }
            // coefficient applies to the variable that follows (if any)
            if (i < n && 'xyz'.includes(term[i])) {
                m['xyz'.indexOf(term[i])] += parseFloat(num);
                i++;
            } else {
                c += parseFloat(num);
            }
            sawAnything = true;
        } else {
            return null; // unparseable character
        }
    }

    return sawAnything ? { m, c } : null;
}

export class SymOp {
    // m: flat 3x3 row-major [mx,my,mz, nx,ny,nz, px,py,pz], c: [cx,cy,cz]
    constructor(m, c) {
        this.m = m;
        this.c = c;
    }

    static parse(opString) {
        if (!opString) return null;
        const parts = String(opString).split(',');
        if (parts.length !== 3) return null;

        const parsed = [];
        for (const p of parts) {
            const r = parseComponent(p);
            if (!r) return null;
            parsed.push(r);
        }

        // Row i = coefficients of (x,y,z) in output component i.
        const m = [
            parsed[0].m[0], parsed[1].m[0], parsed[2].m[0],
            parsed[0].m[1], parsed[1].m[1], parsed[2].m[1],
            parsed[0].m[2], parsed[1].m[2], parsed[2].m[2],
        ];
        const c = [parsed[0].c, parsed[1].c, parsed[2].c];
        return new SymOp(m, c);
    }

    // Apply to fractional coordinates, returns [x, y, z].
    apply(x, y, z) {
        const m = this.m;
        return [
            m[0] * x + m[1] * y + m[2] * z + this.c[0],
            m[3] * x + m[4] * y + m[5] * z + this.c[1],
            m[6] * x + m[7] * y + m[8] * z + this.c[2],
        ];
    }

    isIdentity() {
        const m = this.m;
        const eps = 1e-9;
        const ident = [1, 0, 0, 0, 1, 0, 0, 0, 1];
        for (let i = 0; i < 9; i++) {
            if (Math.abs(m[i] - ident[i]) > eps) return false;
        }
        return this.c.every(v => Math.abs(v) < eps || Math.abs(v - Math.round(v)) < eps);
    }
}

// Parse a list of CIF symmetry strings; silently skips unparseable entries.
export function parseSymOps(strings) {
    const ops = [];
    for (const s of strings || []) {
        const op = SymOp.parse(s);
        if (op) ops.push(op);
    }
    return ops;
}

// Look up symmetry operations for a space-group name (H-M or short symbol).
// Returns an array of SymOp, or null when the group is unknown.
export function spaceGroupOps(name) {
    if (!name) return null;
    const clean = String(name).replace(/\s+/g, ' ').trim();
    const noSpace = clean.replace(/\s+/g, '');
    const found = SpaceGroupsData.find(sg =>
        sg.hm === clean || sg.hs === clean ||
        sg.hm.replace(/\s+/g, '') === noSpace || sg.hs.replace(/\s+/g, '') === noSpace);
    return found ? parseSymOps(found.s) : null;
}
