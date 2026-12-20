import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DuckLogStore } from "../duck-log-store.mjs";
import { LogWorkerClient } from "../log-worker-client.mjs";

const archiveCutoff = "2026-07-01T00:00:00.000Z";
const item = (eventHash, day) => ({
  eventHash, timestamp: day + "T10:00:00.000Z", qname: "archive.test",
  diagnosticClass: "normal", rawJson: "{}", createdAt: day + "T10:00:01.000Z"
});
const optionsFor = path => ({databasePath:join(path,"hot.duckdb"),archiveDirectory:join(path,"archive")});
const read = store => store.all("SELECT event_hash FROM all_logs ORDER BY event_hash");

test("one archive slice moves one UTC day and rejects readmitted archived events", async t => {
  const path = await mkdtemp(join(tmpdir(),"j6-slice-"));
  const store = new DuckLogStore(optionsFor(path));
  t.after(async () => { await store.close(); await rm(path,{recursive:true,force:true}); });
  await store.init();
  const a = item("a","2026-06-01"), b = item("b","2026-06-02"), c = item("c","2026-08-01");
  await store.ingest([a,b,c]);
  const before = await read(store);
  for(const [expected, pending] of [["a",1],["b",0]]){
    const step = await store.maintenanceSlice({stage:"archive",archiveCutoff});
    assert.deepEqual(step,{stage:"archive",moved:1});
    assert.equal((await store.status(archiveCutoff)).pending,pending);
    assert.deepEqual(await read(store),before);
    assert.equal((await store.get("SELECT archived FROM all_logs WHERE event_hash = ?",[expected])).archived,true);
  }
  assert.deepEqual(await store.ingest([a,b]),{ accepted:0, duplicates:2 });
  assert.deepEqual(await read(store),before);
});

test("opening a database after interruption between Parquet publication and commit recovers exactly once", async t => {
  const path = await mkdtemp(join(tmpdir(),"j6-resume-"));
  const options=optionsFor(path);
  let store=new DuckLogStore(options);
  t.after(async () => { await store?.close(); await rm(path,{recursive:true,force:true}); });
  await store.init();
  const a=item("kept","2026-06-03");
  await store.ingest([a]);
  store.updateManifest=()=>{throw new Error("test interruption before commit");};
  await assert.rejects(store.archiveDay("2026-06-03"),/test interruption/);
  assert.ok(store.archivePublication);
  await store.close();
  store=new DuckLogStore(options);
  await store.init();
  assert.deepEqual(await read(store),[{event_hash:"kept"}]);
  assert.equal((await store.status()).hot,0);
  assert.equal((await store.status()).archived,1);
  assert.deepEqual(await store.ingest([a]),{accepted:0,duplicates:1});
});

test("worker serves a foreground burst while giving a waiting archive slice a turn", async t => {
  const worker=new LogWorkerClient({databasePath:":memory:"});
  t.after(()=>worker.close());
  await worker.ready;
  let acknowledged=0;
  let observed;
  const first=worker.call("get","SELECT sum(i * (i % 7)) FROM range(3000000) t(i)").then(()=>{acknowledged++;});
  const low=worker.call("maintenanceSlice",{stage:"archive",archiveCutoff})
    .then(()=>{observed=acknowledged;});
  await Promise.all([first,low,...Array.from({length:30},()=>worker.call("get","SELECT 1").then(()=>{acknowledged++;}))]);
  assert.ok(observed>=1 && observed<=9,`foreground completions when maintenance ran: ${observed}`);
});

test("a published day stays visible exactly once while bounded cleanup resumes after restart", async t => {
  const root = await mkdtemp(join(tmpdir(),"j6-adaptive-"));
  const options = optionsFor(root);
  let store = new DuckLogStore(options);
  t.after(async()=>{await store?.close();await rm(root,{recursive:true,force:true});});
  const day = "2026-06-04";
  const rows = Array.from({length:5200},(_,i)=>item("batch-"+i,day));
  const invariant = async() => {
    const {total,unique}=await store.get("SELECT count(*) AS total,count(DISTINCT event_hash) AS unique FROM all_logs");
    assert.deepEqual({total,unique},{total:5201,unique:5201});
    const range={start:day+"T00:00:00.000Z",end:day+"T23:59:59.999Z"};
    assert.equal((await store.dashboardRead("get","SELECT count(*) AS n FROM all_logs WHERE timestamp BETWEEN ? AND ?",
      [range.start,range.end],range)).n,5201);
  };
  await store.init();
  assert.equal((await store.ingest(rows)).accepted,5200);
  const live = {start:"2026-06-05T00:00:00.000Z", end:"2026-06-06T00:00:00.000Z",
    live24h:true, snapshotPlan:{type:"summary"}};
  assert.equal(await store.prepareLive("feed", live.start, live), true);
  const prepared = store.liveWindow;
  const first=await store.maintenanceSlice({stage:"archive",archiveCutoff});
  assert.equal(first.moved,4096);
  assert.equal(store.liveWindow, prepared);
  assert.equal(store.preferLiveDuringCleanup(live), true);
  assert.equal(store.preferLiveDuringCleanup({...live, live24h:false}), false);
  assert.ok(store.archiveCleanup);
  const hot = { start:"2026-06-05T00:00:00.000Z", end:"2026-06-06T00:00:00.000Z", snapshotPlan:{type:"summary"} };
  assert.equal(store.canReadHotDuringCleanup(hot), true);
  assert.equal(store.canReadHotDuringCleanup({...hot, start:day + "T00:00:00.000Z"}), false);
  const bounds = store.dashboardArchiveBounds;
  store.dashboardArchiveBounds = new Map();
  assert.equal(store.canReadHotDuringCleanup(hot), false);
  assert.equal(store.preferLiveDuringCleanup(live), false);
  store.dashboardArchiveBounds = bounds;
  const sql = "SELECT COUNT(*) AS n FROM all_logs WHERE timestamp >= ? AND timestamp < ?";
  const params = [hot.start, hot.end];
  assert.deepEqual(await store.readHotDuringCleanup("get",sql,params,hot),
    await store.dashboardRead("get",sql,params,hot));
  const late=item("new-after-publish",day);
  assert.deepEqual(await store.ingest([rows[5199],late]),{accepted:1,duplicates:1});
  await invariant();
  assert.equal((await store.status()).total,5201);
  await store.close();
  store=new DuckLogStore(options);
  await store.init();
  assert.ok(store.archiveCleanup);
  await invariant();
  assert.equal((await store.maintenanceSlice({stage:"archive",archiveCutoff})).moved,1104);
  assert.equal((await store.status()).hot,1);
  assert.deepEqual(await store.ingest([rows[5199]]),{accepted:0,duplicates:1});
  assert.equal((await store.maintenanceSlice({stage:"archive",archiveCutoff})).moved,1);
  await invariant();
  assert.equal((await store.status()).archiveFiles,1);
  assert.equal((await store.status()).hot,0);
});
