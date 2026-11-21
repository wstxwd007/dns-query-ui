import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import path from 'node:path';
/** @param {string} root */
export function sourceFingerprint(root){
 /** @type {string[]} */
 const files=[];
 /** @param {string} directory */
 const walk=directory=>{for(const entry of readdirSync(path.join(root,directory),{withFileTypes:true})){const relative=path.join(directory,entry.name);if(entry.isDirectory())walk(relative);else if(/\.(svelte|ts|css|svg)$/.test(entry.name))files.push(relative);}};
 walk('src');walk('static');
 for(const entry of readdirSync(root))if(entry.endsWith('.mjs')||['package.json','package-lock.json','index.html','vite.config.ts','svelte.config.js','tsconfig.json','Dockerfile'].includes(entry))files.push(entry);
 const hash=createHash('sha256');for(const name of files.sort()){hash.update(name.replaceAll(path.sep,'/')+'\0');hash.update(readFileSync(path.join(root,name)));hash.update('\0');}
 const uiRevision=hash.digest('hex').slice(0,12);return{version:'v4.11.28',candidate:'v4.11.28-candidate',buildRevision:'r41128-'+uiRevision,uiRevision};
}
/** @param {string} root */
export function readBuildInfo(root){
 try{const info=JSON.parse(readFileSync(path.join(root,'public/build.json'),'utf8'));if(info.version!=='v4.11.28'||info.candidate!=='v4.11.28-candidate'||!/^r41128-[a-f0-9]{12}$/.test(info.buildRevision)||info.buildRevision!=='r41128-'+info.uiRevision)throw Error();return Object.freeze({version:info.version,candidate:info.candidate,buildRevision:info.buildRevision,uiRevision:info.uiRevision});}
 catch{return Object.freeze({version:'v4.11.28',candidate:'v4.11.28-candidate',buildRevision:'unbuilt',uiRevision:null});}
}
