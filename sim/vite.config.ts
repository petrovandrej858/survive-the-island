import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Built into ../world; netlify.toml publishes that folder at the site root with no build step.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../world', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
