// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Fetch structure files from public archives by entry id — the same
// endpoints xrdspace uses:
//   PDB  https://files.rcsb.org/download/{ID}.cif   (CORS: *)
//   COD  https://www.crystallography.net/cod/{ID}.cif
// The COD server sends no CORS headers, so in the dev server the request is
// routed through a Vite proxy (/cod-proxy/, see vite.config.js); the
// production build talks to the site directly (same-origin hosting or a
// proxy of the operator's choice).

const PDB_BASE = 'https://files.rcsb.org/download';
const COD_BASE = 'https://www.crystallography.net/cod';

// PDB ids are 4 alphanumeric characters (case-insensitive); COD ids are
// numeric. Validate before hitting the network so typos fail fast.
const PDB_ID = /^[A-Za-z0-9]{4}$/;
const COD_ID = /^\d+$/;

function url(source, id) {
    if (source === 'cod') return `${COD_BASE}/${id}.cif`;
    return `${PDB_BASE}/${id}.cif`;
}

// The COD server sends no CORS headers, so a browser cannot fetch it directly.
// Under the Vite dev server we route through the local proxy; production builds
// (e.g. the GitHub Pages demo) fall back to public CORS proxies, then to the
// direct URL as a last resort.
// No-key public CORS proxies, tried in order. (corsproxy.io now demands an API
// key, so it is not usable anonymously.) These are best-effort: if the COD
// server or every proxy is down, the caller falls back to the manual link.
const COD_PROXIES = [
    (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
    (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
];

function candidates(source, direct) {
    if (source !== 'cod') return [direct];
    const proxies = COD_PROXIES.map((p) => p(direct));
    if (import.meta.env.DEV) {
        return ['/cod-proxy/' + direct.slice(COD_BASE.length + 1), ...proxies, direct];
    }
    return [...proxies, direct];
}

/** The direct archive URL for an entry (for the manual-download button). */
export function structureUrl(source, rawId) {
    return url(source, String(rawId || '').trim());
}

/**
 * Fetch a structure by entry id.
 * @param {'pdb'|'cod'} source
 * @param {string} rawId  entry id as typed (trimmed internally)
 * @returns {Promise<{text: string, filename: string}>}
 * @throws {Error} with a user-facing message (bad id, 404, network); COD
 *         failures also carry `manualUrl` (the direct CIF link) so the UI can
 *         offer a manual download.
 */
export async function fetchStructure(source, rawId) {
    const id = String(rawId || '').trim();
    if (source === 'cod') {
        if (!COD_ID.test(id)) throw new Error('COD ids are numeric (e.g. 9010868).');
    } else if (!PDB_ID.test(id)) {
        throw new Error('PDB ids are 4 characters (e.g. 1CRN).');
    }
    const direct = url(source, id);
    // crystallography.net drops connections intermittently (the dev proxy
    // surfaces that as HTTP 500), so retry each candidate a couple of times.
    let res = null;
    let lastErr = '';
    for (const u of candidates(source, direct)) {
        for (let attempt = 0; attempt < 2 && !res; attempt++) {
            if (attempt) await new Promise(r => setTimeout(r, 400 * attempt));
            try {
                res = await fetch(u);
            } catch (e) {
                lastErr = `Network error fetching ${id}: ${e.message}`;
                continue;
            }
            if (res.status < 500) break;
            lastErr = `HTTP ${res.status} fetching ${id}.`;
            res = null;
        }
        if (res) break;
    }
    if (!res) {
        const err = source === 'cod'
            ? new Error(`${lastErr} The COD server sends no CORS headers and the ` +
                        `public proxies are unreachable — download the file manually.`)
            : new Error(lastErr);
        if (source === 'cod') err.manualUrl = direct;
        throw err;
    }
    if (res.status === 404) {
        throw new Error(`${source === 'cod' ? 'COD' : 'PDB'} entry ${id.toUpperCase()} not found.`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${id}.`);
    const text = await res.text();
    if (!text || text.length < 64) throw new Error(`Empty response for ${id}.`);
    // RCSB serves lowercase ids; keep the canonical casing for the title.
    const filename = source === 'cod' ? `${id}.cif` : `${id.toUpperCase()}.cif`;
    return { text, filename };
}