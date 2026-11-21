<script lang="ts">
 import RemoteIcon from '../../src/components/ui/RemoteIcon.svelte';
 import {iconRevision} from '../../src/lib/icon-revision';
</script>
<main style="padding:24px">
 <h1>图标组件验收 · 合成状态</h1><p>使用实际 RemoteIcon 组件与生产样式。透明 PNG 是 R4 提供的测试资产，不计入真实品牌覆盖率。</p>
 <div style="display:flex;gap:24px;flex-wrap:wrap">
  <div id="local"><p>YouTube 本地优先</p><span class="service-brand-icon"><RemoteIcon iconKey="youtube" localSlug="youtube" preferLocal fallbackKind="video"/></span></div>
  <div id="remote"><p>透明 PNG 远端优先</p><span class="service-brand-icon"><RemoteIcon iconKey="tencent-maps" localSlug="youtube" fallbackKind="maps"/></span></div>
  <div id="second"><p>远端失败 → 本地</p><span class="service-brand-icon"><RemoteIcon iconKey="missing" localSlug="youtube" fallbackKind="maps"/></span></div>
  <div id="failed"><p>两端失败 → 分类</p><span class="service-brand-icon"><RemoteIcon iconKey="missing" fallbackKind="maps"/></span></div>
 </div>
 <button onclick={()=>iconRevision.set('dqi-unified-'+'a'.repeat(64))}>模拟数据库切换</button>
</main>
