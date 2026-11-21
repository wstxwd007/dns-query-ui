import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';
function luminance(hex){const x=hex.replace('#','').match(/../g).map(v=>parseInt(v,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return x[0]*.2126+x[1]*.7152+x[2]*.0722;}
const contrast=(a,b)=>{const x=[luminance(a),luminance(b)].sort((a,b)=>b-a);return(x[0]+.05)/(x[1]+.05);};
test('R32 design system has light/dark semantics, pointer/keyboard/reduced-motion and bounded charts',async()=>{
 const css=await readFile(new URL('../src/design-system.css',import.meta.url),'utf8');for(const token of['font-xs','space-1','space-6','card-radius','page-max','ink-link','chart-blue','chart-purple','chart-teal','chart-amber','chart-rose','focus-ring'])assert.ok(css.includes('--'+token+':'),token);
 assert.match(css,/@container behaviorVisual/);assert.match(css,/pointer:coarse/);assert.match(css,/min-height:44px/);assert.match(css,/prefers-reduced-motion/);assert.match(css,/:focus-visible/);assert.doesNotMatch(css,/@media\([^\n]*\)and\(/);
 for(const[fg,bg]of[['#075c9b','#ffffff'],['#87caff','#0d1826'],['#52657a','#f7f9fc'],['#9fb1c7','#111f2f']])assert.ok(contrast(fg,bg)>=4.5,fg+'/'+bg);
});
test('R32 all real page components use shared headings and role-appropriate dense layout',async()=>{
 for(const name of['Dashboard','Behavior','Logs','Settings','Maintenance']){const s=await readFile(new URL('../src/components/'+name+'.svelte',import.meta.url),'utf8');assert.match(s,/<PageHeading/);}
 const dash=await readFile(new URL('../src/components/Dashboard.svelte',import.meta.url),'utf8'),settings=await readFile(new URL('../src/components/Settings.svelte',import.meta.url),'utf8');assert.match(dash,/<UiMetric label="实际解析" value=\{number\(data.summary.actualQueries\)\}/);assert.match(settings,/settings-category-tabs/);assert.match(settings,/notification-channel-list/);assert.match(settings,/<UiState kind="loading"/);
});
