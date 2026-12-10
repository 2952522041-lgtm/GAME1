import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    // The renderer and its Three.js add-ons occupy 607 kB minified.
    chunkSizeWarningLimit: 620,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 1 },
            { name: 'case-data', test: /[\\/]src[\\/]data[\\/]/, priority: 1 },
            { name: 'station-world', test: /[\\/]src[\\/]graphics[\\/]/ },
          ],
        },
      },
    },
  },
});
