import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dockerfile = readFileSync(path.join(root, 'Dockerfile'), 'utf8');
const runtime = dockerfile.slice(dockerfile.indexOf('\nFROM node:24-alpine\n') + 1);

test('final Docker stage copies all root ESM files, not a stale hand-maintained list', () => {
  assert.ok(runtime.startsWith('FROM node:24-alpine\n'), 'runtime Docker stage not found');
  const copyInputs = [...runtime.matchAll(/^COPY\s+([^\n]+)$/gm)]
    .filter(([, raw]) => !raw.trim().startsWith('--from='))
    .flatMap(([, raw]) => raw.trim().split(/\s+/).slice(0, -1));
  const allModules = readdirSync(root).filter(name => name.endsWith('.mjs'));
  for (const module of allModules) {
    assert.ok(copyInputs.includes('*.mjs') || copyInputs.includes(module), `Missing runtime Docker COPY for ${module}`);
  }
  assert.ok(allModules.includes('client-note-types.mjs'));
  assert.match(readFileSync(path.join(root, 'server.mjs'), 'utf8'), /from\s+['"]\.\/client-note-types\.mjs['"]/);
});

test('Docker build verifies the actual server module graph before publishing the image', () => {
  assert.match(runtime, /^RUN node --input-type=module -e .*import\("\.\/server\.mjs"\).*IMAGE_RUNTIME_IMPORTS=PASS/m);
  assert.ok(runtime.indexOf('IMAGE_RUNTIME_IMPORTS=PASS') < runtime.indexOf('CMD ["node", "server.mjs"]'));
});
