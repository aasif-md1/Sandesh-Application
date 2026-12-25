import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const proxy = {
  '/api': 'http://127.0.0.1:5000',
  '/socket.io': { target: 'http://127.0.0.1:5000', ws: true }
};
export default defineConfig({
  plugins: [react()],
  ...(process.env.VITE_SANDESH_ANDROID === '1' && {
    build:{rollupOptions:{input:['index.html','notice.html']}}
  }),
  optimizeDeps: { include: ['@clerk/react'], exclude: ['@dtelecom/vodozemac-wasm'] },
  server: { proxy, strictPort: true, fs: { strict: true, allow: ['.'] } },
  preview: { proxy, port: 5173, strictPort: true }
});
