<script lang="ts">
  import {refreshIconRevision} from "../lib/icon-revision";
  import { onMount } from "svelte";
  import { apiWithTimeout, localTime, number } from "../lib/api";

  let unified:any=$state(null), unifiedRemote:any=$state(null), legacy:any=$state(null), sourceConfig:any=$state(null);
  let repositoryUrl=$state(""), sourceSaving=$state(false);
  let unifiedError=$state(""), unifiedChecking=$state(false), unifiedSyncing=$state(false), refreshing=$state(false);

  const isoTime=(v:string|undefined|null)=>v?localTime(v):"未记录";
  async function refreshUnified(){
    refreshing=true;
    try{unified=await apiWithTimeout<any>("/api/dqi/unified/status",undefined,6000);}
    catch(e:any){unifiedError=e?.message||"本地统一库状态暂不可用";}
    finally{refreshing=false;}
  }
  async function refreshLegacy(){try{legacy=await apiWithTimeout<any>("/api/dqi/status",undefined,4000);}catch{}}
  async function refreshSourceConfig(){try{sourceConfig=await apiWithTimeout<any>("/api/dqi/unified/source-config",undefined,6000);repositoryUrl=sourceConfig.repositoryUrl||"";}catch{}}
  async function saveSourceConfig(){sourceSaving=true;unifiedError="";try{sourceConfig=await apiWithTimeout<any>("/api/dqi/unified/source-config",{method:"POST",body:JSON.stringify({repositoryUrl})},12000);repositoryUrl=sourceConfig.repositoryUrl||"";await refreshUnified();unifiedRemote=null;}catch(e:any){unifiedError=e?.message||"保存数据源失败";}finally{sourceSaving=false;}}
  async function checkUnified(){
    unifiedChecking=true;unifiedError="";
    try{unifiedRemote=await apiWithTimeout<any>("/api/dqi/unified/remote-check",undefined,30000);}
    catch(e:any){unifiedError=e?.message||"远端 Release 检测失败";}
    finally{unifiedChecking=false;}
  }
  async function syncUnified(){
    unifiedSyncing=true;unifiedError="";
    try{
      await apiWithTimeout<any>("/api/dqi/unified/sync",{method:"POST",body:"{}"},90000);
      await refreshUnified();await refreshIconRevision();await checkUnified();
    }catch(e:any){unifiedError=e?.message||"同步失败，本地旧库保留";await refreshUnified();}
    finally{unifiedSyncing=false;}
  }
  onMount(()=>{void refreshUnified();void refreshLegacy();void refreshSourceConfig();});
</script>

<section class="settings-card compact-settings-card dqi-settings" aria-label="统一 full 数据源">
  <div class="subsection-heading with-count">
    <div><h4>DQI · Unified Full 数据源</h4><p>远端每日融合 V2Fly/DQI DNS 核心分类与 OAF App 目录；使用独立 Ed25519 发布指针验签，内容未变化时只刷新签名，QNAP 每 24 小时检测更新。</p></div>
    <span>{unified?.loaded ? "本地统一库已加载" : unified?.configured ? "等待首次同步" : "尚未启用"}</span>
  </div>
  <div class="dqi-status-overview" aria-label="统一库状态">
    <div><span>DNS 核心规则</span><strong>{unified?.current?.coreRecordCount!=null ? number(unified.current.coreRecordCount) : "—"}</strong><small>已校验候选服务关联</small></div>
    <div><span>App 名录</span><strong>{unified?.current?.appCatalog?.appCount ?? "—"}</strong><small>App Catalog</small></div>
    <div><span>App 域名证据</span><strong>{unified?.current?.appCatalog?.candidateCount ?? "—"}</strong><small>已审核 {unified?.current?.appCatalog?.reviewedCount ?? 0} 条</small></div>
    <div><span>最近检测/同步</span><strong>{unified?.lastAttempt?.status === "success" ? (unified.lastAttempt.unchanged ? "无变化" : "成功") : unified?.lastAttempt?.status === "failed" ? "失败" : unified?.lastAttempt?.status === "running" ? "进行中" : "未记录"}</strong><small>{unified?.lastAttempt?.stage === "cache_reuse" ? "远端未变 · 已复用本地库" : "失败时保留已校验缓存"}</small></div>
  </div>
  <div class="dqi-source-controls">
    <div class="dqi-source-field">
      <label for="dqi-unified-source">GitHub 数据库仓库地址</label>
      <input id="dqi-unified-source" type="url" placeholder="https://github.com/owner/repo" bind:value={repositoryUrl} autocomplete="url" />
      <small>仅接受 GitHub 仓库地址（owner/repo）；服务器使用本地只读 Token。原有固定公钥仍是信任锚，切换仓库不会自动信任新发布者。</small>
      <div class="dqi-source-buttons"><button type="button" class="primary" onclick={saveSourceConfig} disabled={sourceSaving||!repositoryUrl.trim()}>{sourceSaving ? "保存中…" : "保存数据源地址"}</button><span>{sourceConfig?.tokenReady ? "服务器 Token 已就绪" : "服务器尚未配置只读 Token"}</span></div>
    </div>
    <div class="dqi-source-buttons">
      <button type="button" onclick={checkUnified} disabled={unifiedChecking || !unified?.configured}>{unifiedChecking ? "正在检测…" : "检测在线版本"}</button>
      <button type="button" class="primary" onclick={syncUnified} disabled={unifiedSyncing||!unified?.manualSyncAvailable}>{unifiedSyncing ? "下载验证中…" : "下载 / 更新统一库"}</button>
      <button type="button" onclick={refreshUnified} disabled={refreshing}>{refreshing ? "刷新中…" : "刷新状态"}</button>
    </div>
    {#if unifiedRemote}
      <div class="dqi-online-result" role="status"><strong>在线版本 {unifiedRemote.releaseTag}</strong><span>发布时间 {isoTime(unifiedRemote.createdAt)} · {unifiedRemote.downloaded ? (unifiedRemote.pointerRefreshNeeded ? "数据库未变，仅需刷新签名" : "签名及数据库均未变") : "检测到可下载版本"}</span></div>
    {/if}
    {#if unified?.lastOnlineSuccess}
      <p class="dqi-neutral">本地版本：<code>{unified.lastOnlineSuccess.releaseTag}</code> · 最后成功 {isoTime(unified.lastOnlineSuccess.at)} · 下次自动检测 {isoTime(unified?.nextCheckAt)}</p>
    {:else if unified?.nextCheckAt}<p class="dqi-neutral">下次自动检测：{isoTime(unified.nextCheckAt)}</p>{/if}
    {#if unifiedError}<p role="alert" class="dqi-sync-warning">{unifiedError}；原缓存不受影响。</p>{/if}
    {#if unified?.lastAttempt?.status==="failed"}<p class="dqi-sync-warning" role="status">最近在线更新失败：{unified.lastAttempt.errorCode} · 阶段 {unified.lastAttempt.stage}，系统将自动退避重试。{unified.lastAttempt.stage==='tls' ? '请核对 NAS 时间和 CA 信任链。' : ['connect','dns'].includes(unified.lastAttempt.stage) ? '请核对出站网络、代理和防火墙。' : ''}</p>{/if}
    {#if unified?.configured&&unified?.manualSyncAvailable&&unified?.manualSyncMode==="lan-only"}<p class="dqi-neutral">局域网同源自用模式：GitHub Token 仅由服务器使用，不会发送给浏览器；公网访问应配置管理认证。</p>{:else if unified?.configured&&!unified?.manualSyncAvailable}<p class="dqi-neutral">当前页面未通过局域网同源操作限制，仍可等待后台定时更新。</p>{/if}
    {#if unified?.current?.corePreviewVerified}<p class="dqi-neutral">统一包中的 DNS 核心和 App Catalog 均已校验，提供只读候选证据；分类语义仍为候选，不影响儿童守护或风险评分。</p>{/if}
  </div>
  <p class="dqi-neutral" role="status">发布者认证：{unified?.current?.publisher?.authenticated ? (unified.current.publisher.expired ? "Ed25519 已验签 · 本地离线缓存签名已过期" : "Ed25519 已验签 · 仅展示和图标") : "未认证 / 未配置固定公钥 · 不启用可信在线更新"}。儿童守护与风险评分仍使用原规则。</p>
  <details class="dqi-timeline"><summary>查看版本与来源标识</summary><dl class="dqi-sync-status">
    <div><dt>发布类型</dt><dd>Publisher Channel v1 · Ed25519 签名 · 仅 display/icons</dd></div>
    <div><dt>已接受序号</dt><dd>{unified?.acceptedSequence ?? 0}</dd></div>
    <div><dt>发布密钥 ID</dt><dd><code>{unified?.current?.publisher?.keyId || "—"}</code></dd></div>
    <div><dt>签名有效至</dt><dd>{isoTime(unified?.current?.publisher?.expiresAt)}</dd></div>
    <div><dt>本地统一身份</dt><dd><code>{unified?.current?.unifiedId || "—"}</code></dd></div>
    <div><dt>核心分类身份</dt><dd><code>{unified?.current?.coreClassificationId || "—"}</code></dd></div>
    <div><dt>核心库版本</dt><dd>{unified?.current?.coreDatabaseVersion || "—"}</dd></div>
    <div><dt>候选规则限制</dt><dd>已完成 Ed25519 发布来源认证不代表分类准确率；候选数据不能直接作为正式风险结论。</dd></div>
    <div><dt>旧版本离线回退</dt><dd>{legacy?.github?.databaseLoaded ? `原 DQI 本地缓存可用，生成时间 ${isoTime(legacy.github.cache?.generatedAt)}` : "不自动刷新旧版 Artifact"}</dd></div>
  </dl></details>
  {#if legacy?.github?.databaseLoaded}<details class="dqi-timeline"><summary>旧 DQI 已加载（离线缓存）</summary><p>上次在线成功 {isoTime(legacy.github.lastOnlineSuccess?.at)}</p>{#if legacy.github.lastAttempt?.status==='failed'}<p>网络连接 · {legacy.github.lastAttempt.errorCode}</p><p>{legacy.github.lastAttempt.stage==='tls' ? '核对 NAS 时间和 CA 信任链' : '核对出站网络、代理和防火墙'}</p>{/if}<p>未签名候选只读回退</p></details>{/if}
  <details class="dqi-policy-disclosure"><summary>数据来源与安全边界</summary><p>V2Fly 服务域名（经当前映射和质量审核）与本地审核过来源的 OAF App 元信息融合发布；外部 DPI 特征不能直接当作 DNS 请求证据。</p><p>发布者签名状态与分类审核分开验证；签名不代表分类准确或获得儿童守护授权，候选 App 规则不参与儿童守护或自动风险评分。GitHub Release 的版本、哈希、双库结构和 DNS 核心语义必须全部验证，失败时保留上一版。</p></details>
</section>
