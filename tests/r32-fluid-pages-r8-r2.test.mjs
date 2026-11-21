import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const load = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = load('src/r8-preview-colors.css');

test('five page routes share fluid shell width with desktop and mobile gutters', () => {
  assert.match(css, /\.app-workspace \.app-shell\s*\{[\s\S]*?width:\s*calc\(100% - clamp\(/);
  assert.match(css, /\.app-workspace \.app-shell > \.page:is\(\.dashboard-page,\.behavior-page,\.logs-page,\.settings-page,\.maintenance-page\)/);
  assert.match(css, /\.app-shell > \.page:is\([^)]+\)\s*\{[\s\S]*?max-width:\s*none/);
  assert.match(css, /@media \(max-width: 700px\)[\s\S]*?\.app-workspace \.app-shell \{ width: 100%; \}/);
  for (const page of ['Dashboard','Behavior','Logs','Settings','Maintenance']) {
    const content = load(`src/components/${page}.svelte`);
    assert.match(content, new RegExp(`<section class="page ${page.toLowerCase()}-page"`));
  }
});

test('settings card fields no longer stop at the old 1040px max, and remain responsive', () => {
  assert.match(css, /\.settings-page \.settings-body \.form-grid\s*\{[\s\S]*?max-width:\s*none/);
  assert.match(css, /@container page \(min-width: 1100px\)[\s\S]*?\.preference-grid[\s\S]*?repeat\(3,/);
  assert.match(css, /@container page \(min-width: 701px\) and \(max-width: 1099px\)[\s\S]*?\.preference-grid[\s\S]*?repeat\(2,/);
  assert.match(css, /@media \(max-width: 700px\)[\s\S]*?\.preference-grid[\s\S]*?minmax\(0, 1fr\)/);
});

test('only layout CSS changed; actual log filters and settings remain real form controls', () => {
  const logs = load('src/components/Logs.svelte');
  const settings = load('src/components/Settings.svelte');
  assert.match(logs, /\/api\/query/);
  assert.match(logs, /onclick=\{query\}/);
  assert.match(logs, /class="quick-filter-grid"/);
  assert.match(settings, /class="form-grid preference-grid"/);
  assert.match(settings, /onclick=\{saveGeneral\}/);
  assert.match(load('src/main.ts'), /import "\.\/r8-preview-colors\.css";/);
});
