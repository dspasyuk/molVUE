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
