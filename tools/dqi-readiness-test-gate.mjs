/** Verify the isolated branch's existing-failure inventory without skipping tests. */
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const [file,exitCode]=process.argv.slice(2);
const history=JSON.parse(readFileSync(fileURLToPath(new URL('../tests/dqi-readiness-existing-failures.json',import.meta.url))));
const log=readFileSync(file,'utf8');
const summary=/^ℹ fail (\d+)$/m.exec(log);
const failures=[...log.split('✖ failing tests:',1)[0].matchAll(/^✖ (.*?) \([\d.]+ms\)$/gm)].map(match=>match[1]);
const newFailures=failures.filter(name=>!Object.hasOwn(history,name));
if (!summary || Number(summary[1])!==failures.length || newFailures.length ||
    (Number(exitCode)!==0 && failures.length===0) || (Number(exitCode)===0&&failures.length>0)) {
  console.error('Unclassified failure or incomplete suite',newFailures);
  process.exitCode=1;
} else {
  console.log(JSON.stringify({failingKnown:failures.length,failingNew:0,baselineEntries:Object.keys(history).length}));
}
