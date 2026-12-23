// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Shared math for thermal-ellipsoid rendering: exact 3x3 symmetric
// eigen-decomposition (used by both the WebGL viewer and the SVG pipeline)
// plus the χ²₃ probability scaling factor.

// χ²₃ 50%-probability radius factor: sqrt(chi2_3_cdf^-1(0.5)) / 1.2 …
// the 1.2 is the conventional ORTEP "1.2 × sqrt(U)" ellipsoid radius.
export const PROBABILITY_FACTOR = 1.538 / 1.2;

function _cross(u, v) {
    return [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ];
}

function _normalize(v) {
    const n = Math.hypot(v[0], v[1], v[2]);
    return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : [1, 0, 0];
}

// Remove the component along `u` and normalise (Gram-Schmidt cleanup).
function _ortho(v, u) {
    const d = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
    let w = [v[0] - d * u[0], v[1] - d * u[1], v[2] - d * u[2]];
    if (Math.hypot(w[0], w[1], w[2]) < 1e-9) {
        // degenerate: pick any vector perpendicular to u
        w = Math.abs(u[0]) < 0.9 ? _cross(u, [1, 0, 0]) : _cross(u, [0, 1, 0]);
    }
    return _normalize(w);
}

// --- 3x3 symmetric eigen-decomposition (exact, closed form) -------------------
//
// Trigonometric method: eigenvalues of a symmetric 3x3 matrix in closed form,
// eigenvectors from the null space of (A − λI). Robust and iteration-free —
// an earlier Jacobi implementation produced wrong eigenvalues (collapsed
// ellipsoids), so this is deliberately kept simple and explicit.
export function eigenSymmetric3x3(U) {
    // U: flat row-major [u11,u12,u13, u12,u22,u23, u13,u23,u33]
    const a00 = U[0], a11 = U[4], a22 = U[8];
    const a01 = U[1], a02 = U[2], a12 = U[5];

    if (Math.abs(a01) + Math.abs(a02) + Math.abs(a12) < 1e-15) {
        // already diagonal
        return { values: [a00, a11, a22], vectors: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
    }

    const tr = a00 + a11 + a22;
    const q = tr / 3;
    const p1 = a01 * a01 + a02 * a02 + a12 * a12;
    // p2 = tr(A'²) where A' = A − qI: the sum of squares of every entry of A'
    // (off-diagonals counted twice, since the matrix is symmetric).
    const p2 = (a00 - q) ** 2 + (a11 - q) ** 2 + (a22 - q) ** 2 + 2 * p1;
    if (p2 < 1e-30) {
        // A′ ≈ 0: A is q·I, every direction is an eigenvector.
        return { values: [a00, a11, a22], vectors: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
    }

    // det(A′) — the constant term of the depressed cubic below. A′ shares A's
    // off-diagonal entries, only the diagonal is shifted by −q.
    const d00 = a00 - q, d11 = a11 - q, d22 = a22 - q;
    const detAp = d00 * (d11 * d22 - a12 * a12)
                - a01 * (a01 * d22 - a12 * a02)
                + a02 * (a01 * a12 - d11 * a02);

    // The eigenvalues of A′ (which sum to zero) are the roots of the depressed
    // cubic  μ³ − (p2/2)·μ − det(A′) = 0.  With three real roots the
    // trigonometric solution is
    //     μ_k = 2·√(p2/6)·cos(φ − 2πk/3),   φ = acos(3√6·det(A′)/p2^{3/2}) / 3.
    // (An earlier version normalised by √(p2/2) and used acos(detB/2), which
    // over-stretched the axes by √3 and drove the smallest eigenvalue negative
    // for flat-ish tensors — the "pancake" ellipsoids.)
    const amplitude = 2 * Math.sqrt(p2 / 6);
    const arg = 3 * Math.sqrt(6) * detAp / (p2 * Math.sqrt(p2));
    const phi = Math.acos(Math.max(-1, Math.min(1, arg))) / 3;

    const e1 = q + amplitude * Math.cos(phi);
    const e3 = q + amplitude * Math.cos(phi + 2 * Math.PI / 3);
    const e2 = 3 * q - e1 - e3;   // trace preservation

    // Null space of (A − λI): cross product of the two largest-magnitude rows.
    const vecFor = (e) => {
        const m = [a00 - e, a01, a02, a01, a11 - e, a12, a02, a12, a22 - e];
        let best = 0, bestNorm = -1;
        for (let i = 0; i < 3; i++) {
            const n = m[i * 3] ** 2 + m[i * 3 + 1] ** 2 + m[i * 3 + 2] ** 2;
            if (n > bestNorm) { bestNorm = n; best = i; }
        }
        const row = (i) => [m[i * 3], m[i * 3 + 1], m[i * 3 + 2]];
        const r0 = row(best);
        const others = [0, 1, 2].filter(i => i !== best).map(row);
        const c1 = _cross(r0, others[0]);
        const c2 = _cross(r0, others[1]);
        return _normalize(Math.hypot(...c1) >= Math.hypot(...c2) ? c1 : c2);
    };

    let v1 = vecFor(e1);
    let v2 = _ortho(vecFor(e2), v1);
    let v3 = _ortho(vecFor(e3), v1);
    v3 = _ortho(v3, v2);

    // Right-handed basis (negative determinant would mirror the ellipsoid).
    const det = v1[0] * (v2[1] * v3[2] - v2[2] * v3[1])
              - v1[1] * (v2[0] * v3[2] - v2[2] * v3[0])
              + v1[2] * (v2[0] * v3[1] - v2[1] * v3[0]);
    if (det < 0) v3 = [-v3[0], -v3[1], -v3[2]];

    return { values: [e1, e2, e3], vectors: [v1, v2, v3] };
}