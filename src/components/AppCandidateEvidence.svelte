<script lang="ts">
 import {number} from '../lib/api';
 import {displayDomain} from '../lib/privacy';
 import {appCatalogIcon,appCategoryLabel} from '../lib/app-catalog-icons';
 import RemoteIcon from './ui/RemoteIcon.svelte';
 let {evidence,privacy=false,onOpenLogs=()=>undefined}:{evidence:any;privacy?:boolean;onOpenLogs?:(domain:string)=>void}=$props();
 const apps=$derived(Array.isArray(evidence?.apps)?evidence.apps:[]);
</script>
<section class="behavior-app-candidates" aria-label="统一库 App 候选关联">
 <header><div><h3>App 候选关联 <span class="app-candidate-badge">只读 · 未审核</span></h3>
 <p>仅根据 Unified Full 中的专属域名证据展示；DNS 查询不代表实际打开、使用或使用时长。</p></div><small>有界代表域名 {number(evidence?.inspectedDomains||0)} 个</small></header>
 {#if apps.length}
  <div class="behavior-app-candidate-grid">
   {#each apps as app (app.appId)}
    <article class="behavior-app-candidate-card">
     <div class="app-candidate-heading">
      <span class="service-brand-icon app-candidate-icon" aria-hidden="true">
       {#if privacy}<span class="remote-icon-container"><span class="service-brand-fallback">?</span></span>
       {:else}<RemoteIcon iconKey={app.iconKey} localSlug={appCatalogIcon(app.iconKey)} fallback={String(app.name||'?').trim().slice(0,1)} preferLocal={!!appCatalogIcon(app.iconKey)} fallbackKind={app.category === "shopping" ? "shopping" : app.category === "gaming" ? "gaming" : app.category === "music" ? "music" : app.category === "video" ? "video" : ["social", "messaging"].includes(app.category) ? "social" : "general"} />{/if}
      </span>
      <div><strong>{privacy ? "已隐藏服务" : app.name}</strong><small>{appCategoryLabel(app.category)} · {number(app.sampledDomains)} 个代表域名命中</small></div>
      <span class="app-candidate-tag">候选</span>
     </div>
     <div class="app-candidate-domains">
      {#each app.domains||[] as item (item.domain)}
       <button type="button" onclick={()=>onOpenLogs(item.domain)} title="查看该域名的 DNS 日志">{displayDomain(item.domain,privacy)}<span>日志 ↗</span></button>
      {/each}
     </div>
     <small class="app-candidate-disclaimer">{app.matchMode==='exact'?'精确域名':'后缀域名'}候选 · {app.reviewStatus==='reviewed'?'数据库规则已审核':'规则尚未审核'} · 来源 {privacy ? '已隐藏' : (app.sourceId||'unknown')} · 不计入正式服务统计</small>
    </article>
   {/each}
  </div>
 {:else}<p class="app-candidate-empty">本窗口的代表域名尚未命中专属 App 候选；49 个 App 目录条目不等于 49 个已识别 App。</p>{/if}
 {#if evidence?.partial}<p class="app-candidate-disclaimer">代表域名数量达到查询上限，仅显示部分候选，不能据此计算完整覆盖率。</p>{/if}
</section>
