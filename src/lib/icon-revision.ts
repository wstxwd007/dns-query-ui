import {writable} from 'svelte/store';
import {apiWithTimeout} from './api';
/** One shared revision request per app refresh, never one request per logo. */
export const iconRevision=writable('');
let pending:Promise<void>|null=null;
export function refreshIconRevision():Promise<void>{
 if(pending)return pending;
 pending=apiWithTimeout<any>('/api/dqi/unified/status',undefined,6000).then(status=>{
  const id=status?.current?.unifiedId;
  if(typeof id==='string'&&/^dqi-unified-[a-f0-9]{64}$/.test(id))iconRevision.set(id);
 }).catch(()=>{}).finally(()=>{pending=null;});
 return pending;
}
