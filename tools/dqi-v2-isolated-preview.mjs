/** Owner-local acceptance harness. This module has no server or normal UI entry point. */
import {copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const files = ['manifest.json','runtime.sqlite','entities.sqlite','assets.sqlite','provenance.sqlite'];
const receiptName = 'active.json';

export function isolatedV2Preview({stateRoot,verifyPreflight,verifySchema,openCandidate,chooseDisplay,trust}) {
  mkdirSync(stateRoot,{recursive:true,mode:0o700});
  let active;
  let pendingRestore = existsSync(join(stateRoot,receiptName));
  let floor = trust.minimumSequence - 1;
  const verify = (root,envelope,index,now,minimumSequence,inspectExpired=false) =>
    verifyPreflight(root,envelope,index,{...trust,now,minimumSequence,inspectExpired});
  const pathFor = (sequence,bundleId) => 'generation-'+sequence+'-'+bundleId;

  function resume(now=Date.now()) {
    if (active) throw Error('DQI_V2_PREVIEW_ALREADY_ACTIVE');
    if (!pendingRestore) return false;
    const file = join(stateRoot,receiptName);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size>128*1024) throw Error('DQI_V2_PREVIEW_RECEIPT');
    const {envelope,index} = JSON.parse(readFileSync(file,'utf8'));
    if (!Number.isSafeInteger(envelope.sequence) || !/^dqi-v2-[0-9a-f]{64}$/.test(envelope.bundle_id))
      throw Error('DQI_V2_PREVIEW_RECEIPT');
    const root = join(stateRoot,pathFor(envelope.sequence,envelope.bundle_id));
    const bytes = Buffer.from(index,'base64');
    const verified = verify(root,envelope,bytes,now,trust.minimumSequence,true);
    if (!verified.current) {
      floor = verified.sequence;
      pendingRestore = false;
      return false;
    }
    verifySchema(root);
    const reader = openCandidate(root,{allowUnsignedCandidate:true,expectedManifestSha256:verified.manifestSha256});
    active = {verified,reader};
    floor = verified.sequence;
    pendingRestore = false;
    return true;
  }

  function install(source,envelope,index,now=Date.now()) {
    if (pendingRestore) throw Error('DQI_V2_PREVIEW_RESTORE_REQUIRED');
    const incoming = verify(source,envelope,index,now,floor+1);
    const stage = mkdtempSync(join(stateRoot,'.stage-'));
    const pointer = join(stateRoot,'.active-'+randomUUID());
    let reader, targetCreated, published = false;
    try {
      if (readdirSync(source).sort().join(',') !== [...files].sort().join(',')) throw Error('DQI_V2_PREVIEW_INVENTORY');
      for (const name of files) copyFileSync(join(source,name),join(stage,name));
      verify(stage,envelope,index,now,floor+1);
      verifySchema(stage);
      const target = join(stateRoot,pathFor(incoming.sequence,incoming.bundleId));
      renameSync(stage,target);
      targetCreated = target;
      reader = openCandidate(target,{allowUnsignedCandidate:true,expectedManifestSha256:incoming.manifestSha256});
      writeFileSync(pointer,JSON.stringify({envelope,index:index.toString('base64')}),{flag:'wx',mode:0o600});
      renameSync(pointer,join(stateRoot,receiptName));
      published = true;
      const previous = active;
      active = {verified:incoming,reader};
      floor = incoming.sequence;
      reader = undefined;
      previous?.reader.close();
      return incoming;
    } finally {
      reader?.close();
      if (targetCreated && !published) rmSync(targetCreated,{force:true,recursive:true});
      rmSync(pointer,{force:true});
      rmSync(stage,{force:true,recursive:true});
    }
  }

  return {
    install,resume,
    resolve(name,{v1=null,core=null,privateMode=true,icons=false,now=Date.now()}={}) {
      if (pendingRestore || (!active && floor>=trust.minimumSequence) || (active && active.verified.expires<=now)) return null;
      const showIcons = !privateMode && icons;
      const hit = chooseDisplay(active?.reader.resolve(name,{icons:showIcons}),v1,core);
      return hit && (showIcons ? hit : {...hit,asset_id:null,logoKey:null,providerLogoKey:null});
    },
    asset(id,{privateMode=true,icons=false,now=Date.now()}={}) {
      return active && active.verified.expires>now && !privateMode && icons ?
        active.reader.asset(id,{icons:true}) : null;
    },
    close() {
      active?.reader.close();
      active = undefined;
    },
  };
}
