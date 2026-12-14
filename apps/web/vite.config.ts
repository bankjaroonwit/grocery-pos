import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// โหมดเดโม (GitHub Pages): VITE_DEMO=1, DEMO_BASE=/grocery-pos/ — ไม่มี service worker
const demo = process.env.VITE_DEMO === '1';

export default defineConfig({
  base: demo ? (process.env.DEMO_BASE ?? '/') : '/',
  plugins: [
    react(),
    VitePWA({
      disable: demo,
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'GROCERY POS',
        short_name: 'GroceryPOS',
        description: 'ระบบขายหน้าร้านและจัดการร้านขายของชำ',
        lang: 'th',
        start_url: '/',
        display: 'standalone',
        background_color: '#f8fafc',
        theme_color: '#047857',
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
      workbox: {
        // แอปเปิดได้แม้ server ล่ม (ใช้ไฟล์ที่ cache ไว้) — ข้อมูล API ไม่ cache ที่นี่ (ใช้ IndexedDB แทน)
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/uploads/],
        globPatterns: ['**/*.{js,css,html,svg,woff2,wasm}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000', '/uploads': 'http://localhost:3000' },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1500 },
});
