// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Orthographic camera for crystal-figure projection.
//
// Angles: azimuth rotates around the vertical (Cartesian Z) axis, elevation
// raises the camera above the XY plane. The projection is orthographic —
// the convention for publication-quality crystal drawings (Mercury,
// Diamond) — with a per-point depth value used for painter's-algorithm
// sorting and depth shading.

const DEG = Math.PI / 180;

// Tiny vector helpers (this module stays dependency-free).
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
function normalize(a) {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
}

export class Camera {
    constructor({ azimuth = 25, elevation = 20 } = {}) {
        this.azimuth = azimuth;   // degrees
        this.elevation = elevation; // degrees, -90..90
        this._updateBasis();
    }

    setAngles(azimuth, elevation) {
        if (azimuth !== undefined) this.azimuth = azimuth;
        if (elevation !== undefined) {
            this.elevation = Math.max(-89.9, Math.min(89.9, elevation));
        }
        this._updateBasis();
    }

    rotateBy(dAz, dEl) {
        this.setAngles(this.azimuth + dAz, this.elevation + dEl);
    }

    /**
     * Set the orientation directly from an orthonormal basis, e.g. the one
     * reported by ThreeViewer.getViewBasis(): `right`/`up` are the screen
     * axes, `view` points from the model toward the camera (right-handed:
     * right × up = view). Unlike azimuth/elevation this can express ANY
     * orientation, including the roll a trackball rotation produces, so the
     * SVG export can mirror the WebGL viewer exactly (WYSIWYG).
     *
     * The vectors are normalised and re-orthogonalised for floating-point
     * safety; azimuth/elevation are re-derived from `view` (the roll is
     * dropped there — those fields only feed setAngles/rotateBy).
     */
    setBasis(right, up, view) {
        const v = normalize(view);
        // Gram–Schmidt: right ⊥ view, then up closes the right-handed basis.
        const d = dot(right, v);
        const r = normalize([right[0] - v[0] * d, right[1] - v[1] * d, right[2] - v[2] * d]);
        const u = cross(v, r);
        this.view = v;
        this.right = r;
        this.up = u;
        this.elevation = Math.asin(Math.max(-1, Math.min(1, v[2]))) / DEG;
        this.azimuth = Math.atan2(v[1], v[0]) / DEG;
        return this;
    }

    _updateBasis() {
        const a = this.azimuth * DEG;
        const e = this.elevation * DEG;
        const ca = Math.cos(a), sa = Math.sin(a);
        const ce = Math.cos(e), se = Math.sin(e);

        // View direction: from origin toward the camera.
        this.view = [ce * ca, ce * sa, se];
        // Screen right (horizontal).
        this.right = [-sa, ca, 0];
        // Screen up.
        this.up = [-se * ca, -se * sa, ce];
    }

    // Project a Cartesian point (Å) to un-scaled screen coords + depth.
    // sx, sy grow to the right / downward (SVG convention); depth grows
    // away from the camera (painter's algorithm: draw largest depth first).
    project(x, y, z) {
        const r = this.right, u = this.up, v = this.view;
        return {
            sx: x * r[0] + y * r[1] + z * r[2],
            sy: -(x * u[0] + y * u[1] + z * u[2]),
            depth: -(x * v[0] + y * v[1] + z * v[2]),
        };
    }

    // Project a direction vector (no translation), e.g. cell axes.
    projectDir(x, y, z) {
        const r = this.right, u = this.up;
        return { sx: x * r[0] + y * r[1] + z * r[2], sy: -(x * u[0] + y * u[1] + z * u[2]) };
    }
}
