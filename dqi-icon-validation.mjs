/** Bounded static PNG validation, including chunk CRC and decoded scanline size. */
import {inflateSync} from 'node:zlib';
function crc32(buf){let c=~0;for(const b of buf){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (~c)>>>0;}
export function validateIconPng(bytes){
  const bad=()=>{throw Object.assign(new Error('DQI_UNIFIED_ICON_INVALID'),{code:'DQI_UNIFIED_ICON_INVALID'});};
  if(!Buffer.isBuffer(bytes)||bytes.length<57||bytes.length>256*1024||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))bad();
  let offset=8,header=null,ended=false,idat=[],dataEnded=false,palette=false,alpha=false;
  while(offset<bytes.length){
    if(offset+12>bytes.length)bad();const n=bytes.readUInt32BE(offset),type=bytes.toString('ascii',offset+4,offset+8);
    if(n>bytes.length-offset-12||!/^([A-Za-z]{4})$/.test(type)||crc32(bytes.subarray(offset+4,offset+8+n))!==bytes.readUInt32BE(offset+8+n))bad();
    const data=bytes.subarray(offset+8,offset+8+n);
    if(!header&&type!=='IHDR')bad();
    if(type==='IHDR'){
      if(header||n!==13)bad();const width=data.readUInt32BE(0),height=data.readUInt32BE(4),depth=data[8],color=data[9];
      if(width<32||width>256||height<32||height>256||!({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]}[color]||[]).includes(depth)||data[10]||data[11]||data[12])bad();
      header={width,height,depth,color};alpha=[4,6].includes(color);
    }else if(type==='PLTE'){if(palette||idat.length||n<3||n>768||n%3)bad();palette=true;
    }else if(type==='tRNS'){if(idat.length)bad();alpha=true;
    }else if(type==='IDAT'){if(dataEnded)bad();idat.push(data);
    }else if(type==='IEND'){if(n||!idat.length||offset+12!==bytes.length)bad();ended=true;
    }else if(['acTL','fcTL','fdAT'].includes(type)||type[0]===type[0].toUpperCase())bad();
    if(idat.length&&type!=='IDAT')dataEnded=true;offset+=12+n;
  }
  if(!ended||!header||(header.color===3&&!palette))bad();
  const channels={0:1,2:3,3:1,4:2,6:4}[header.color],stride=Math.ceil(header.width*channels*header.depth/8)+1,expected=stride*header.height;
  let decoded;try{decoded=inflateSync(Buffer.concat(idat),{maxOutputLength:expected});}catch{bad();}
  if(decoded.length!==expected)bad();for(let i=0;i<expected;i+=stride)if(decoded[i]>4)bad();
  return {...header,alphaChannel:alpha,bytes:bytes.length};
}
