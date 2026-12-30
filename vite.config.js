import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the built site works from any folder or sub-path.
  base: './',
  server: {
    port: 5183,
    open: true, // `npm run dev` opens the site in the browser
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
  },
});
