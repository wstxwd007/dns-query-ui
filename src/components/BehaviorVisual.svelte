<script lang="ts">
 import {number,localTime} from '../lib/api';
 import {displayDomain} from '../lib/privacy';
 import RecognitionBasis from './RecognitionBasis.svelte';
 import UiPanel from './ui/UiPanel.svelte';
 import UiMetric from './ui/UiMetric.svelte';
 import UiState from './ui/UiState.svelte';
 import ProfileGlyph from './ui/ProfileGlyph.svelte';
 import ServiceIcon from './ui/ServiceIcon.svelte';
 let {client,privacy=false,onOpenLogs=()=>undefined,onServices=()=>undefined,onAnomalies=()=>undefined,windowLabel='当前窗口',comparisonLabel='历史可比窗口'}:
 {client:any;privacy?:boolean;onOpenLogs?:(domain?:string,extra?:Record<string,unknown>)=>void;onServices?:()=>void;onAnomalies?:()=>void;windowLabel?:string;comparisonLabel?:string}=$props();
 let selected=$state('services');
 let detailRegion: HTMLDivElement | undefined;
 const c=$derived(client.current||{}),base=$derived(client.baseline||{});
 const rawServices=$derived((client.serviceGroups?.online??(client.services||[]).filter((s:any)=>s.known&&!s.infrastructure&&!['ad_domain','analytics','telemetry'].includes(s.role))).filter((s:any)=>s.actual>0));
 const services=$derived((()=>{
  const merged=new Map<string,any>();
  for(const item of rawServices){
   const baseKey=String(item.source==='learned'?(item.associationServiceId||item.associationService||item.service):(item.serviceId||item.service)).replace(/\s*相关服务$/,'').trim();
   const prev=merged.get(baseKey);
   if(!prev){
    merged.set(baseKey,{...item,samples:[...(item.samples||[])]});
   }else{
    const primary=prev.source==='learned'&&item.source!=='learned'?item:prev;
    const secondary=primary===prev?item:prev;
    const seen=new Set((primary.samples||[]).map((x:any)=>x.domain));
    const combinedSamples=[...(primary.samples||[]),...(secondary.samples||[]).filter((x:any)=>!seen.has(x.domain))];
    merged.set(baseKey,{...primary,actual:Number(primary.actual||0)+Number(secondary.actual||0),count:Number(primary.count||0)+Number(secondary.count||0),samples:combinedSamples});
   }
  }
  return [...merged.values()].sort((a,b)=>Number(b.actual||0)-Number(a.actual||0));
 })());
 const infrastructure=$derived((client.serviceGroups?.infrastructure??(client.services||[]).filter((s:any)=>s.infrastructure)).filter((s:any)=>s.actual>0));
 const serviceTotal=$derived(services.reduce((n:number,s:any)=>n+Number(s.actual||0),0));
 const infrastructureTotal=$derived(infrastructure.reduce((n:number,s:any)=>n+Number(s.actual||0),0));
 const maximum=$derived(Math.max(c.actual||0,base.expectedActualQueries||0,1));
 const hasBaseline=$derived(Number.isFinite(base.expectedActualQueries));
 const round1=(v:any)=>Math.round(Number(v||0)*10)/10;
 const pct=(v:any)=>Number.isFinite(v)?`${(v*100).toFixed(1)}%`:'—';
 const serviceName=(s:any)=>privacy?'已隐藏服务':s.source==='learned'?`可能关联 ${s.associationService||s.service}`:s.service;
 const sections=$derived([
  {id:'services',title:'网站与服务',value:number(serviceTotal),unit:'次实际解析',hint:services.length?services.slice(0,2).map((s:any)=>serviceName(s)).join(' / '):'暂无明确归属服务',tone:'blue'},
  {id:'infrastructure',title:'云 / CDN / 系统',value:number(infrastructureTotal),unit:'次实际解析',hint:infrastructure.length?infrastructure.slice(0,2).map((s:any)=>serviceName(s)).join(' / '):'暂无基础设施样本',tone:'purple'},
  {id:'history',title:'与历史相比',compactTitle:'历史',compactValue:number(c.actual),value:hasBaseline?`${number(c.actual)} / ${number(round1(base.expectedActualQueries))}`:'基线不足',unit:hasBaseline?'当前 / 可比预期':'',hint:comparisonLabel,tone:'teal'},
  {id:'domains',title:'新域名',compactTitle:'新域名',compactValue:number(c.newDomains),value:number(c.newDomains),unit:'个首次观测域名',hint:`行为新域名率 ${pct(c.behaviorActualNewDomainRate??c.actualNewDomainRate)}`,tone:'amber'},
  {id:'guardian',title:'儿童守护',compactTitle:'守护',compactValue:client.guardianEnabled?'已启用':'未启用',value:client.guardianEnabled?(client.guardian?.attention?'有关注项':'已启用'):'未启用',unit:client.guardianEnabled?`实际风险 ${number(client.guardian?.actualRiskRequests)} 次`:'按原设备配置',hint:'仅基于原守护规则',tone:'purple'},
  {id:'anomalies',title:'异常 / 失败',compactTitle:'异常',compactValue:pct(c.failureRate),value:pct(c.failureRate),unit:'失败率',hint:`NXDOMAIN ${pct(c.nxDomainRate)} · 慢查询 ${pct(c.slowRate)}`,tone:'rose'}
 ]);
 const active=$derived(sections.find(s=>s.id===selected)||sections[0]);
 const activeServices=$derived(selected==='infrastructure'?infrastructure:services);
 const baselineDelta=$derived(hasBaseline&&Number(base.expectedActualQueries)>0?(Number(c.actual||0)-Number(base.expectedActualQueries))/Number(base.expectedActualQueries):null);
 const rankMax=$derived(Math.max(1,...activeServices.slice(0,8).map((service:any)=>Math.max(0,Number(service.actual)||0))));
 const keys=['services','infrastructure','history','domains','guardian','anomalies'];
 function choose(id:string){
  selected=id;
  requestAnimationFrame(()=>{
   const rect=detailRegion?.getBoundingClientRect();
   if(rect && rect.top>window.innerHeight*.72){detailRegion?.scrollIntoView({behavior:'smooth',block:'start'});}
  });
 }
 function keyboard(event:KeyboardEvent,index:number){
  const step=['ArrowRight','ArrowDown'].includes(event.key)?1:['ArrowLeft','ArrowUp'].includes(event.key)?-1:0;
  if(!step&&!['Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?5:(index+step+6)%6;selected=keys[next];
  (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('.profile-zone')[next]?.focus();
 }
</script>
<div class="behavior-visual behavior-portrait">

 <div class="portrait-workspace">
  <div class="portrait-main">
   <UiPanel title="行为画像总览" subtitle={`${windowLabel} · 选择图形区块查看详情`}>
    <div class="profile-zones" role="group" aria-label="行为画像功能分区">
     {#each sections as section,index}<button id={`profile-choice-${section.id}`} class={`profile-zone zone-${section.tone}`} class:chosen={selected===section.id} aria-pressed={selected===section.id} aria-controls="profile-main-detail" aria-label={`${section.title}，${section.value}，${section.unit}，${section.hint}`} tabindex={selected===section.id?0:-1} onclick={()=>choose(section.id)} onkeydown={(event)=>keyboard(event,index)}>
      <span class="zone-title"><ProfileGlyph kind={section.id}/><b><span class="zone-label-full">{section.title}</span><span class="zone-label-compact">{'compactTitle' in section?section.compactTitle:section.title}</span></b><i aria-hidden="true">›</i></span><strong><span class="zone-value-full">{section.value}</span><span class="zone-value-compact">{'compactValue' in section?section.compactValue:section.value}</span></strong><span class="zone-unit">{section.unit}</span><small>{section.hint}</small></button>
     {/each}
    </div>
    <p class="portrait-hint">点击分区查看对应详情</p>
    <details class="portrait-scope"><summary>统计口径与分区说明</summary><p>六个分区是独立功能入口，数量、单位与分母不同，不能相加；块面积只由布局决定。服务横条以当前分区最大项为基准，百分比标签仍按设备实际解析计算。API 有界样本不是全量覆盖率或访问时长。</p></details>
   </UiPanel>
   <div bind:this={detailRegion} id="profile-main-detail" class="profile-main-detail" role="region" aria-labelledby={`profile-choice-${selected}`} data-active-section={selected} tabindex="-1">
    <UiPanel title={active.title} subtitle={active.unit?`${windowLabel} · ${active.value} ${active.unit}`:`${windowLabel} · ${active.value}`}>
     {#if selected==='services'||selected==='infrastructure'}
      <div class="portrait-service-heading"><span>{selected==='services'?'可能关联的主要服务':'云 / CDN / 系统基础设施'}</span><b>{number(selected==='services'?serviceTotal:infrastructureTotal)} 次</b></div>
      <ol class="portrait-ranking visual-ranks">{#each activeServices.slice(0,8) as service,index}<li><div class="portrait-rank-heading"><ServiceIcon {service} {privacy} /><strong>{serviceName(service)}</strong><b>{number(service.actual)} 次</b></div><div class="visual-track"><span style={`width:${c.actual>0?Math.max(3,Math.min(100,Number(service.actual)/rankMax*100)):0}%`}></span></div><small class="portrait-service-percent">占设备实际解析 {c.actual>0?(service.actual/c.actual*100).toFixed(1):'0.0'}%</small>
       <RecognitionBasis samples={service.samples||[]} descriptor={service} {privacy} label="识别依据 / DQI 候选归属" onOpenLogs={(domain)=>onOpenLogs(domain)}/>
      </li>{:else}<li><UiState title="当前分区没有服务样本" detail="未知保持中性；可到服务页查看全部原始分组。"/></li>{/each}</ol><details class="portrait-technical-note"><summary>关于服务统计</summary><p>{selected==='services'?'服务按 DNS 解析关联而非 App 使用时长统计。DQI 候选不改变正式服务计数。':'推送、更新、时间同步及共享 CDN 不证明用户主动使用特定 App。'}</p></details><button class="portrait-action" onclick={onServices}>查看全部服务</button>
     {:else if selected==='history'}
      {#if hasBaseline}<div class="visual-baseline"><div><span>当前实际解析</span><b>{number(c.actual)}</b><i style={`width:${Math.max(0,c.actual||0)/maximum*100}%`}></i></div><div><span>历史可比预期</span><b>{number(round1(base.expectedActualQueries))}</b><i style={`width:${Math.max(0,base.expectedActualQueries)/maximum*100}%`}></i></div></div>{#if baselineDelta!==null}<p class="portrait-history-delta" class:down={baselineDelta<0}>{baselineDelta>=0?'↑':'↓'} {Math.abs(baselineDelta*100).toFixed(1)}% <span>相比历史可比预期</span></p>{/if}<p>{comparisonLabel}</p><p>{client.interpretation?.changes?.[0]||'当前没有明显历史偏移。'}</p>{:else}<UiState title="暂无可比历史基线" detail="积累足够数据后，继续使用原窗口比较。"/>{/if}
      <p class="portrait-detail-note">当前展示窗口汇总对比（不含分时趋势）。</p><button class="portrait-action" onclick={onAnomalies}>查看异常与偏移分</button>
     {:else if selected==='domains'}
      <div class="portrait-domain-summary"><span>新出现域名 <b>{number(c.newDomains)}</b></span><span>行为新域名 <b>{number(c.behaviorActualNewDomains??c.actualNewDomains)}</b></span><span>新域名率 <b>{pct(c.behaviorActualNewDomainRate??c.actualNewDomainRate)}</b></span></div>
      <div class="portrait-domain-meter" aria-label="行为新域名占比"><div class="portrait-domain-meter-fill" style={`width:${Math.min(100,Math.max(0,Number(c.behaviorActualNewDomainRate??c.actualNewDomainRate)||0)*100)}%`}></div></div>
      <p class="portrait-domain-meter-caption">行为新域名率 · 仅使用 API 已提供的分子与分母，不表示风险等级</p>
      <p class="portrait-detail-note">当前只展示 API 提供的有界样本，非全量域名；未知不等于风险。</p>
      <ul class="portrait-domain-list">{#each (client.newDomains||[]).slice(0,8) as domain}<li><button onclick={()=>onOpenLogs(domain.domain)}><strong>{displayDomain(domain.domain,privacy)}</strong><span>{number(domain.actual)} 次实际解析 · 首次 {localTime(domain.firstSeenAt)}</span></button><RecognitionBasis samples={[domain]} descriptor={domain} {privacy} label="识别依据 / DQI 候选归属" onOpenLogs={(name)=>onOpenLogs(name)}/></li>{:else}<li><UiState title="当前没有新域名样本"/></li>{/each}</ul>
     {:else if selected==='guardian'}
      {#if client.guardianEnabled}<p class="portrait-summary">{client.guardian?.summary?.headline}</p><div class="portrait-domain-summary"><span>时段外实际 <b>{number(client.guardian?.outsideScheduleActual)}</b></span><span>实际风险 <b>{number(client.guardian?.actualRiskRequests)}</b></span><span>风险已拦截 <b>{number(client.guardian?.blockedRiskRequests)}</b></span></div><p>允许时段 {client.guardian?.allowedStart}–{client.guardian?.allowedEnd}；候选 DQI 不参与判断。</p><p>{client.guardian?.summary?.conclusion}</p><button class="portrait-action" onclick={onAnomalies}>查看儿童守护依据</button>{:else}<UiState title="本设备未启用儿童守护" detail="沿用原设备配置，候选分类不会自动开启或改变守护。"/>{/if}
     {:else}
      <div class="portrait-domain-summary"><span>失败率 <b>{pct(c.failureRate)}</b></span><span>NXDOMAIN <b>{pct(c.nxDomainRate)}</b></span><span>慢查询 <b>{pct(c.slowRate)}</b></span></div>
      {#if client.reasons?.length}<ul class="portrait-reasons">{#each client.reasons as reason}<li>{reason}</li>{/each}</ul>{:else}<UiState title="当前没有形成偏移原因"/>{/if}
      <div class="portrait-log-actions"><button onclick={()=>onOpenLogs(undefined,{rcode:'ServerFailure'})}>失败查询</button><button onclick={()=>onOpenLogs(undefined,{diagnostic:'nxdomain_all'})}>NXDOMAIN</button><button onclick={()=>onOpenLogs(undefined,{diagnostic:'warning_slow'})}>慢查询</button></div><button class="portrait-action" onclick={onAnomalies}>查看判断依据</button>
     {/if}
    </UiPanel>
   </div>
  </div>
  <aside class="portrait-context" aria-label="当前画像上下文"><UiPanel title="今天关注什么" subtitle={windowLabel}><p>{client.interpretation?.headline||'当前没有需要单独提示的项目。'}</p><p>{client.interpretation?.attention?.[0]||'继续观察原行为与守护结论。'}</p><dl><div><dt>当前实际解析</dt><dd>{number(c.actual)}</dd></div><div><dt>历史可比预期</dt><dd>{hasBaseline?number(round1(base.expectedActualQueries)):'—'}</dd></div></dl><p class="portrait-detail-note">DNS 关联不能证明访问内容、时长或用户主动打开 App。</p></UiPanel></aside>
 </div>
 <details class="portrait-kpi-disclosure"><summary><span>DNS 请求构成</span><small>{number(c.total)} 次请求 · 实际解析 {number(c.actual)} · 策略拦截 {number(c.blocked)}</small></summary>
  <div class="portrait-kpis visual-kpis" aria-label="行为核心指标">
   <UiMetric label="DNS 请求" value={number(c.total)} detail={windowLabel}/><UiMetric label="实际解析" value={number(c.actual)} detail="总查询减策略拦截" tone="blue"/>
   <UiMetric label="策略拦截" value={number(c.blocked)} detail="DNS 策略结果" tone="purple"/><UiMetric label="失败 / NXDOMAIN" value={`${pct(c.failureRate)} / ${pct(c.nxDomainRate)}`} detail="原实际解析分母"/>
  </div>
 </details>
 <details class="visual-conclusion"><summary>原行为结论与说明</summary>{#each client.interpretation?.activity||[] as line}<p>{line}</p>{/each}<p>{client.interpretation?.conclusion}</p></details>
</div>
