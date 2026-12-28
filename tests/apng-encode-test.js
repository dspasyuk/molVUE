// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Node smoke test for the APNG export pipeline's pure assembly path
// (ApngWriter — no DOM required). Synthesises a few single-frame PNGs with
// node:zlib, splices them into an APNG and validates the container structure:
// chunk order, acTL/fcTL/fdAT sequence numbering, per-chunk CRCs, and that
// every frame's pixel data survives intact.

import assert from 'node:assert';
import { deflateSync } from 'node:zlib';
import { ApngWriter } from '../src/js/export/VideoExport.js';

const W = 16, H = 12, F = 4, FPS = 25;

// --- minimal single-frame PNG encoder (filter 0 scanlines) --------------------
const SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const CRC_T = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[i] = c >>> 0;
    }
    return t;
})();
const crc32 = (b) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
};
const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
    return Buffer.concat([len, td, crc]);
};
function makePng(seed) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
    ihdr[8] = 8; ihdr[9] = 6;   // 8-bit RGBA
    const raw = Buffer.alloc(H * (W * 4 + 1));
    for (let y = 0; y < H; y++) {
        raw[y * (W * 4 + 1)] = 0;   // filter: None
        for (let x = 0; x < W; x++) {
            const o = y * (W * 4 + 1) + 1 + x * 4;
            raw[o] = (x * 15 + seed) & 255;
            raw[o + 1] = (y * 20 + seed) & 255;
            raw[o + 2] = 128;
            raw[o + 3] = 255;
        }
    }
    const idat = deflateSync(raw);
    return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// --- assemble the APNG ---------------------------------------------------------
const framePngs = [];
const writer = new ApngWriter(W, H, FPS);
for (let f = 0; f < F; f++) {
    const png = makePng(f * 7);
    framePngs.push(png);
    await writer.addFrame(new Uint8Array(png));
}
const bytes = writer.finish();

// --- parse + validate ----------------------------------------------------------
const readChunks = (b) => {
    const out = [];
    let o = SIG.length;
    while (o + 12 <= b.length) {
        const len = (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0;
        const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
        const data = b.subarray(o + 8, o + 8 + len);
        const crc = (b[o + 8 + len] << 24 | b[o + 9 + len] << 16 |
                     b[o + 10 + len] << 8 | b[o + 11 + len]) >>> 0;
        out.push({ type, data, crc });
        o += 12 + len;
    }
    return out;
};
const chunks = readChunks(bytes);

assert.deepStrictEqual(Buffer.from(bytes.subarray(0, 8)), SIG, 'PNG signature');
const types = chunks.map(c => c.type);
assert.strictEqual(types[0], 'IHDR', 'IHDR first');
assert.strictEqual(types[1], 'acTL', 'acTL second');
assert.strictEqual(types[types.length - 1], 'IEND', 'IEND last');

// Every chunk CRC must verify.
for (const c of chunks) {
    const td = Buffer.concat([Buffer.from(c.type, 'ascii'), Buffer.from(c.data)]);
    assert.strictEqual(crc32(td), c.crc, `crc of ${c.type}`);
}

// acTL: frame count + infinite loop.
const acTL = Buffer.from(chunks.find(c => c.type === 'acTL').data);
assert.strictEqual(acTL.readUInt32BE(0), F, 'acTL num_frames');
assert.strictEqual(acTL.readUInt32BE(4), 0, 'acTL num_plays (loop)');

// Chunk order: IHDR acTL (fcTL IDAT) (fcTL fdAT)* IEND.
const expected = ['IHDR', 'acTL'];
for (let k = 0; k < F; k++) expected.push('fcTL', k === 0 ? 'IDAT' : 'fdAT');
expected.push('IEND');
assert.deepStrictEqual(types, expected, 'chunk order');

// fcTL/fdAT share one sequence numbering starting at 0; IDAT carries none.
let seq = 0;
const fcTLS = chunks.filter(c => c.type === 'fcTL');
const fdATS = chunks.filter(c => c.type === 'fdAT');
for (let k = 0; k < F; k++) {
    const fc = Buffer.from(fcTLS[k].data);
    assert.strictEqual(fc.readUInt32BE(0), seq++, `fcTL#${k} seq`);
    assert.strictEqual(fc.readUInt32BE(4), W, `fcTL#${k} width`);
    assert.strictEqual(fc.readUInt32BE(8), H, `fcTL#${k} height`);
    assert.strictEqual(fc.readUInt16BE(20), 1, `fcTL#${k} delay_num`);
    assert.strictEqual(fc.readUInt16BE(22), FPS, `fcTL#${k} delay_den`);
    assert.strictEqual(fc[24], 0, `fcTL#${k} dispose_op NONE`);
    assert.strictEqual(fc[25], 0, `fcTL#${k} blend_op SOURCE`);
    if (k > 0) {
        const fd = Buffer.from(fdATS[k - 1].data);
        assert.strictEqual(fd.readUInt32BE(0), seq++, `fdAT#${k} seq`);
    }
}

// Frame pixel data survives intact: frame 0 in IDAT, the rest in fdAT payloads.
const idatOf = (png) => {
    const cs = readChunks(new Uint8Array(png));
    return Buffer.concat(cs.filter(c => c.type === 'IDAT').map(c => Buffer.from(c.data)));
};
assert.deepStrictEqual(Buffer.from(chunks.find(c => c.type === 'IDAT').data),
    idatOf(framePngs[0]), 'frame 0 IDAT payload');
for (let k = 1; k < F; k++) {
    assert.deepStrictEqual(Buffer.from(fdATS[k - 1].data.subarray(4)),
        idatOf(framePngs[k]), `frame ${k} fdAT payload`);
}

console.log(`apng-encode-test: OK — ${F} frames, ${bytes.length} bytes, seq 0..${seq - 1}`);
