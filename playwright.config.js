import { defineConfig } from '@playwright/test';

/**
 * PORT picks the server port (default 5173) so parallel checkouts can run side by side.
 * PW_PREVIEW=1 serves a fresh production build (vite build + preview) instead of the
 * dev server: no HMR reloads mid-test while other files are being edited.
 */
const PORT = Number(process.env.PORT ?? 5173);
const OUT = 'node_modules/.cache/pw-dist';
const command = process.env.PW_PREVIEW
  ? `npx vite build --outDir ${OUT} --emptyOutDir --logLevel warn && npx vite preview --outDir ${OUT} --host 127.0.0.1 --port ${PORT} --strictPort`
  : `npm run dev -- --host 127.0.0.1 --port ${PORT} --strictPort`;

export default defineConfig({
  testDir: './layout-tests',
  timeout: 60000,
  workers: 1,
  use: { headless: true, baseURL: `http://127.0.0.1:${PORT}` },
  webServer: { command, url: `http://127.0.0.1:${PORT}`, timeout: 120000, reuseExistingServer: !!process.env.REUSE_SERVER },
});
