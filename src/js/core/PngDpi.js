// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// PNG physical-resolution (pHYs) metadata.
//
// A PNG is just a grid of pixels — "DPI" only becomes meaningful once the file
// carries a pHYs chunk telling print/layout software how many pixels map to a
// metre. canvas.toBlob()/toDataURL() never write one, so for a true "600 DPI"
// export we splice the chunk in ourselves (directly after IHDR, the
// conventional position) and compute its CRC.

// Standard PNG CRC-32 (IEEE 802.3, reflected, polynomial 0xEDB88320).
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Return `png` (a Uint8Array holding a PNG file) with its physical resolution
 * set to `dpi` dots per inch. A pHYs chunk is inserted directly after IHDR;
 * canvas output never contains one, so a plain insert is always correct here.
 *
 * @param {Uint8Array} png  the original PNG bytes
 * @param {number}     dpi  target resolution in dots per inch
 * @returns {Uint8Array}    a new array with the pHYs chunk added
 */
export function setPngDpi(png, dpi) {
    const ppm = Math.round(dpi / 0.0254);          // dots per inch → per metre
    const payload = new Uint8Array(9);
    const pv = new DataView(payload.buffer);
    pv.setUint32(0, ppm);                          // X pixels per metre
    pv.setUint32(4, ppm);                          // Y pixels per metre
    payload[8] = 1;                                // unit specifier: metre

    // Chunk layout: length(4) + type(4) + payload(9) + CRC(4) = 21 bytes.
    const chunk = new Uint8Array(21);
    const cv = new DataView(chunk.buffer);
    cv.setUint32(0, 9);
    chunk[4] = 0x70; chunk[5] = 0x48; chunk[6] = 0x59; chunk[7] = 0x73;  // "pHYs"
    chunk.set(payload, 8);
    cv.setUint32(17, crc32(chunk.subarray(4, 17)));   // CRC over type + payload

    // Insert at offset 33 = 8-byte signature + 25-byte IHDR chunk (IHDR data
    // is always 13 bytes), i.e. immediately before any other chunk / IDAT.
    const insertAt = 33;
    const out = new Uint8Array(png.length + chunk.length);
    out.set(png.subarray(0, insertAt));
    out.set(chunk, insertAt);
    out.set(png.subarray(insertAt), insertAt + chunk.length);
    return out;
}