import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const corePort = Number(process.env.CORE_PORT) || 4310;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: `http://127.0.0.1:${corePort}`, changeOrigin: false },
    },
  },
});
