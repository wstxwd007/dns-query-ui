/** Read-only candidate association worker; no risk score or Guardian side effects. */
import {parentPort,workerData} from 'node:worker_threads';
import {openUnifiedCorePreview} from './dqi-readonly-adapter.mjs';

let reader;
try{
  reader=openUnifiedCorePreview({bundleRoot:workerData.bundleRoot});
  parentPort.postMessage({ready:true,classificationId:reader.classification_id});
}catch(error){parentPort.postMessage({ready:false,errorCode:error.code||'DQI_UNIFIED_READER_FAILED'});}

parentPort.on('message',({id,names,includeEvidence=false,cancel})=>{
  try{
    if(!reader||!Array.isArray(names)||names.length>128)throw new Error('DQI_UNIFIED_BATCH_INVALID');
    const results=[];
    for(let i=0;i<names.length;i+=32){
      if(Atomics.load(cancel,0))return parentPort.postMessage({id,cancelled:true});
      results.push(...reader.matchBatch(names.slice(i,i+32),{includeEvidence:includeEvidence===true}));
    }
    if(Atomics.load(cancel,0))return parentPort.postMessage({id,cancelled:true});
    parentPort.postMessage({id,results});
  }catch(e){parentPort.postMessage({id,errorCode:e.code||'DQI_UNIFIED_READER_FAILED'});}
});
process.on('exit',()=>reader?.close());
