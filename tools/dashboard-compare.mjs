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
  for (const range of ["1h", "24h", "7d", "30d", "1y", "custom"]) {
    assert.deepEqual(stable(candidate[range]?.data), stable(baseline[range]?.data), `${range} Dashboard contract changed`);
    console.log(`${range}: exact structured output matches`);
  }
}
