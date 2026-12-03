<script lang="ts">
  import ServiceLabel from "./ui/ServiceLabel.svelte";
  import DqiLogDisplay from "./ui/DqiLogDisplay.svelte";
  import { diagnosticLabels, latency, localTime } from "../lib/api";
  import { clientLabel, displayAnswer, displayDomain } from "../lib/privacy";
  let { item, onDetail, privacy = false, location = "" }: { item: any; onDetail: (item: any) => void; privacy?: boolean; location?: string } = $props();
  let answerExpanded = $state(false);
  const answerText = $derived(displayAnswer(item.answer, privacy));
</script>

<article class={`log-card ${item.diagnostic || "normal"}`}>
  <button class="detail-corner" onclick={() => onDetail(item)}>详情</button>
  <ServiceLabel descriptor={item.serviceDisplay} {privacy}/><DqiLogDisplay display={item.dqiDisplay} {privacy}/><div class="log-domain">{displayDomain(item.domain, privacy)}</div>
  <div class="log-meta">{localTime(item.time)} · {clientLabel(item, privacy)}</div>
  {#if item.diagnostic === "cached_failure_response"}
    <div class="failure-link">{item.originalFailureTime ? `关联原始故障：${localTime(item.originalFailureTime)}` : "原始事件不在当前数据范围"}</div>
  {/if}
  <div class="tag-row">
    <span class="tag type">{item.qtype || "—"}</span>
    <span class={`tag diag ${item.diagnostic}`}>{diagnosticLabels[item.diagnostic] || item.diagnostic}</span>
    <span class="tag">{item.responseType || "—"}</span>
    <span class="tag">{item.rcode || "—"}</span>
    <span class:danger={Number(item.responseRtt) >= 2000} class:warn={Number(item.responseRtt) >= 500 && Number(item.responseRtt) < 2000} class="tag">{latency(item.responseRtt)}</span>
  </div>
  <div class="answer" class:expanded={answerExpanded}>
    <span>应答</span><p>{answerText}</p>
    {#if answerText.length > 90}<button onclick={() => answerExpanded = !answerExpanded}>{answerExpanded ? "收起" : "展开"}</button>{/if}
  </div>
  {#if location}<div class="answer-location mobile-location">{location}</div>{/if}
</article>
