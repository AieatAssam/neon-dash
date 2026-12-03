import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig } from 'vite';

/** Files under public/ (served at the root of the build), as relative URLs. */
function publicFiles(dir = 'public') {
  const out = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split('\\').join('/'));
    }
  };
  try { walk(dir); } catch { /* no public dir */ }
  return out;
}

/**
 * Emits sw.js (from the hand-written src/app/sw-template.js) with the list of
 * every built file to precache and a version hash of their names and contents.
 * Build only: the dev server has no service worker.
 */
function serviceWorker() {
  return {
    name: 'neon-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'sw.js');
      const pub = publicFiles().filter((f) => f !== 'sw.js');
      const h = createHash('sha256');
      for (const f of files.sort()) {
        const b = bundle[f];
        h.update(f);
        h.update(b.type === 'chunk' ? b.code : typeof b.source === 'string' ? b.source : Buffer.from(b.source));
      }
      for (const f of pub.sort()) h.update(f + readFileSync(join('public', f)).length);
      const version = h.digest('hex').slice(0, 12);
      const precache = ['./', ...files.map((f) => `./${f}`), ...pub.map((f) => `./${f}`)];
      const src = readFileSync('src/app/sw-template.js', 'utf8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(precache, null, 0));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 600 },
  plugins: [serviceWorker()],
});
