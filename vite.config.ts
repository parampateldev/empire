import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: 'src',
  publicDir: '../public',
  envDir: '..',
  base: '/empire/',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
});
