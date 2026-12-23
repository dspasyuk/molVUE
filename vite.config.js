import { defineConfig } from 'vite';

export default defineConfig({
    server: { port: 5175 },
    // Relative asset URLs: the built app can then be served from any
    // sub-path (e.g. the xrdspace portal mounts it at /app/), not just '/'.
    base: './',
    build: { target: 'es2020' },
});
