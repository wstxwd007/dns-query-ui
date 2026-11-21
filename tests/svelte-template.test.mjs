import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const sourceRoot = path.resolve(new URL("../src", import.meta.url).pathname);
const invalidIfAlias = /\{(?:#if|:else\s+if)\b[^}]*?\bas\s+[A-Za-z_$][\w$]*/g;

function findInvalidIfAliases(source) {
  return [...source.matchAll(invalidIfAlias)].map((match) => match[0]);
}

async function svelteFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return svelteFiles(target);
    return entry.isFile() && entry.name.endsWith(".svelte") ? [target] : [];
  }));
  return nested.flat();
}

test("Svelte templates never use if-as expressions as runtime aliases", async () => {
  const failures = [];
  for (const file of await svelteFiles(sourceRoot)) {
    const source = await readFile(file, "utf8");
    for (const snippet of findInvalidIfAliases(source)) {
      failures.push(`${path.relative(sourceRoot, file)}: ${snippet}`);
    }
  }
  assert.deepEqual(failures, [], `发现无效的 Svelte if-as alias：\n${failures.join("\n")}`);
});

test("template alias guard ignores legal each aliases and catches invalid if aliases", () => {
  assert.deepEqual(findInvalidIfAliases("{#each rows as row}<p>{row}</p>{/each}"), []);
  assert.deepEqual(findInvalidIfAliases("{#if value as alias}<p>{alias}</p>{/if}"), ["{#if value as alias"]);
  assert.deepEqual(findInvalidIfAliases("{:else if value as alias}<p>{alias}</p>"), ["{:else if value as alias"]);
  assert.deepEqual(findInvalidIfAliases("{#if value\n  as alias}<p>{alias}</p>{/if}"), ["{#if value\n  as alias"]);
  assert.deepEqual(findInvalidIfAliases("{@const alias = value}{#if alias}<p>{alias}</p>{/if}"), []);
});
