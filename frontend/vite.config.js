import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const proxy = { '/api': process.env.COURSE_API_TARGET || 'http://127.0.0.1:3100' };

export default defineConfig({
  plugins: [vue()],
  server: { proxy, strictPort: true },
  preview: { proxy, strictPort: true },
});
