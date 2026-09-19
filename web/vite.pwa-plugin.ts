import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

// Include the unbundled engine assets emitted by createEngineServer as well as
// the app shell. A release gets one cache, so WASM and host code stay in sync.
export function createPwa(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'sqrctl-pwa',
    apply: 'build',
    configResolved(value) { config = value; },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const publicFiles = ['manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
        const template = await readFile(resolve(config.root, 'src/service-worker.js'), 'utf8');
        const hash = createHash('sha256').update(template);
        const files = Object.keys(bundle).filter(file => !file.endsWith('.map')).sort();
        for (const file of files) {
          const asset = bundle[file];
          hash.update(file).update(asset.type === 'chunk' ? asset.code : asset.source);
        }
        for (const file of publicFiles) hash.update(file).update(await readFile(resolve(config.publicDir, file)));
        this.emitFile({
          type: 'asset', fileName: 'sw.js',
          source: template.replace('__RELEASE__', hash.digest('hex').slice(0, 20))
            .replace('__PRECACHE__', JSON.stringify([...files, ...publicFiles])),
        });
      },
    },
  };
}
