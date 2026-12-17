/* Bounded ZIP32 reader/writer for local PPTX. No extraction to arbitrary paths. */
'use strict';
const fsp = require('node:fs/promises');
const zlib = require('node:zlib');
const { Readable, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const crypto = require('node:crypto');

const MiB=1024*1024;
const BAD=()=>error(422,'지원 범위 밖이거나 손상된 PPTX 패키지입니다. 원본은 그대로입니다.');
const error=(status,message)=>Object.assign(Error(message),{status});
const utf8=new TextDecoder('utf-8',{fatal:true});
const table=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;
  return n>>>0;
});
function crc32(bytes,previous=0){
  if(zlib.crc32)return zlib.crc32(bytes,previous);
  let n=previous^0xffffffff;for(const b of bytes)n=table[(n^b)&255]^(n>>>8);
  return (n^0xffffffff)>>>0;
}
async function exact(h, offset, size) {
  const buf=Buffer.allocUnsafe(size);
  for(let i=0;i<size;){
    const {bytesRead}=await h.read(buf,i,size-i,offset+i);
    if(!bytesRead)throw BAD();
    i+=bytesRead;
  }
  return buf;
}
function textName(buf,flags){
  let name;
  try {
    if(!(flags&0x800)&&buf.some(n=>n>127))throw BAD();
    name=utf8.decode(buf);
  }catch{throw BAD();}
  if(!name||name.length>1024||/[\\:\x00-\x1f\x7f]/.test(name)||
     name.replace(/\/$/,'').split('/').some(n=>!n||n==='.'||n==='..'))throw BAD();
  return name;
}
async function openPackage(file,maxBytes){
  const handle=await fsp.open(file,'r');
  try {
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size<22)throw BAD();
    if(stat.size>maxBytes)throw error(413,'한 장 편집에서 지원하는 PPTX 용량을 넘습니다. 원본은 그대로입니다.');
    const tailSize=Math.min(stat.size,65557),start=stat.size-tailSize,tail=await exact(handle,start,tailSize);
    let i=tail.length-22;
    for(;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length)break;
    if(i<0||tail.readUInt32LE(i+4)!==0)throw BAD();
    const count=tail.readUInt16LE(i+10),cdsize=tail.readUInt32LE(i+12),cdoff=tail.readUInt32LE(i+16);
    if(tail.readUInt16LE(i+8)!==count||!count||count>16000||cdsize>12*MiB||cdoff+cdsize!==start+i)throw BAD();
    const cd=await exact(handle,cdoff,cdsize), entries=new Map(), names=new Set(), ordered=[];
    let total=0, at=0;
    for(let n=0;n<count;n++){
      if(at+46>cd.length||cd.readUInt32LE(at)!==0x02014b50)throw BAD();
      const flags=cd.readUInt16LE(at+8),method=cd.readUInt16LE(at+10),crc=cd.readUInt32LE(at+16);
      const packed=cd.readUInt32LE(at+20),size=cd.readUInt32LE(at+24),nl=cd.readUInt16LE(at+28);
      const len=46+nl+cd.readUInt16LE(at+30)+cd.readUInt16LE(at+32),pos=cd.readUInt32LE(at+42);
      if(at+len>cd.length||nl>1024||!nl||flags&~0x080e||(method!==0&&method!==8)||
         cd.readUInt16LE(at+34)!==0||pos+30+nl+packed>cdoff||(method===0&&packed!==size)||
         (cd.readUInt32LE(at+38)>>>28)===0xa||size>768*MiB)throw BAD();
      const rawName=cd.subarray(at+46,at+46+nl),name=textName(rawName,flags),fold=name.toLowerCase();
      if(names.has(fold)||fold.startsWith('_xmlsignatures/')||/vbaProject\.bin$/i.test(name))throw BAD();
      names.add(fold);total+=size;
      if(total>4*1024*MiB)throw BAD();
      const x={name,rawName,flags,method,crc,packed,size,pos,central:cd.subarray(at,at+len)};
      entries.set(name,x); ordered.push(x); at+=len;
    }
    if(at!==cd.length)throw BAD();
    const sorted=ordered.slice().sort((a,b)=>a.pos-b.pos);
    if(sorted[0].pos!==0)throw BAD();
    sorted.forEach((x,k)=>{x.limit=sorted[k+1]?.pos??cdoff;});
    const fileChanged=()=>error(409,'원본 또는 저장한 편집 파일이 바뀌었습니다. 다시 선택해 주세요.');
    async function guard(){
      const a=await handle.stat(), b=await fsp.stat(file).catch(()=>null);
      if(!b||a.ino!==stat.ino||a.dev!==stat.dev||a.size!==stat.size||a.mtimeMs!==stat.mtimeMs||
        a.ctimeMs!==stat.ctimeMs||b.ino!==a.ino||b.dev!==a.dev||b.size!==a.size||
        b.mtimeMs!==a.mtimeMs||b.ctimeMs!==a.ctimeMs)throw fileChanged();
    }
    async function layout(x){
      if(x.data!==undefined)return x;
      const local=await exact(handle,x.pos,30+x.rawName.length);
      if(local.readUInt32LE(0)!==0x04034b50||local.readUInt16LE(6)!==x.flags||
         local.readUInt16LE(8)!==x.method||local.readUInt16LE(26)!==x.rawName.length||
         !local.subarray(30).equals(x.rawName))throw BAD();
      const data=x.pos+local.length+local.readUInt16LE(28),end=data+x.packed;
      if(end>x.limit)throw BAD();
      if(x.flags&8){
        const dl=x.limit-end;
        // No ZIP64 data descriptors or decorative bytes between members in this scoped writer.
        if(dl!==12&&dl!==16)throw BAD();
        const d=await exact(handle,end,dl),off=dl-12;
        if((off&&d.readUInt32LE(0)!==0x08074b50)||d.readUInt32LE(off)!==x.crc||
          d.readUInt32LE(off+4)!==x.packed||d.readUInt32LE(off+8)!==x.size)throw BAD();
      }else if(end!==x.limit||local.readUInt32LE(14)!==x.crc||
          local.readUInt32LE(18)!==x.packed||local.readUInt32LE(22)!==x.size)throw BAD();
      x.data=data;
      return x;
    }
    async function* chunks(from,to){
      for(let pos=from;pos<to;){
        const n=Math.min(512*1024,to-pos);
        yield await exact(handle,pos,n);pos+=n;
      }
    }
    async function read(name,limit,collect){
      const x=entries.get(name);
      if(!x||x.name.endsWith('/'))throw BAD();
      if(x.size>limit||x.packed>limit+128*1024)throw error(413,'선택한 장의 연결 부품이 너무 큽니다. 원본은 그대로입니다.');
      await layout(x);
      if(!x.packed){
        if(x.size!==0||x.crc!==0||x.method!==0)throw BAD();
        return collect?Buffer.alloc(0):crypto.createHash('sha256').digest('hex');
      }
      const parts=[],hash=crypto.createHash('sha256');
      let count=0,crc=0;
      const sink=new Writable({write(chunk,_,done){
        count+=chunk.length;
        if(count>limit||count>x.size)return done(BAD());
        crc=crc32(chunk,crc);
        if(collect)parts.push(chunk);else hash.update(chunk);
        done();
      }});
      const source=Readable.from(chunks(x.data,x.data+x.packed));
      try {
        if(x.method===8)await pipeline(source,zlib.createInflateRaw(),sink);
        else await pipeline(source,sink);
      }catch(e){if(e.status)throw e;throw BAD();}
      if(count!==x.size||crc!==x.crc)throw BAD();
      return collect?Buffer.concat(parts,count):hash.digest('hex');
    }
    return {entries,ordered,fileBytes:stat.size, comment:tail.subarray(i+22),
      guard,close:()=>handle.close(),read,
      async raw(x){await layout(x);return chunks(x.pos,x.limit);},
      async fingerprint(){
        await guard();
        const hash=crypto.createHash('sha256');
        for await(const buf of chunks(0,stat.size))hash.update(buf);
        await guard();return {size:stat.size,sha256:hash.digest('hex')};
      },
      // Compatible with the existing presentation/semantic validator.
      file(name){
        const x=entries.get(name);
        return x&&!name.endsWith('/')?{_data:{uncompressedSize:x.size},async:async(format)=>{
          const data=await read(name,12*MiB,true);
          if(format!=='string')return data;
          try{return utf8.decode(data);}catch{throw BAD();}
        }}:null;
      },
      partHash:(name)=>entries.has(name)?read(name,32*MiB,false):null,
    };
  }catch(e){await handle.close().catch(()=>{});throw e;}
}
function newPart(name,input){
  // Rewritten XML is small, and stored rather than recompressed to keep the write bounded.
  const nm=Buffer.from(name),bytes=Buffer.from(input),crc=crc32(bytes);
  const local=Buffer.alloc(30+nm.length),central=Buffer.alloc(46+nm.length);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);
  local.writeUInt16LE(0x21,12);local.writeUInt32LE(crc,14);
  local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(nm.length,26);nm.copy(local,30);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);
  central.writeUInt16LE(0x800,8);central.writeUInt16LE(0x21,14);central.writeUInt32LE(crc,16);
  central.writeUInt32LE(bytes.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(nm.length,28);nm.copy(central,46);
  return {local,central,bytes};
}
async function writePackage(original,dest,{parts=original.ordered,rewrite=new Map(),maxBytes,keepComment=false}){
  let h, bytes=0, created=false;const cd=[];
  const hash=crypto.createHash('sha256');
  try{
    await original.guard();h=await fsp.open(dest,'wx',0o600);created=true;
    async function append(buf){
      if(bytes+buf.length>maxBytes)throw error(413,'편집 패키지의 한도를 넘습니다. 기존 파일은 그대로입니다.');
      for(let written=0;written<buf.length;){
        const {bytesWritten}=await h.write(buf,written,buf.length-written,bytes+written);
        if(!bytesWritten)throw error(507,'결과 파일을 끝까지 쓰지 못했습니다.');
        written+=bytesWritten;
      }
      bytes+=buf.length;hash.update(buf);
    }
    for(const x of parts){
      const next=rewrite.has(x.name)?newPart(x.name,rewrite.get(x.name)):null;
      const central=Buffer.from(next?.central||x.central);
      central.writeUInt32LE(bytes,42);cd.push(central);
      if(next){await append(next.local);await append(next.bytes);}
      else for await(const chunk of await original.raw(x))await append(chunk);
    }
    const cdStart=bytes;
    for(const central of cd)await append(central);
    const end=Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);end.writeUInt16LE(cd.length,8);end.writeUInt16LE(cd.length,10);
    end.writeUInt32LE(bytes-cdStart,12);end.writeUInt32LE(cdStart,16);
    const comment=keepComment?original.comment:Buffer.alloc(0);
    end.writeUInt16LE(comment.length,20);
    await append(end);await append(comment);
    await original.guard();await h.sync();
    return {bytes,sha256:hash.digest('hex')};
  }catch(e){
    if(h){await h.close().catch(()=>{});h=null;}
    if(created)await fsp.unlink(dest).catch(()=>{});throw e;
  }finally{if(h)await h.close();}
}
module.exports={openPackage,writePackage,MiB,error};
