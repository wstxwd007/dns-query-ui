import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
function luminance(hex){let value=hex.replace('#','');if(value.length===3)value=[...value].map(x=>x+x).join('');const rgb=value.match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;}
function contrast(a,b){const values=[luminance(a),luminance(b)].sort((a,b)=>b-a);return(values[0]+.05)/(values[1]+.05);}
test('R3 explicit light/dark candidate foregrounds meet text contrast and mobile keeps 44px targets in one footer row',async()=>{
  const css=await readFile(new URL('../src/app.css',import.meta.url),'utf8');
  const light=css.match(/:root \{([\s\S]*?)\n\}/)[1],dark=css.match(/:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/)[1];
  for(const [name,block]of[['light',light],['dark',dark]]){
    const values=Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[a-f0-9]{3,6})/gi)].map(m=>[m[1],m[2]]));
    for(const fg of ['text','text-soft'])for(const bg of ['surface','surface-2','primary-soft'])assert.ok(contrast(values[fg],values[bg])>=4.5,`${name} ${fg}/${bg}`);
    assert.ok(contrast(values.primary,values['surface-2'])>=3,`${name} focus`);
  }
  assert.match(css,/\.dqi-evidence button,[\s\S]*?background: var\(--surface-2\); color: var\(--text\)/);
  assert.match(css,/\.dqi-evidence button:focus-visible/);assert.match(css,/\.dqi-evidence button:disabled/);
  const r3=css.slice(css.indexOf('/* R3:'));
  assert.match(r3,/\.behavior-detail-modal > footer \{[^}]*grid-template-columns: repeat\(4/);
  assert.match(r3,/\.behavior-detail-tabs button \{[^}]*min-height: 44px/);
});
test('R31 container widths, desktop navigation, default evidence disclosure and readable states are explicit',async()=>{
 const css=await readFile(new URL('../src/app.css',import.meta.url),'utf8');const r31=css.slice(css.indexOf('.behavior-visual {'));
 assert.match(r31,/container-type: inline-size/);assert.match(r31,/@container behaviorVisual \(min-width:600px\)/);assert.match(r31,/@container behaviorVisual \(min-width:760px\)/);assert.match(r31,/grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);assert.match(r31,/max-width: 1440px/);assert.match(r31,/\.behavior-detail-modal > footer \{ display:none/);assert.match(r31,/\.behavior-detail-tabs \{[^}]*flex-direction:column/);assert.match(r31,/\.recognition-content select[^}]*color:var\(--text\)/);assert.match(r31,/\.visual-card button:focus-visible/);
 const basis=await readFile(new URL('../src/components/RecognitionBasis.svelte',import.meta.url),'utf8');assert.match(basis,/let open=\$state\(false\)/);assert.match(basis,/\{#if open\}/);assert.doesNotMatch(basis,/onMount/);
});
