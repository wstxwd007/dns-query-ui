import {defineConfig} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {sourceFingerprint} from './build-fingerprint.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
const {version}=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8'));
const info=sourceFingerprint(root),assetVersion=`v${version}`,assetRevision=info.uiRevision;
export default defineConfig({
 define:{__BUILD_REVISION__:JSON.stringify(info.buildRevision),__UI_REVISION__:JSON.stringify(info.uiRevision)},
 plugins:[svelte(),{name:'versioned-asset-revision',transformIndexHtml:{order:'post',handler(html){return html.replace(`/assets/app-${assetVersion}.js`,`/assets/app-${assetVersion}.js?rev=${assetRevision}`).replace(`/assets/app-${assetVersion}.css`,`/assets/app-${assetVersion}.css?rev=${assetRevision}`);}},closeBundle(){
  const assets=Object.fromEntries(['index.html',`assets/app-${assetVersion}.js`,`assets/app-${assetVersion}.css`].map(name=>[name,createHash('sha256').update(readFileSync(new URL('./public/'+name,import.meta.url))).digest('hex')]));
  writeFileSync(new URL('./public/build.json',import.meta.url),JSON.stringify({...info,assets},null,2)+'\n');
 }}],publicDir:'static',build:{outDir:'public',emptyOutDir:true,sourcemap:false,rollupOptions:{output:{entryFileNames:`assets/app-${assetVersion}.js`,chunkFileNames:'assets/chunk-[name]-[hash].js',assetFileNames:assetInfo=>assetInfo.names?.some(name=>name.endsWith('.css'))?`assets/app-${assetVersion}.css`:'assets/[name]-[hash][extname]'}}}
});
