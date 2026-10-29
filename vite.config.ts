import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // The compile server runs separately (`npm run server`).
    proxy: { '/api': process.env.COMPILE_SERVER_URL ?? 'http://localhost:3001' },
  },
});
