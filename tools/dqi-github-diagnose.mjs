// Explicit NAS-local read-only online diagnosis. Does not load or export DNS data.
import {diagnoseDqiGitHub} from '../dqi-github-source.mjs';
if(process.argv.slice(2).join(' ')!=='--online'){
  console.log('用法：node /app/tools/dqi-github-diagnose.mjs --online\n显式执行后仅读取 GitHub 候选数据并在临时目录校验，不切换缓存、不上传 DNS 数据。使用当前容器的 DQI_GITHUB_* 配置和本机只读令牌。');
}else{
  const result=await diagnoseDqiGitHub({profile:process.env.DQI_GITHUB_PROFILE==='full'?'full':'cn-priority',dataVersion:process.env.DQI_GITHUB_DATA_VERSION||'0.3.3'});
  console.log(JSON.stringify({...result,runtime:{node:process.version,proxyEnvironmentPresent:Boolean(process.env.HTTPS_PROXY||process.env.https_proxy||process.env.HTTP_PROXY||process.env.http_proxy),nodeEnvironmentProxyEnabled:process.env.NODE_USE_ENV_PROXY==='1',additionalCaConfigured:Boolean(process.env.NODE_EXTRA_CA_CERTS)},realQnap:'NOT TESTED unless operator confirms this command ran locally on NAS'},null,2));
  if(!result.ok)process.exitCode=1;
}
