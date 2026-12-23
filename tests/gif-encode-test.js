// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Node smoke test for the GIF export pipeline's pure encoding path
// (GifWriter — no DOM required). Synthesises a few RGBA frames, encodes them
// and checks the GIF container structure.

import assert from 'node:assert';
import { GifWriter } from '../src/js/export/VideoExport.js';

const W = 32, H = 24, F = 5;

const writer = new GifWriter(W, H, 4);   // 4 cs = 25 fps
for (let f = 0; f < F; f++) {
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
        rgba[i * 4 + 0] = (i % W) * 8;                    // x gradient
        rgba[i * 4 + 1] = Math.floor(i / W) * 10 + f * 40; // y gradient + frame shift
        rgba[i * 4 + 2] = 128;
        rgba[i * 4 + 3] = 255;
    }
    writer.addFrame(rgba);
}
const bytes = writer.finish();

assert.strictEqual(writer.frames, F, 'frame count');
assert.ok(bytes.length > 100, 'output has content');
// GIF magic: "GIF89a" (animated GIFs use the 89a extension).
assert.strictEqual(
    String.fromCharCode(...bytes.slice(0, 6)), 'GIF89a', 'GIF89a header');
// Logical Screen Descriptor: width/height at bytes 6..9 (little-endian).
assert.strictEqual(bytes[6] | (bytes[7] << 8), W, 'screen width');
assert.strictEqual(bytes[8] | (bytes[9] << 8), H, 'screen height');
// Trailer byte.
assert.strictEqual(bytes[bytes.length - 1], 0x3b, 'GIF trailer');

console.log(`gif-encode-test: OK — ${F} frames, ${bytes.length} bytes`);