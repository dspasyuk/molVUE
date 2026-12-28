// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// VideoExport: loop-animation export for molVUE. Records one full 360°
// turntable spin of the ThreeViewer as either
//
//   WebM — real-time capture: canvas.captureStream() + MediaRecorder while
//          the viewer's live spin runs. The spin is wall-clock driven, so the
//          loop lasts exactly `durationSec` no matter what frame rate the
//          GPU manages.
//   GIF  — frame-accurate offline capture: the spin angle is stepped in exact
//          2π/N increments (viewer.beginSpinCapture/setSpinAngle), each frame
//          is rendered, downscaled and encoded with gifenc. The loop is
//          seamless by construction — frame i covers [i·2π/N, (i+1)·2π/N),
//          so the last frame sits one step short of the first frame's pose.
//
// The GIF assembly (GifWriter) is pure JS — no DOM — and is unit-tested in
// tests/gif-encode-test.js.

// Import the ESM dist file explicitly: gifenc has no "exports" field, so
// Node would resolve "main" (a CJS bundle whose named exports it cannot
// detect) while bundlers resolve "module" (this ESM build). The explicit
// path works identically in both.
import { GIFEncoder, quantize, applyPalette } from 'gifenc/dist/gifenc.esm.js';

const TWO_PI = Math.PI * 2;

// --- WebM (MediaRecorder) ------------------------------------------------------

const WEBM_CANDIDATES = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
];

/** Best supported WebM MIME type, or null if MediaRecorder is unavailable. */
export function pickVideoMime() {
    if (typeof MediaRecorder === 'undefined') return null;
    for (const mime of WEBM_CANDIDATES) {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return null;
}

/** True when WebM recording (captureStream + MediaRecorder) is available. */
export function videoExportSupported() {
    return !!pickVideoMime() &&
        typeof HTMLCanvasElement !== 'undefined' &&
        typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

/**
 * Record one full 360° spin of the viewer as a WebM blob.
 *
 * The viewer's live spin is started here (angle 0 = current pose) and stopped
 * when the recorder stops, so the model ends the recording back at its
 * starting orientation — the file loops seamlessly.
 *
 * @param {import('../viewer/ThreeViewer.js').ThreeViewer} viewer
 * @param {Object} opts
 * @param {number} opts.durationSec  length of one full turn (loop length)
 * @param {'x'|'y'|'z'} [opts.axis]
 * @param {number} [opts.direction]  +1 forward, -1 reverse
 * @param {number} [opts.fps=60]     capture frame rate
 * @param {number} [opts.bitrate=12e6]  video bits per second
 * @param {(p:number)=>void} [onProgress]  0..1 while recording
 * @returns {Promise<Blob>}
 */
export function recordWebM(viewer, opts = {}, onProgress = () => {}) {
    return new Promise((resolve, reject) => {
        const mime = pickVideoMime();
        if (!mime) {
            reject(new Error('WebM recording is not supported in this browser'));
            return;
        }
        const canvas = viewer.renderer.domElement;
        if (typeof canvas.captureStream !== 'function') {
            reject(new Error('canvas.captureStream() is not available'));
            return;
        }
        const duration = Math.max(0.5, opts.durationSec || 6);

        let stream;
        try {
            stream = canvas.captureStream(opts.fps || 60);
        } catch (err) {
            reject(err);
            return;
        }

        let rec;
        try {
            rec = new MediaRecorder(stream, {
                mimeType: mime,
                videoBitsPerSecond: opts.bitrate || 12_000_000,
            });
        } catch (err) {
            stream.getTracks().forEach((t) => t.stop());
            reject(err);
            return;
        }

        const chunks = [];
        let settled = false;
        const cleanup = () => {
            clearInterval(timer);
            viewer.stopSpin();
            stream.getTracks().forEach((t) => t.stop());
        };

        rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onerror = (e) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(e.error || new Error('MediaRecorder error'));
        };
        rec.onstop = () => {
            if (settled) return;
            settled = true;
            cleanup();
            onProgress(1);
            const blob = new Blob(chunks, { type: mime });
            if (!blob.size) reject(new Error('Recorder produced no data'));
            else resolve(blob);
        };

        const t0 = performance.now();
        const timer = setInterval(() => {
            onProgress(Math.min(1, (performance.now() - t0) / (duration * 1000)));
        }, 100);

        // Spin exactly one full loop in real time; record a beat past the end
        // so the final frame reaches ~360°.
        viewer.startSpin({
            axis: opts.axis,
            speed: 360 / duration,
            direction: opts.direction,
        });
        rec.start(250);   // timeslice: data arrives incrementally, not just at stop
        setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); },
            duration * 1000 + 120);
    });
}

// --- Animated GIF (gifenc) -------------------------------------------------------

/**
 * Pure GIF assembly: N same-size RGBA frames → GIF bytes. No DOM required.
 * Each frame gets its own quantized palette (best quality for molecular
 * renders, whose colours shift as the structure rotates); `repeat: 0` makes
 * the animation loop forever.
 */
export class GifWriter {
    /**
     * @param {number} width   frame width in pixels
     * @param {number} height  frame height in pixels
     * @param {number} [delayCs=4]  per-frame delay in centiseconds — the GIF
     *        format stores delays in 1/100 s steps (4 cs = 25 fps)
     */
    constructor(width, height, delayCs = 4) {
        this.width = width;
        this.height = height;
        this.delayCs = delayCs;
        this.delay = delayCs * 10;
        this.gif = GIFEncoder();
        this.frames = 0;
    }

    /**
     * Encode one frame.
     * @param {Uint8ClampedArray|Uint8Array} rgba  width·height·4 pixel data
     */
    addFrame(rgba) {
        const palette = quantize(rgba, 256);
        const index = applyPalette(rgba, palette);
        this.gif.writeFrame(index, this.width, this.height, {
            palette, delay: this.delay, repeat: 0,
        });
        this.frames++;
        return this;
    }

    /** Finish the stream and return the GIF bytes. */
    finish() {
        this.gif.finish();
        return this.gif.bytes();
    }
}

// --- shared frame-accurate spin capture ----------------------------------------

// Output size: requested width, height from the viewer aspect ratio, capped
// by the GPU's renderbuffer / texture limits.
function resolveSize(viewer, requestedWidth) {
    const cw = viewer.container.clientWidth || 16;
    const ch = viewer.container.clientHeight || 9;
    let width = Math.max(64, Math.round(requestedWidth || 1024));
    let height = Math.max(64, Math.round(width * ch / cw));
    const gl = viewer.renderer.getContext();
    const maxDim = Math.min(
        gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096,
        gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);
    const cap = Math.min(1, maxDim / Math.max(width, height));
    return { width: Math.round(width * cap), height: Math.round(height * cap) };
}

/**
 * Step one full 360° spin in exact 2π/n increments, rendering each frame into
 * a private 2D canvas at the target resolution (the drawing buffer is
 * enlarged while the CSS size stays put — true high-res geometry, no upscale
 * blur). The per-frame callback receives (ctx, canvas, i) and may read pixels
 * (GIF) or encode the canvas to PNG (APNG). The loop is seamless by
 * construction: frame i covers [i·2π/n, (i+1)·2π/n), so the last frame stops
 * one step short of the first frame's pose.
 */
async function renderSpinFrames(viewer, { axis, direction, width, height, n },
                                perFrame, onProgress) {
    const cw = viewer.container.clientWidth || 16;
    const ch = viewer.container.clientHeight || 9;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const src = viewer.renderer.domElement;
    const dir = (direction || 1) < 0 ? -1 : 1;
    viewer.beginSpinCapture(axis, dir);
    const pr = viewer.renderer.getPixelRatio();
    viewer.renderer.setPixelRatio(1);
    viewer.renderer.setSize(width, height, false);
    try {
        for (let i = 0; i < n; i++) {
            viewer.setSpinAngle(TWO_PI * dir * (i / n));
            viewer.renderFrame();
            ctx.drawImage(src, 0, 0);
            await perFrame(ctx, canvas, i);
            onProgress((i + 1) / n);
            // Yield between frames so the UI stays responsive while the
            // (comparatively slow) encode runs.
            await new Promise((r) => setTimeout(r, 0));
        }
    } finally {
        // Restore the on-screen size before anything can observe it.
        viewer.renderer.setPixelRatio(pr);
        viewer.renderer.setSize(cw, ch);
        viewer.endSpinCapture();
        viewer.renderFrame();
    }
}

/**
 * Render one full 360° spin frame-by-frame and encode an animated GIF.
 *
 * Unlike the real-time WebM path this is frame-accurate: the spin angle is
 * stepped in exact 2π/N increments and every frame is rendered + encoded, so
 * the result is independent of the display refresh rate and the loop has no
 * duplicated seam frame.
 *
 * @param {import('../viewer/ThreeViewer.js').ThreeViewer} viewer
 * @param {Object} opts
 * @param {number} [opts.durationSec=6]  loop length in seconds
 * @param {number} [opts.fps=25]         target playback frame rate
 * @param {number} [opts.width=1024]     output width px (height follows aspect)
 * @param {'x'|'y'|'z'} [opts.axis='y']
 * @param {number} [opts.direction=1]    +1 forward, -1 reverse
 * @param {(p:number)=>void} [onProgress]  0..1 while encoding
 * @returns {Promise<{ blob: Blob, frames: number, width: number, height: number, fps: number }>}
 */
export async function recordGif(viewer, opts = {}, onProgress = () => {}) {
    const duration = Math.max(0.5, opts.durationSec || 6);
    const fps = Math.max(1, opts.fps || 25);
    // GIF frame delays are stored in centiseconds (1/100 s), so an arbitrary
    // fps is not representable (15 fps → 66.7 ms → 7 cs → 14.3 fps). Snap to
    // the nearest representable delay and derive the frame count from it: the
    // loop then plays back in exactly `duration` seconds at the closest fps
    // the format allows (a 30 fps request plays at 33.3 fps / 3 cs), with the
    // smallest angular step per frame — no choppiness, no speed drift.
    const delayCs = Math.max(2, Math.round(100 / fps));   // 2 cs = 50 fps ceiling
    const effFps = 100 / delayCs;
    const n = Math.max(2, Math.round(duration * effFps));
    const { width, height } = resolveSize(viewer, opts.width);

    const writer = new GifWriter(width, height, delayCs);
    await renderSpinFrames(viewer,
        { axis: opts.axis, direction: opts.direction, width, height, n },
        (ctx) => writer.addFrame(ctx.getImageData(0, 0, width, height).data),
        onProgress);
    const bytes = writer.finish();
    return {
        blob: new Blob([bytes], { type: 'image/gif' }),
        frames: n, width, height, fps: effFps,
    };
}
// --- Animated PNG (APNG) ---------------------------------------------------------
// Lossless, true-colour single-file animation — the high-quality alternative
// to GIF (no 256-colour palette, no centisecond frame-delay snapping, alpha
// preserved). Each frame is PNG-encoded by the browser itself (canvas.toBlob:
// optimal filters + deflate, far better than anything we'd hand-roll), then
// the frames are spliced into an APNG container: IHDR + acTL, then per frame
// an fcTL control chunk followed by the frame's pixel data (IDAT for the
// first frame, fdAT — a sequence-numbered IDAT — for the rest), then IEND.
//
// Sequence numbers are shared by fcTL and fdAT in order of appearance,
// starting at 0; IDAT carries none. Full-frame opaque frames use
// dispose_op = NONE and blend_op = SOURCE.

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

// CRC-32 (reflected, poly 0xEDB88320) for PNG chunk checksums.
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[i] = c >>> 0;
    }
    return t;
})();

function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
        c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
}

const be32 = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const be16 = (n) => new Uint8Array([(n >>> 8) & 255, n & 255]);

function concatBytes(parts) {
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
}

/** length + type + data + crc32(type+data). */
function chunk(type, data) {
    const td = new Uint8Array(4 + data.length);
    for (let i = 0; i < 4; i++) td[i] = type.charCodeAt(i);
    td.set(data, 4);
    return concatBytes([be32(data.length), td, be32(crc32(td))]);
}

/** Pull the IHDR payload and the concatenated IDAT payload out of one PNG. */
function parsePng(bytes) {
    let o = PNG_SIG.length;
    let ihdr = null;
    const idat = [];
    while (o + 12 <= bytes.length) {
        const len = ((bytes[o] << 24 | bytes[o + 1] << 16 |
                      bytes[o + 2] << 8 | bytes[o + 3]) >>> 0);
        const type = String.fromCharCode(bytes[o + 4], bytes[o + 5],
                                         bytes[o + 6], bytes[o + 7]);
        const data = bytes.subarray(o + 8, o + 8 + len);
        if (type === 'IHDR') ihdr = data.slice();
        else if (type === 'IDAT') idat.push(data.slice());
        o += 12 + len;
    }
    if (!ihdr || !idat.length) throw new Error('frame is not a valid PNG');
    return { ihdr, idat: concatBytes(idat) };
}

/**
 * Pure APNG assembly: N browser-encoded single-frame PNGs → APNG bytes.
 * No DOM required beyond the frames themselves, so it is unit-testable.
 */
export class ApngWriter {
    /**
     * @param {number} width   frame width px
     * @param {number} height  frame height px
     * @param {number} [fps=25]  playback rate (stored as delay 1/fps s)
     */
    constructor(width, height, fps = 25) {
        this.width = width;
        this.height = height;
        this.delayNum = 1;
        this.delayDen = Math.max(1, Math.round(fps || 25));
        this.frames = [];
        this.ihdr = null;
    }

    /**
     * Append one frame.
     * @param {Blob|Uint8Array} png  a single-frame PNG of the frame size
     */
    async addFrame(png) {
        const bytes = png instanceof Uint8Array
            ? png : new Uint8Array(await png.arrayBuffer());
        const { ihdr, idat } = parsePng(bytes);
        if (!this.ihdr) this.ihdr = ihdr;
        this.frames.push(idat);
        return this;
    }

    /** Finish and return the APNG bytes. */
    finish() {
        const n = this.frames.length;
        const parts = [
            PNG_SIG,
            chunk('IHDR', this.ihdr),
            chunk('acTL', concatBytes([be32(n), be32(0)])),   // loop forever
        ];
        let seq = 0;
        const fcTL = () => chunk('fcTL', concatBytes([
            be32(seq++), be32(this.width), be32(this.height),
            be32(0), be32(0),                                  // x/y offset
            be16(this.delayNum), be16(this.delayDen),
            new Uint8Array([0, 0]),                            // dispose, blend
        ]));
        for (let k = 0; k < n; k++) {
            parts.push(fcTL());
            if (k === 0) parts.push(chunk('IDAT', this.frames[0]));
            else parts.push(chunk('fdAT', concatBytes([be32(seq++), this.frames[k]])));
        }
        parts.push(chunk('IEND', new Uint8Array(0)));
        return concatBytes(parts);
    }
}

/**
 * Render one full 360° spin frame-by-frame and encode a lossless animated PNG.
 * Same frame-accurate offline capture as the GIF path (seamless loop, native
 * target resolution), but every frame keeps full 24-bit colour + alpha.
 *
 * @param {import('../viewer/ThreeViewer.js').ThreeViewer} viewer
 * @param {Object} opts
 * @param {number} [opts.durationSec=6]  loop length in seconds
 * @param {number} [opts.fps=25]         playback frame rate (exact, no snap)
 * @param {number} [opts.width=1024]     output width px (height follows aspect)
 * @param {'x'|'y'|'z'} [opts.axis='y']
 * @param {number} [opts.direction=1]    +1 forward, -1 reverse
 * @param {(p:number)=>void} [onProgress]  0..1 while encoding
 * @returns {Promise<{ blob: Blob, frames: number, width: number, height: number, fps: number }>}
 */
export async function recordApng(viewer, opts = {}, onProgress = () => {}) {
    const duration = Math.max(0.5, opts.durationSec || 6);
    const fps = Math.max(1, opts.fps || 25);
    const n = Math.max(2, Math.round(duration * fps));
    const { width, height } = resolveSize(viewer, opts.width);

    const writer = new ApngWriter(width, height, fps);
    await renderSpinFrames(viewer,
        { axis: opts.axis, direction: opts.direction, width, height, n },
        async (ctx, canvas) => {
            const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
            await writer.addFrame(blob);
        },
        onProgress);
    const bytes = writer.finish();
    return {
        blob: new Blob([bytes], { type: 'image/apng' }),
        frames: n, width, height, fps,
    };
}
