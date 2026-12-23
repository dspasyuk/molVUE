import { defineConfig } from 'vite';

export default defineConfig({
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