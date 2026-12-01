import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function echoServiceWorker(): Plugin {
  return {
    name: 'echo-service-worker',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      const out = dir ?? 'dist';
      const html = await readFile(join(out, 'index.html'), 'utf8');
      const worker = await readFile(new URL('./scripts/service-worker.js', import.meta.url), 'utf8');
      const files = [
        ...Object.keys(bundle).filter((file) => file.startsWith('assets/')),
        'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'banks/echo_sample.json',
      ].sort();
      // 每次部署的 shell 都有自己的快取，安裝失敗也不會碰到目前版本。
      const hash = createHash('sha256').update(JSON.stringify([html, worker, files]));
      const assets = await Promise.all(files.map(async (file) => {
        const content = await readFile(join(out, file));
        const digest = createHash('sha256').update(content).digest('base64');
        return { path: `/${file}`, integrity: `sha256-${digest}` };
      }));
      hash.update(JSON.stringify(assets));
      const cache = `echo-shell-${hash.digest('hex').slice(0, 16)}`;
      await writeFile(join(out, 'sw.js'), [
        `const CACHE = ${JSON.stringify(cache)};`,
        `const ASSETS = ${JSON.stringify(assets)};`,
        `const OFFLINE_HTML = ${JSON.stringify(html)};`,
        worker,
      ].join('\n'));
    },
  };
}

export default defineConfig({
  plugins: [react(), echoServiceWorker()],
});
