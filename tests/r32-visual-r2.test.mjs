import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../src/design-system.css',import.meta.url),'utf8');
const app=readFileSync(new URL('../src/App.svelte',import.meta.url),'utf8');
const visual=readFileSync(new URL('../src/components/BehaviorVisual.svelte',import.meta.url),'utf8');
test('R32 Visual R2 keeps independently selectable dark and light themes',()=>{
 assert.match(css,/:root\[data-theme="dark"\] \.ui-panel/);
 assert.match(css,/prefers-color-scheme:dark/);
 assert.match(app,/localStorage\.getItem\("dns-query-theme"\)/);
});
test('profile zones have genuine dark multi-tone surfaces in either page theme',()=>{
 assert.match(css,/R3\.2 Visual R2/);
 assert.match(css,/\.profile-zone:nth-child\(n\)\s*\{/);
 assert.match(css,/background:linear-gradient\(137deg,var\(--zone-top\),var\(--zone-bottom\)\)!important/);
 assert.match(css,/\.profile-zone\.chosen/);
});
test('shared desktop surfaces are restyled without changing backend behavior',()=>{
 for(const name of ['.dashboard-page .health-overview','.behavior-summary-grid button','.settings-page .settings-card','.workspace-header'])assert.ok(css.includes(name),name);
 assert.match(visual,/client\.current\|\|\{\}/);
 assert.match(visual,/selected===section.id/);
 assert.match(visual,/RecognitionBasis/);
});
