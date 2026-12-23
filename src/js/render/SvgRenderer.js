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
//   - labels use a halo (paint-order: stroke) for legibility

import { shadeColor } from '../core/ElementData.js';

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
        const font = options.font ?? 'Helvetica, Arial, sans-serif';

        const parts = [];
        parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${options.title ? ` aria-label="${esc(options.title)}"` : ''}>`);

        // --- defs: one radial gradient per distinct sphere/ellipsoid colour ----
        const gradColors = new Map(); // colour -> id
        let gradIdx = 0;
        const defs = [];
        for (const item of scene.items) {
            if ((item.type !== 'sphere' && item.type !== 'ellipse') || gradColors.has(item.color)) continue;
            const id = `mv-grad-${gradIdx++}`;
            gradColors.set(item.color, id);
            const light = shadeColor(item.color, 0.75);
            const dark = shadeColor(item.color, -0.45);
            defs.push(
                `<radialGradient id="${id}" cx="0.35" cy="0.30" r="0.80">` +
                `<stop offset="0" stop-color="${light}"/>` +
                `<stop offset="0.5" stop-color="${item.color}"/>` +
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
                    parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${item.color || '#aaaaaa'}" stroke-width="1.1" stroke-linejoin="round"/>`);
                    break;
                }

                case 'stick': {
                    const dash = item.dashed
                        ? ` stroke-dasharray="${n(item.width * 2.2)} ${n(item.width * 1.8)}"` : '';
                    parts.push(`<line x1="${n(item.x1)}" y1="${n(item.y1)}" x2="${n(item.x2)}" y2="${n(item.y2)}" stroke="${item.color}" stroke-width="${n(item.width)}" stroke-linecap="round"${dash}/>`);
                    break;
                }

                case 'poly': {
                    // Filled cartoon-ribbon quad (pre-shaded fill). The
                    // same-colour hairline stroke hides seams between
                    // adjacent quads of the strip.
                    const pts = [];
                    for (let i = 0; i < item.pts.length; i += 2) {
                        pts.push(`${n(item.pts[i])},${n(item.pts[i + 1])}`);
                    }
                    parts.push(`<polygon points="${pts.join(' ')}" fill="${item.color}" stroke="${item.color}" stroke-width="0.5" stroke-linejoin="round"/>`);
                    break;
                }

                case 'sphere': {
                    const gid = gradColors.get(item.color);
                    const outline = item.outline
                        ? ` stroke="${item.outline}" stroke-width="${n(Math.max(0.5, item.r * 0.06))}"` : '';
                    parts.push(`<circle cx="${n(item.x)}" cy="${n(item.y)}" r="${n(item.r)}" fill="url(#${gid})"${outline}/>`);
                    if (item.shade > 0.02) {
                        parts.push(`<circle cx="${n(item.x)}" cy="${n(item.y)}" r="${n(item.r)}" fill="#000000" opacity="${n(item.shade)}"/>`);
                    }
                    break;
                }
            }
        }

        // --- labels (top layer, halo for legibility) ---------------------------
        if (scene.labels && scene.labels.length) {
            parts.push(`<g font-family="${esc(font)}" font-size="${options.labelSize ?? 11}" font-weight="700" text-anchor="middle" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round" fill="${esc(options.labelColor ?? '#000000')}">`);
            for (const lab of scene.labels) {
                parts.push(`<text x="${n(lab.x)}" y="${n(lab.y + lab.size * 0.35)}">${esc(lab.text)}</text>`);
            }
            parts.push('</g>');
        }

        // --- axis triad overlay --------------------------------------------------
        if (scene.overlay && scene.overlay.length) {
            parts.push(`<g stroke="#555555" stroke-width="1.6" stroke-linecap="round">`);
            for (const o of scene.overlay) {
                if (o.type === 'axisLine') {
                    parts.push(`<line x1="${n(o.x1)}" y1="${n(o.y1)}" x2="${n(o.x2)}" y2="${n(o.y2)}"/>`);
                }
            }
            parts.push('</g>');
            parts.push(`<g font-family="${esc(font)}" font-size="12" font-style="italic" fill="#555555" text-anchor="middle">`);
            for (const o of scene.overlay) {
                if (o.type === 'axisLabel') {
                    parts.push(`<text x="${n(o.x)}" y="${n(o.y)}">${esc(o.text)}</text>`);
                }
            }
            parts.push('</g>');
        }

        parts.push('</svg>');
        return parts.join('\n');
    }
}
