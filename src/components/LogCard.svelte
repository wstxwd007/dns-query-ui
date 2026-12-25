<script lang="ts">
  import DqiLogDisplay from "./ui/DqiLogDisplay.svelte";
  import { diagnosticLabels, latency, localTime } from "../lib/api";
  import { clientLabel, displayAnswer, displayDomain } from "../lib/privacy";
  import DeviceGlyph from "./DeviceGlyph.svelte";
  import { inferredDeviceType } from "../lib/device-type-display";
  let { item, display, onDetail, privacy = false, location = "", answerExpanded = false,
    onToggleAnswer = () => {}, onRowKeyDown }: {
    item: any; display?: unknown; onDetail: (item: any) => void; privacy?: boolean; location?: string;
    answerExpanded?: boolean; onToggleAnswer?: () => void; onRowKeyDown?: (event: KeyboardEvent) => void;
  } = $props();
  const answerText = $derived(displayAnswer(item.answer, privacy));
</script>

<article class={`log-card ${item.diagnostic || "normal"}`}>
  <button class="detail-corner" onclick={() => onDetail(item)} onkeydown={onRowKeyDown}>详情</button>
  <DqiLogDisplay descriptor={item.serviceDisplay} {display} {privacy}/><div class="log-domain">{displayDomain(item.domain, privacy)}</div>
  <div class="log-meta">{localTime(item.time)} · <span class="log-client-inline"><span class="log-client-device-icon"><DeviceGlyph kind={inferredDeviceType({ deviceType: item.clientDeviceType, note: item.clientNote })} /></span>{clientLabel(item, privacy)}</span></div>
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
    {#if answerText.length > 90}<button onclick={onToggleAnswer} aria-expanded={answerExpanded}>{answerExpanded ? "收起" : "展开"}</button>{/if}
  </div>
  {#if location}<div class="answer-location mobile-location">{location}</div>{/if}
</article>
