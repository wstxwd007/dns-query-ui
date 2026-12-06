import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('remote or local logo replaces, rather than overlays, the category fallback after loading', () => {
  const svelte = read('src/components/ui/RemoteIcon.svelte');

  assert.match(svelte, /const imageReady = \$derived\(Boolean\(image\) && loadedSrc === image\)/);
  assert.match(svelte, /\{#if !imageReady\}[\s\S]*?remote-icon-category-fallback[\s\S]*?service-brand-fallback[\s\S]*?\{\/if\}/);
  assert.match(svelte, /onload=\{\(\) => loadedSrc = image \|\| null\}/);
});

test('remote image error retains the existing local fallback chain and ends on category fallback', () => {
  const svelte = read('src/components/ui/RemoteIcon.svelte');
  assert.match(svelte, /if \(key === firstSrc && secondSrc && secondSrc !== key\) failedSrc = key/);
  assert.match(svelte, /failedSrc === firstSrc \? secondSrc : firstSrc/);
  assert.match(svelte, /else resolved = null/);
  assert.match(svelte, /\{#key key\}/);
});

test('image is geometrically centered in 38px desktop and 34px mobile shells, regardless of the theme img rule', () => {
  const css=read('src/app.css');
  const theme=read('src/cohesive-theme.css');
  assert.match(theme,/\.service-brand-icon img\{display:block;width:25px;height:25px;object-fit:contain\}/);
  assert.match(css,/\.remote-icon-container > \.remote-icon-image\s*\{[^}]*top:50%;\s*left:50%;[^}]*transform:translate\(-50%,-50%\);[^}]*width:calc\(100% - 12px\);\s*height:calc\(100% - 12px\)/);
  assert.match(theme,/\.service-brand-icon\{[^}]*width:38px;height:38px/);
  assert.match(theme,/@media\(max-width:430px\)\{\.service-brand-icon\{width:34px;height:34px/);
});
