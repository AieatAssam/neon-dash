import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './layout-tests',
  timeout: 60000,
  workers: 1,
  use: { headless: true, baseURL: 'http://127.0.0.1:5173' },
  webServer: { command: 'npm run dev -- --host 127.0.0.1 --port 5173 --strictPort', url: 'http://127.0.0.1:5173', timeout: 60000, reuseExistingServer: false },
});
