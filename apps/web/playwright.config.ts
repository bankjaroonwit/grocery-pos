import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3100',
    // ใช้ Microsoft Edge ที่ติดตั้งใน Windows (ไม่ต้องดาวน์โหลดเบราว์เซอร์) — ตั้ง PW_CHANNEL=chromium เพื่อใช้ตัวของ Playwright
    channel: process.env.PW_CHANNEL ?? 'msedge',
    viewport: { width: 1366, height: 820 },
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npx tsx scripts/e2e-server.ts',
    cwd: '../server',
    url: 'http://localhost:3100/api/health',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
