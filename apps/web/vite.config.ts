import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The browser talks to one origin; Vite forwards /api to the API process (like a reverse proxy in prod).
    proxy: { '/api': process.env.API_URL ?? 'http://localhost:3000' },
  },
});
