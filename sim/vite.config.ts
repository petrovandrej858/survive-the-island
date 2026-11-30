import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Built into ../world so the static Netlify site serves it at /world/ with no build step.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../world', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
