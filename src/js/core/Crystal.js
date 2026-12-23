// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Crystal lattice maths: unit cell, fractional <-> Cartesian transforms,
// cell geometry. Pure JS, no dependencies.
//
// Convention (same as WebXTL / standard crystallography):
//   a || x, b in the xy-plane, c tilted by beta/gamma.
//   X = a*x + b*cos(gamma)*y + c*cos(beta)*z
//   Y =            b*sin(gamma)*y + c*(cos(alpha)-cos(beta)cos(gamma))/sin(gamma)*z
//   Z =                                   V/(a*b*sin(gamma)) * z

const DEG = Math.PI / 180;

export class Crystal {
    constructor(cell) {
        this.a = cell.a;
        this.b = cell.b;
        this.c = cell.c;
        this.alpha = cell.alpha;
        this.beta = cell.beta;
        this.gamma = cell.gamma;
        this._buildMatrix();
    }

    _buildMatrix() {
        const { a, b, c } = this;
        const ca = Math.cos(this.alpha * DEG);
        const cb = Math.cos(this.beta * DEG);
        const cg = Math.cos(this.gamma * DEG);
        const sg = Math.sin(this.gamma * DEG);

        // Fractional -> Cartesian (rows = cell vectors in the Cartesian frame).
        this.m11 = a;      this.m12 = b * cg;  this.m13 = c * cb;
        this.m22 = b * sg; this.m23 = c * (ca - cb * cg) / sg;
        this.m33 = a * b * c * Math.sqrt(Math.max(0, 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg)) / (a * b * sg);

        this.volume = a * b * sg * this.m33;

        // Cartesian -> fractional: invert the upper-triangular matrix.
        const d1 = 1 / this.m11;
        const d2 = 1 / this.m22;
        const d3 = 1 / this.m33;
        this.i11 = d1;
        this.i12 = -this.m12 * d1 * d2;
        this.i13 = -this.m13 * d1 * d3 + this.m12 * this.m23 * d1 * d2 * d3;
        this.i22 = d2;
        this.i23 = -this.m23 * d2 * d3;
        this.i33 = d3;
    }

    // Fractional (x,y,z) -> Cartesian [X,Y,Z] (Å).
    fracToCart(x, y, z) {
        return [
            this.m11 * x + this.m12 * y + this.m13 * z,
            this.m22 * y + this.m23 * z,
            this.m33 * z,
        ];
    }

    // Cartesian (X,Y,Z) -> fractional {x,y,z}.
    cartToFrac(X, Y, Z) {
        return {
            x: this.i11 * X + this.i12 * Y + this.i13 * Z,
            y: this.i22 * Y + this.i23 * Z,
            z: this.i33 * Z,
        };
    }

    // Lattice vector for integer translation (i, j, k), in Å.
    latticeVector(i, j, k) {
        return this.fracToCart(i, j, k);
    }

    // The 8 corners of the unit cell (fractional).
    corners() {
        const out = [];
        for (let i = 0; i < 2; i++)
            for (let j = 0; j < 2; j++)
                for (let k = 0; k < 2; k++)
                    out.push([i, j, k]);
        return out;
    }

    // The 12 cell edges as fractional endpoint pairs.
    cellEdges() {
        const E = [];
        // edges along a
        for (const [j, k] of [[0, 0], [1, 0], [0, 1], [1, 1]])
            E.push([[0, j, k], [1, j, k]]);
        // edges along b
        for (const [i, k] of [[0, 0], [1, 0], [0, 1], [1, 1]])
            E.push([[i, 0, k], [i, 1, k]]);
        // edges along c
        for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]])
            E.push([[i, j, 0], [i, j, 1]]);
        return E;
    }

    static isValidCell(cell) {
        if (!cell) return false;
        const lens = [cell.a, cell.b, cell.c].every(v => Number.isFinite(v) && v > 0);
        const angs = [cell.alpha, cell.beta, cell.gamma].every(v => Number.isFinite(v) && v > 0 && v < 180);
        // Dummy 1x1x1 cells from cryo-EM entries are not real cells.
        const dummy = Math.abs(cell.a - 1) < 1e-3 && Math.abs(cell.b - 1) < 1e-3 && Math.abs(cell.c - 1) < 1e-3;
        return lens && angs && !dummy;
    }
}
