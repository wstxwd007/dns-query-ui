import {defineConfig} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {publicInventory, sourceFingerprint, uiAssetHash} from './build-fingerprint.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const publicRoot = fileURLToPath(new URL('./public/', import.meta.url));
const info = sourceFingerprint(root);
const entrypoints = ['js', 'css'].map(type => 'assets/app-' + info.version + '.' + type);

export default defineConfig({
  define: {__BUILD_REVISION__: JSON.stringify(info.buildRevision), __UI_REVISION__: JSON.stringify(info.uiRevision)},
  plugins: [svelte(), {
    name:'versioned-asset-revision',
    apply: 'build',
    closeBundle() {
      const indexUrl = new URL('./public/index.html', import.meta.url);
      let html = readFileSync(indexUrl, 'utf8').replaceAll('\r\n', '\n');
      for (const name of entrypoints) {
        const quotedPath = '"/' + name + '"';
        if (!html.includes(quotedPath)) throw Error('Missing entrypoint: ' + name);
        const digest = createHash('sha256').update(readFileSync(new URL('./public/' + name, import.meta.url))).digest();
        html = html.replace(quotedPath, '"/' + name + '?rev=' + info.uiRevision + '&amp;sha=' +
          digest.toString('hex') + '" integrity="sha256-' + digest.toString('base64') + '"');
      }
      const uiAssetSha256 = uiAssetHash(publicInventory(publicRoot));
      html = html.replace('</head>', '  <meta name="dns-ui-assets" content="' + uiAssetSha256 + '" />\n  </head>');
      writeFileSync(indexUrl, html);
      writeFileSync(new URL('./public/build.json', import.meta.url), JSON.stringify({
        ...info, uiAssetSha256, assets: publicInventory(publicRoot)
      }, null, 2) + '\n');
    }
  }],
  publicDir: 'static',
  build: {
    outDir: 'public', emptyOutDir: true, sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: entrypoints[0],
        chunkFileNames: 'assets/chunk-[name]-[hash].js',
        assetFileNames: asset => asset.names?.some(name => name.endsWith('.css'))
          ? entrypoints[1] : 'assets/[name]-[hash][extname]'
      }
    }
  }
});
