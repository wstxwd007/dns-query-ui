import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('privacy mode suppresses both known brand logos and textual service labels', () => {
  const icon = source('src/components/ui/ServiceIcon.svelte');
  const label = source('src/components/ui/ServiceLabel.svelte');
  assert.match(icon, /\{#if privacy\}[\s\S]*?service-brand-fallback[\s\S]*?\{:else\}[\s\S]*?<RemoteIcon/);
  assert.match(label, /privacy\s*\?\s*"已隐藏服务"\s*:\s*descriptor\.service/);
  assert.match(label, /<ServiceIcon service=\{descriptor\} \{privacy\}\/>/);
});

test('behavior rankings, device summary and learned vendor labels respect privacy mode', () => {
  const main = source('src/components/Behavior.svelte');
  const visual = source('src/components/BehaviorVisual.svelte');
  assert.match(main, /const readableService = \(service: any\) => privacy \? "已隐藏服务"/);
  assert.match(main, /privacy \? null : service\.vendor/);
  assert.match(main, /privacy \? "主要服务：已隐藏" : `主要：\$\{mainServices\(item\)\}`/);
  assert.match(visual, /const serviceName=\(s:any\)=>privacy\?'已隐藏服务'/);
  assert.match(visual, /<ServiceIcon \{service\} \{privacy\}/);
});

test('app candidates cannot show branded images, display names or source IDs in privacy mode', () => {
  const component = source('src/components/AppCandidateEvidence.svelte');
  assert.match(component, /\{#if privacy\}[\s\S]*?service-brand-fallback[\s\S]*?\{:else\}<RemoteIcon/);
  assert.match(component, /privacy \? "已隐藏服务" : app\.name/);
  assert.match(component, /privacy \? '已隐藏' : \(app\.sourceId\|\|'unknown'\)/);
});

test('DQI attribution and evidence inspector mask identified and candidate services', () => {
  const attribution = source('src/components/DqiAttribution.svelte');
  const evidence = source('src/components/DqiEvidence.svelte');
  const basis = source('src/components/RecognitionBasis.svelte');
  const behavior = source('src/components/Behavior.svelte');
  assert.match(attribution, /privacy = false/);
  assert.match(attribution, /privacy \? '已隐藏服务' : comparison\.builtinService/);
  assert.match(attribution, /privacy \? '可能关联已隐藏服务（候选）'/);
  assert.match(evidence, /privacy \? '已隐藏服务' : selected\.builtinService/);
  assert.match(evidence, /privacy \? '已隐藏' : selected\.dqi\.classificationId/);
  assert.match(evidence, /privacy \? '已隐藏服务' : \(item\.service/);
  assert.match(basis, /privacy \? '已隐藏服务' : \(descriptor\.service/);
  assert.match(basis, /privacy \? '已隐藏' : sample\.dqi\.classificationId/);
  assert.match(basis, /privacy \? '已隐藏规则说明'/);
  assert.match(basis, /<DqiAttribution dqi=\{sample\.dqi\} \{descriptor\} \{privacy\}\/>/);
  assert.equal((behavior.match(/<DqiAttribution [^>]*\{privacy\} \/>/g) || []).length, 2);
});

test('single-layer remote icon fallback and server behavior remain unchanged', () => {
  const remote = source('src/components/ui/RemoteIcon.svelte');
  assert.match(remote, /\{#if !imageReady\}/);
  assert.match(remote, /\{#key firstSrc\}/);
  assert.match(source('src/components/Logs.svelte'), /<DqiLogDisplay descriptor=\{item\.serviceDisplay\} display=\{item\.dqiDisplay\} \{privacy\}\/>/);
  assert.match(source('src/components/LogCard.svelte'), /<DqiLogDisplay descriptor=\{item\.serviceDisplay\} display=\{item\.dqiDisplay\} \{privacy\}\/>/);
  const display=source('src/components/ui/DqiLogDisplay.svelte');
  assert.match(display,/showDqi=\$derived\(!privacy/);
  assert.match(display,/\{:else\}\s*<ServiceLabel \{descriptor\} \{privacy\}\/>/);
  assert.match(source('src/components/Dashboard.svelte'), /<ServiceLabel descriptor=\{item\.serviceDisplay\} \{privacy\}\/>/);
});
