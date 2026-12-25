import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [baselinePath, candidatePath] = process.argv.slice(2);
if (!baselinePath || !candidatePath) {
  console.error("Usage: node tools/dashboard-compare.mjs baseline.json candidate.json");
  process.exitCode = 2;
} else {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const candidate = JSON.parse(readFileSync(candidatePath, "utf8"));
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !["generatedAt", "updatedAt"].includes(key))
      .map(([key, item]) => [key, stable(item)]));
    return value;
  }
  if (Array.isArray(candidate)) {
    assert.ok(Array.isArray(baseline) && baseline.length === candidate.length);
    for (const sample of candidate) assert.equal(sample.cache, "MISS");
  }
  const compared = Array.isArray(candidate) ? Object.keys(candidate) : candidate.immediate ? ["immediate"] :
    ["1h", "24h", "7d", "30d", "1y", "custom", "first", "before", "after"]
      .filter(range => baseline[range] || candidate[range]);
  assert.ok(compared.length, "No Dashboard ranges to compare");
  for (const range of compared) {
    const reference = range === "immediate" ? baseline.immediate ?? baseline.first : baseline[range];
    assert.ok(reference?.data && candidate[range]?.data, `Missing ${range} data`);
    assert.deepEqual(stable(candidate[range].data), stable(reference.data), `${range} Dashboard contract changed`);
    console.log(`${range}: exact structured output matches`);
    for (const key of Object.keys(candidate).filter(key => key.startsWith(range + "-miss-"))) {
      assert.equal(candidate[key].cache, "MISS");
      assert.deepEqual(stable(candidate[key].data), stable(baseline[range].data), `${key} Dashboard contract changed`);
      console.log(`${key}: exact structured output matches`);
    }
  }
}
