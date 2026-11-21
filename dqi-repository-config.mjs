import {existsSync,lstatSync,mkdirSync,renameSync,writeFileSync,readFileSync,unlinkSync} from 'node:fs';
import {normalizePublisherRepository} from './dqi-publisher-channel.mjs';
import {dirname} from 'node:path';
export const DQI_REPOSITORY_CONFIG='/data/dqi-source.json';
export function readDqiRepositoryConfig(file=DQI_REPOSITORY_CONFIG){
  try{
    const st=lstatSync(file);
    if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0||st.size>2048)return null;
    const doc=JSON.parse(readFileSync(file,'utf8'));
    if(doc.format!=='dqi-repository-config-v1')return null;
    const repository=normalizePublisherRepository(doc.repository);
    return {repository,url:'https://github.com/'+repository};
  }catch{return null;}
}
export function writeDqiRepositoryConfig(value,{file=DQI_REPOSITORY_CONFIG}={}){
  const repository=normalizePublisherRepository(value);
  const directory=dirname(file);mkdirSync(directory,{recursive:true,mode:0o700});
  const temp=file+'.'+process.pid+'.tmp';
  try{
    writeFileSync(temp,JSON.stringify({format:'dqi-repository-config-v1',repository})+'\\n',{flag:'wx',mode:0o600});
    renameSync(temp,file);
    return {repository,url:'https://github.com/'+repository};
  }finally{try{unlinkSync(temp);}catch{}}
}
