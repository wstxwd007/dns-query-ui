#!/bin/sh
# R3 build/read-only checks only. Does not stop/recreate any container or push images.
set -eu
umask 077
DQI_R3_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
DQI_R3_IMAGE='wstxwd007/dns-query-ui:4.11.27-dqi-github-r3-candidate'
DQI_R3_CONTAINER=${DQI_R3_CONTAINER:-dns-query-ui}
case "${1:-help}" in
  help)
    echo '用法：sh tools/qnap-dqi-r3.sh verify | build | check'
    echo 'verify：在 Node 24 容器运行源码测试/构建/发布校验。build：仅构建新标签。check：只读本机容器状态和匿名样本统计。'
    echo '升级/回退按 docs/dqi-r3/QNAP-UPGRADE.zh-CN.md 在原容器配置中只替换镜像；不改变 /data、网络或环境变量。'
    exit 0 ;;
  verify)
    docker run --rm --network bridge --mount "type=bind,src=$DQI_R3_ROOT,dst=/work" -w /work node:24-alpine \
      sh -ec 'npm ci && npm test && npm run build && npm run verify:release'
    exit 0 ;;
  build)
    docker build --pull=false -t "$DQI_R3_IMAGE" -f "$DQI_R3_ROOT/Dockerfile" "$DQI_R3_ROOT"
    echo 'R3 镜像已构建；当前容器未修改。'
    exit 0 ;;
  check) ;;
  *) echo '未知操作；只支持 verify/build/check。' >&2; exit 1 ;;
esac
docker inspect -f 'IMAGE={{.Config.Image}} STATUS={{.State.Status}} HEALTH={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} RESTART={{.RestartCount}}' "$DQI_R3_CONTAINER"
docker exec -i -w /app "$DQI_R3_CONTAINER" node --input-type=module - <<'NODE'
import {readFileSync} from 'node:fs';
const port=Number(process.env.PORT||80);
if(!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_PORT');
const base='http://127.0.0.1:'+port;
const headers=process.env.APP_USER&&process.env.APP_PASSWORD?{authorization:'Basic '+Buffer.from(process.env.APP_USER+':'+process.env.APP_PASSWORD).toString('base64')}:{};
async function json(endpoint){const response=await fetch(base+endpoint,{headers,signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('HTTP_'+response.status);return response.json();}
try{
  const health=await json('/healthz');
  console.log(JSON.stringify({health:health.status,version:health.version,schemaVersion:health.schemaVersion,node:process.version}));
  const html=readFileSync('public/index.html','utf8');
  const js=readFileSync('public/assets/app-v4.11.27.js','utf8');
  console.log(JSON.stringify({uiAssetRevision:html.match(/\.js\?rev=([a-f0-9]+)/)?.[1]||null,r3UiPresent:js.includes('代表域名样本匹配情况')&&js.includes('candidateOnly')}));
  const status=await json('/api/dqi/status');
  console.log(JSON.stringify({dqiEnabled:status.enabled,mode:status.mode,profile:status.active?.profile||null,
    databaseLoaded:status.github?.databaseLoaded??null,cacheLoadedFrom:status.github?.cache?.loadedFrom||null,
    cacheGeneratedAt:status.github?.cache?.generatedAt||null,lastOnlineSuccessAt:status.github?.lastOnlineSuccess?.at||null,
    lastAttemptStatus:status.github?.lastAttempt?.status||null,lastAttemptStage:status.github?.lastAttempt?.stage||null,
    lastAttemptError:status.github?.lastAttempt?.errorCode||null,trustedClassificationAllowed:status.production?.enableAllowed}));
  const start=performance.now();const behavior=await json('/api/behavior?window=24h');
  const quality=behavior.dqiOverlay?.quality;
  console.log(JSON.stringify({window:'24h',http_ms:Math.round(performance.now()-start),queryCount:behavior.performance?.queryCount,
    dqiOverlay:behavior.dqiOverlay?.status||'off',quality:quality?Object.fromEntries(['sampledTotal','resolved','ambiguous','unmatched','invalid','agree','conflict','candidateOnly'].map(k=>[k,quality[k]])):null,
    note:'unique representative domain samples only; not whole-DNS coverage or accuracy'}));
}catch(error){console.error(/^HTTP_\d+$/.test(error?.message||'')?error.message:'R3_CHECK_FAILED');process.exitCode=1;}
NODE
