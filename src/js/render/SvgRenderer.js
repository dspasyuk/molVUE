// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// SvgRenderer: serialises a SceneBuilder scene to a standalone, publication-
// quality SVG document. No dependencies; the output opens in browsers,
// Inkscape, Illustrator and vector graphics software alike.
//
// Visual model:
//   - spheres are circles filled with a per-element radial gradient
//     (highlight offset up-left) for a soft 3-D look
//   - bonds are split-colour round-capped line halves
//   - distant atoms are darkened by a translucent overlay (depth cue)
//   - labels use a white halo (paint-order: stroke) for legibility

import { shadeColor, litColor } from '../core/ElementData.js';

const esc = (s) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const n = (v) => {
    // Trim floating point noise; keep 2 decimals max.
    const r = Math.round(v * 100) / 100;
    return Object.is(r, -0) ? 0 : r;
};

export class SvgRenderer {
    /**
     * @param {Object} scene output of SceneBuilder.build()
     * @param {Object} options {width, height, title, font}
     * @returns {string} complete SVG document
     */
    static render(scene, options = {}) {
        const width = options.width ?? scene.width;
        const height = options.height ?? scene.height;
        const background = options.background ?? '#ffffff';
        // Depth cue fades distant spheres toward the background (fog-like,
        // matching the ribbon fade) rather than veiling them in black.
        const veil = (background && background !== 'none') ? background : '#000000';
        const font = options.labelFont ?? options.font ?? 'Helvetica, Arial, sans-serif';

        const parts = [];
        parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${options.title ? ` aria-label="${esc(options.title)}"` : ''}>`);

        // --- defs: one radial gradient per distinct sphere/ellipsoid colour ----
        const gradColors = new Map(); // colour -> id
        let gradIdx = 0;
        const defs = [];
        // Sphere shading comes from the same linear-space rig as the 3D view:
        // highlight / mid / terminator irradiances set the stops and the
        // highlight sits toward the projected key-light direction.
        const sl = scene.sphereLight || null;
        const gcx = sl ? n(sl.cx) : 0.35;
        const gcy = sl ? n(sl.cy) : 0.30;
        // Per-quad linear gradients carry the smooth (Gouraud-style) ribbon
        // shading computed by SceneBuilder; flat quads keep a plain fill.
        const polyGradId = new Map();
        let pgIdx = 0;
        for (const item of scene.items) {
            if (item.type !== 'poly' || !item.grad) continue;
            const id = `mv-pg-${pgIdx++}`;
            polyGradId.set(item, id);
            const g = item.grad;
            defs.push(
                `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
                `x1="${n(g.x1)}" y1="${n(g.y1)}" x2="${n(g.x2)}" y2="${n(g.y2)}">` +
                `<stop offset="0" stop-color="${g.c1}"/>` +
                `<stop offset="1" stop-color="${g.c2}"/>` +
                `</linearGradient>`);
        }
        for (const item of scene.items) {
            if ((item.type !== 'sphere' && item.type !== 'ellipse') || gradColors.has(item.color)) continue;
            const id = `mv-grad-${gradIdx++}`;
            gradColors.set(item.color, id);
            const light = sl ? litColor(item.color, sl.irrHi) : shadeColor(item.color, 0.75);
            const mid = sl ? litColor(item.color, sl.irrMid) : item.color;
            const dark = sl ? litColor(item.color, sl.irrLo) : shadeColor(item.color, -0.45);
            defs.push(
                `<radialGradient id="${id}" cx="${gcx}" cy="${gcy}" r="0.80">` +
                `<stop offset="0" stop-color="${light}"/>` +
                `<stop offset="0.5" stop-color="${mid}"/>` +
                `<stop offset="1" stop-color="${dark}"/>` +
                `</radialGradient>`);
        }
        if (defs.length) parts.push(`<defs>${defs.join('')}</defs>`);

        if (background && background !== 'none') {
            parts.push(`<rect width="${width}" height="${height}" fill="${background}"/>`);
        }

        // --- draw items (already depth-sorted, far to near) -------------------
        for (const item of scene.items) {
            switch (item.type) {
                case 'cellEdge':
                    parts.push(`<line x1="${n(item.x1)}" y1="${n(item.y1)}" x2="${n(item.x2)}" y2="${n(item.y2)}" stroke="${item.color}" stroke-width="${item.width}" stroke-linecap="round"/>`);
                    break;

                case 'ellipse': {
                    const deg = n(item.angle * 180 / Math.PI);
                    const stroke = item.outline
                        ? ` stroke="${item.outline}" stroke-width="0.9"` : '';
                    // Shaded shell: same radial gradient as spheres, so the
                    // SVG ellipsoids read as lit 3-D surfaces like the viewer.
                    const gid = gradColors.get(item.color);
                    const fill = gid ? `url(#${gid})` : item.color;
                    parts.push(`<ellipse cx="${n(item.x)}" cy="${n(item.y)}" rx="${n(item.rx)}" ry="${n(Math.max(item.ry, 0.1))}" fill="${fill}" fill-opacity="${item.opacity}"${stroke} transform="rotate(${deg} ${n(item.x)} ${n(item.y)})"/>`);
                    break;
                }

                case 'ring': {
                    // Projected ribbon ring of a thermal ellipsoid (WebXTL).
                    const pts = [];
                    for (let i = 0; i < item.pts.length; i += 2) {
                        pts.push(`${n(item.pts[i])},${n(item.pts[i + 1])}`);
                    }
                    parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${item.color || '#aaaaaa'}" stroke-width="${n(item.width ?? 1.1)}" stroke-linejoin="round"/>`);
                    break;
                }

                case 'stick': {
                    const dash = item.dashed
                        ? ` stroke-dasharray="${n(item.width * 2.2)} ${n(item.width * 1.8)}"` : '';
                    parts.push(`<line x1="${n(item.x1)}" y1="${n(item.y1)}" x2="${n(item.x2)}" y2="${n(item.y2)}" stroke="${item.color}" stroke-width="${n(item.width)}" stroke-linecap="round"${dash}/>`);
                    break;
                }

                case 'poly': {
                    // Filled cartoon-ribbon quad. Smooth shading arrives as a
                    // per-quad linear gradient (Gouraud-style); the same-colour
                    // hairline stroke hides seams between adjacent quads.
                    const pts = [];
                    for (let i = 0; i < item.pts.length; i += 2) {
                        pts.push(`${n(item.pts[i])},${n(item.pts[i + 1])}`);
                    }
                    const gid = polyGradId.get(item);
                    const fill = gid ? `url(#${gid})` : item.color;
                    parts.push(`<polygon points="${pts.join(' ')}" fill="${fill}" stroke="${item.color}" stroke-width="0.5" stroke-linejoin="round"/>`);
                    break;
                }

                case 'sphere': {
                    const gid = gradColors.get(item.color);
                    const outline = item.outline
                        ? ` stroke="${item.outline}" stroke-width="${n(Math.max(0.5, item.r * 0.06))}"` : '';
                    parts.push(`<circle cx="${n(item.x)}" cy="${n(item.y)}" r="${n(item.r)}" fill="url(#${gid})"${outline}/>`);
                    if (item.shade > 0.02) {
                        parts.push(`<circle cx="${n(item.x)}" cy="${n(item.y)}" r="${n(item.r)}" fill="${veil}" opacity="${n(item.shade)}"/>`);
                    }
                    break;
                }
            }
        }

        // --- leader lines: displaced labels tied back to their atoms ----------
        if (scene.leaders && scene.leaders.length) {
            for (const s of scene.leaders) {
                parts.push(`<line x1="${n(s.x1)}" y1="${n(s.y1)}" x2="${n(s.x2)}" y2="${n(s.y2)}" stroke="${esc(s.color)}" stroke-width="${n(s.width)}" stroke-linecap="round"/>`);
            }
        }

        // --- labels (top layer) ------------------------------------------------
        if (scene.labels && scene.labels.length) {
            // White halo (paint-order: stroke) so labels stay legible over
            // dark atoms; width proportional to the font size.
            const labelSize = options.labelSize ?? 20;
            parts.push(`<g font-family="${esc(font)}" font-size="${labelSize}" font-weight="700" text-anchor="middle" paint-order="stroke" stroke="#ffffff" stroke-width="${n(labelSize * 0.28)}" stroke-linejoin="round" fill="${esc(options.labelColor ?? '#000000')}">`);
            for (const lab of scene.labels) {
                parts.push(`<text x="${n(lab.x)}" y="${n(lab.y + lab.size * 0.35)}">${esc(lab.text)}</text>`);
            }
            parts.push('</g>');
        }

        parts.push('</svg>');
        return parts.join('\n');
    }
}
