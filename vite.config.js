import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Version stamp injected at build time (see `define` below and Help → About).
// The build number is the git commit count and the tag the short HEAD hash, so
// every commit / push advances the reported version automatically — no manual
// bumping. Semantic base comes from package.json.
const pkg = JSON.parse(
    readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const git = (cmd) => {
    try {
        return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
        return '';
    }
};
const APP_VERSION = pkg.version || '0.0.0';
const APP_BUILD = git('git rev-list --count HEAD') || '0';
const APP_COMMIT = git('git rev-parse --short HEAD') || 'dev';

export default defineConfig({
    define: {
        __APP_VERSION__: JSON.stringify(APP_VERSION),
        __APP_BUILD__: JSON.stringify(APP_BUILD),
        __APP_COMMIT__: JSON.stringify(APP_COMMIT),
    },
    server: {
        port: 5175,
        // The Crystallography Open Database sends no CORS headers, so the
        // dev server proxies fetches (/cod-proxy/9010868.cif →
        // https://www.crystallography.net/cod/9010868.cif). StructureFetch.js
        // routes COD requests through it under `vite dev` only.
        proxy: {
            '/cod-proxy': {
                target: 'https://www.crystallography.net',
                changeOrigin: true,
                rewrite: (p) => p.replace(/^\/cod-proxy/, '/cod'),
            },
        },
    },
    // Relative asset URLs: the built app can then be served from any
    // sub-path (e.g. the xrdspace portal mounts it at /app/), not just '/'.
    base: './',
    build: { target: 'es2020' },
});
