/* Private desktop workspace. Random bridge ports carry no persistent browser state. */
'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const webVendor = require('./web-vendor');
const JSZip = require(webVendor.jszipPath());
const editorEnvelope = require(path.join(webVendor.webDir(),'js','pptx-envelope.js'));

const MAX_ARCHIVE = 128 * 1024 * 1024;
const MAX_PROJECT = editorEnvelope.LIMIT;
const XML_MAX = 12 * 1024 * 1024;
const ID = /^native_[a-f0-9]{32}$/;
const STATE = /^(?:doc|doc\.meta|snap\.[a-zA-Z0-9_.-]{1,96})$/;
const SLIDE = /^ppt\/slides\/[a-zA-Z0-9_-]+\.xml$/;
const E = (status, message) => Object.assign(new Error(message), { status });
const conflict = () => E(409, '원본 PPTX가 바뀌었거나 없어졌습니다. 기존 파일은 건드리지 않았습니다. 변경된 원본을 다시 열어 주세요.');
const SHA = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const key = () => 'native_' + crypto.randomBytes(16).toString('hex');

async function metadata(file) {
  const hash = crypto.createHash('sha256');
  const handle = await fsp.open(file, 'r');
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size <= 0 || before.size > MAX_ARCHIVE) throw E(413, '원본 PPTX 크기가 지원 범위를 벗어났습니다.');
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk); size += chunk.length;
      if (size > MAX_ARCHIVE) throw E(413, '원본 PPTX 크기가 지원 범위를 벗어났습니다.');
    }
    const after = await handle.stat();
    const current = await fsp.stat(file);
    if (before.size !== size || after.size !== size || before.mtimeMs !== after.mtimeMs ||
        current.ino !== after.ino || current.dev !== after.dev || current.mtimeMs !== after.mtimeMs) throw conflict();
    return { size, sha256: hash.digest('hex') };
  } finally { await handle.close(); }
}
const same = (a,b) => a && b && a.sha256 === b.sha256 && a.size === b.size;

async function zipAt(file) {
  const size=(await fsp.stat(file)).size;
  if (size <= 0 || size > MAX_ARCHIVE) throw E(413, 'PPTX 파일은 최대 128MiB까지 준비할 수 있습니다.');
  try {
    const zip=await JSZip.loadAsync(await fsp.readFile(file));
    if (!zip.file('ppt/presentation.xml') || !zip.file('[Content_Types].xml')) throw new Error('not PPTX');
    if (Object.keys(zip.files).some(n => /^_xmlsignatures\//i.test(n))) throw new Error('signed PPTX');
    return zip;
  } catch (_) { throw E(422, '원본 PPTX의 패키지를 읽을 수 없어 보존 편집을 중단했습니다.'); }
}

async function xml(zip, name, required = true) {
  const file=zip.file(name);
  if (!file) {
    if (required) throw E(422, 'PPTX 원본에 필수 부품이 없습니다: ' + name);
    return '';
  }
  if (file._data && file._data.uncompressedSize > XML_MAX) throw E(413, '선택 장의 XML이 너무 큽니다.');
  const value=await file.async('string');
  if (value.length>XML_MAX || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(value)) throw E(422, '안전하게 읽을 수 없는 PPTX XML입니다.');
  return value;
}

function attributes(tag) {
  const out=Object.create(null);
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]]=m[2]??m[3];
  return out;
}
function escaped(s) { return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); }
function decode(s){
  return String(s||'').replace(/&(?:amp|lt|gt|quot|apos);/g,a=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[a]));
}
function relPart(part){return path.posix.join(path.posix.dirname(part),'_rels',path.posix.basename(part)+'.rels');}
function rels(text, part){
  const out=new Map();
  for(const m of text.matchAll(/<(?:[\w-]+:)?Relationship(?=\s)[^<>]*\/>/g)){
    const a=attributes(m[0]);
    if(!a.Id || !a.Type || !a.Target || out.has(a.Id)) throw E(422,'PPTX 연결 목록을 해석할 수 없습니다.');
    const external=a.TargetMode==='External';
    const href=decode(a.Target);
    if(!external && /\\|[\x00-\x1f]/.test(href))throw E(422,'지원하지 않는 PPTX 내부 연결입니다.');
    const target=external?href:href.startsWith('/')?href.slice(1):path.posix.normalize(path.posix.join(path.posix.dirname(part),href));
    if(!external && (target.startsWith('../')||target.startsWith('/')))throw E(422,'PPTX 내부 연결이 범위를 벗어납니다.');
    out.set(a.Id,{type:a.Type,target,external});
  }
  return out;
}
async function presentation(zip) {
  const raw=await xml(zip,'ppt/presentation.xml');
  const list=/<(?:[\w-]+:)?sldIdLst(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?sldIdLst\s*>/.exec(raw);
  if(!list)throw E(422,'PPTX의 슬라이드 순서를 읽을 수 없습니다.');
  const links=rels(await xml(zip,'ppt/_rels/presentation.xml.rels'),'ppt/presentation.xml');
  const entries=Array.from(list[1].matchAll(/<(?:[\w-]+:)?sldId(?=\s)[^<>]*\/>/g),m=>{
    const a=attributes(m[0]);
    const id=a['r:id'] || Object.entries(a).find(([n])=>n.endsWith(':id'))?.[1];
    const part=links.get(id);
    if(!part || part.external || !part.type.endsWith('/slide') || !SLIDE.test(part.target)||!zip.file(part.target))throw E(422,'PPTX의 실제 슬라이드 경로를 알 수 없습니다.');
    return {tag:m[0],part:part.target};
  });
  if(!entries.length || new Set(entries.map(item=>item.part)).size!==entries.length)throw E(422,'PPTX의 슬라이드 순서가 모호합니다.');
  const dimensions=attributes(/<(?:[\w-]+:)?sldSz(?=\s)[^<>]*\/>/.exec(raw)?.[0]||'');
  if(!/^\d+$/.test(dimensions.cx||'') || !/^\d+$/.test(dimensions.cy||''))throw E(422,'PPTX 슬라이드 크기를 확인할 수 없습니다.');
  return {raw,list,entries,dimensions};
}
function streamZip(zip,file){
  // The bundled JSZip can stream the original compressed bytes directly when
  // the compression mode is unchanged. Don't deflate already packed images or
  // inflate native deflated payloads again just to edit one small XML part.
  zip.forEach((_,part)=>{
    const mode=part._data?.compression?.magic;
    if(mode==='\x00\x00')part.options.compression='STORE';
    if(mode==='\x08\x00')part.options.compression='DEFLATE';
  });
  let written=0;
  const capacity=new Transform({transform(chunk,encoding,done){
    written+=chunk.length;
    if(written>MAX_ARCHIVE)return done(E(413,'편집용 PPTX 패키지가 128MiB를 넘어 준비하지 않았습니다. 원본은 그대로입니다.'));
    done(null,chunk);
  }});
  // Still write to disk as a stream, but omit a descriptor for each file.
  // With reusable compressed parts this avoids growing a valid near-limit archive
  // past the same cap used for opening or accepting the user's PowerPoint save.
  return pipeline(zip.generateNodeStream({compression:'DEFLATE',streamFiles:false}),capacity,fs.createWriteStream(file,{flags:'wx',mode:0o600}));
}
function linksIn(text){
  const aliases=Array.from(text.matchAll(/xmlns:([\w-]+)\s*=\s*["'](?:http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships|http:\/\/purl\.oclc\.org\/ooxml\/officeDocument\/relationships)["']/g),m=>escaped(m[1]));
  if(!aliases.length) return null;
  return new RegExp('(\\s(?:'+aliases.join('|')+'):(?:id|embed|link)\\s*=\\s*["\'])([^"\']+)(["\'])','g');
}
async function notes(zip, maps, strip){
  const n=Array.from(maps.values()).find(r=>r.type.endsWith('/notesSlide')&&!r.external);
  const raw=n?await xml(zip,n.target):'';
  const body=strip?strip(raw):raw;
  return Array.from(body.matchAll(/<(?:[\w-]+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:[\w-]+:)?t\s*>/g),m=>decode(m[1])).join('\n');
}
async function partHash(zip, name) {
  if(typeof zip.partHash==='function')return zip.partHash(name);
  const f=zip.file(name);
  if(!f)return null;
  if(f._data&&f._data.uncompressedSize>MAX_ARCHIVE)throw E(413,'연결된 미디어가 너무 큽니다.');
  return SHA(await f.async('nodebuffer'));
}

/** Existing layout, theme, relationships and notes stay in the original ZIP.
 *  Unrelated OOXML never enters the reconstructed slide. RIds can change in the
 *  editor; map them back only if the pre-existing target is unambiguously equal. */
async function replacement(original,draft,oldPart,newPart,officeSave=null){
  const oldXml=await xml(original,oldPart),newXml=await xml(draft,newPart);
  const A=rels(await xml(original,relPart(oldPart),false),oldPart),B=rels(await xml(draft,relPart(newPart),false),newPart);
  let compatibility=false;
  if(await notes(original,A)!==await notes(draft,B)){
    if(!officeSave||await notes(original,A,officeSave.stripSlideNumberFields)!==await notes(draft,B,officeSave.stripSlideNumberFields)){
      throw E(422,'발표자 노트가 변경되었습니다. 이 보존 편집에서는 노트를 그대로 유지합니다.');
    }
    compatibility=true;
  }
  const originalLayout=Array.from(A.values()).find(r=>r.type.endsWith('/slideLayout'));
  const editedLayout=Array.from(B.values()).find(r=>r.type.endsWith('/slideLayout'));
  const badLayout=()=>E(422,'마스터·슬라이드 레이아웃이 달라져 원본 보존 편집을 적용할 수 없습니다.');
  if(!originalLayout||!editedLayout)throw badLayout();
  if(await partHash(original,originalLayout.target)!==await partHash(draft,editedLayout.target)){
    if(!officeSave||!officeSave.sameLayout(await xml(original,originalLayout.target),await xml(draft,editedLayout.target)))throw badLayout();
    compatibility=true;
  }
  const origRx=linksIn(oldXml), editRx=linksIn(newXml);
  const originalLinks=new Map();
  if(origRx)for(const m of oldXml.matchAll(origRx)){
    const rel=A.get(m[2]); if(rel&&(rel.external||rel.type.endsWith('/slide')))originalLinks.set(m[2],(originalLinks.get(m[2])||0)+1);
  }
  const ids=new Map(), foundLinks=new Map();
  if(editRx)for(const m of newXml.matchAll(editRx)){
    const rel=B.get(m[2]);
    if(!rel)throw E(422,'편집본에 끊어진 내부 연결이 있습니다.');
    let id=ids.get(m[2]);
    if(!id){
      const matching=[];
      for(const [oldId,prev] of A){
        if(prev.type!==rel.type || prev.external!==rel.external)continue;
        if(rel.external){
          if(prev.target===rel.target)matching.push(oldId);
        }else if(rel.type.endsWith('/slide')){
          // Same target path after one-slide exposure; renamed links are never guessed.
          if(prev.target===rel.target && await partHash(original,prev.target)===await partHash(draft,rel.target))matching.push(oldId);
        }else{
          const srcHash=await partHash(original,prev.target);
          if(srcHash && srcHash===await partHash(draft,rel.target))matching.push(oldId);
        }
      }
      if(matching.length>1 && matching.includes(m[2]))id=m[2];
      else if(matching.length===1)id=matching[0];
      if(!id)throw E(422,'새 미디어 또는 연결 변경은 이 원본 보존 편집에서 지원하지 않습니다. 편집 파일은 남겨 두었습니다.');
      ids.set(m[2],id);
    }
    if(originalLinks.has(id))foundLinks.set(id,(foundLinks.get(id)||0)+1);
  }
  for(const [id,count] of originalLinks)if(foundLinks.get(id)!==count)throw E(422,'기존 슬라이드 링크가 바뀌어 적용하지 않았습니다.');
  const mapped=editRx?newXml.replace(editRx,(_,prefix,id,suffix)=>prefix+ids.get(id)+suffix):newXml;
  if(!compatibility)return mapped;
  const result=officeSave.originalWithOneText(oldXml,mapped);
  officeSave.onTextOnly?.();
  return result;
}

async function createWorkspace(workRoot){
  const root=path.join(workRoot,'workspace-v1'), sourceDir=path.join(root,'archives'), stateDir=path.join(root,'state');
  await fsp.mkdir(sourceDir,{recursive:true,mode:0o700}); await fsp.mkdir(stateDir,{recursive:true,mode:0o700});
  async function space(expected){
    if(!fsp.statfs)return;
    const available=await fsp.statfs(root);
    if(available.bavail*available.bsize < expected+16*1024*1024)throw E(507,'로컬 여유 공간이 부족합니다. 기존 자료는 지우지 않았습니다.');
  }
  function files(id){
    if(!ID.test(id))throw E(404,'원본 보관을 찾을 수 없습니다.');
    return {bin:path.join(sourceDir,id+'.pptx'),info:path.join(sourceDir,id+'.json')};
  }
  async function atomic(dest,data){
    const tmp=dest+'.'+crypto.randomBytes(8).toString('hex');
    let h;
    try{
      h=await fsp.open(tmp,'wx',0o600);
      await h.writeFile(data); await h.sync(); await h.close(); h=null;
      await fsp.rename(tmp,dest);
    }finally{
      if(h)await h.close().catch(()=>{});
      await fsp.unlink(tmp).catch(()=>{});
    }
  }
  async function writeArchive(stream, name, inputPath, editorBudget=false){
    const id=key(), {bin,info}=files(id);
    const partial=bin+'.partial';
    const digest=crypto.createHash('sha256');
    let size=0;
    try{
      await pipeline(stream,new Transform({transform(chunk,enc,cb){
        size+=chunk.length;
        if(size>MAX_ARCHIVE)return cb(E(413,'PPTX 파일은 최대 128MiB까지 보관할 수 있습니다.'));
        digest.update(chunk);cb(null,chunk);
      }}),fs.createWriteStream(partial,{flags:'wx',mode:0o600}));
      const original={sha256:digest.digest('hex'),size};
      if(!size)throw E(422,'원본 PPTX가 비어 있습니다.');
      if(inputPath&&!same(original,await metadata(inputPath).catch(()=>null)))throw conflict();
      const archive=await zipAt(partial);
      if(editorBudget)editorEnvelope.checkImages(archive);
      const parsed=await presentation(archive);
      const handle=await fsp.open(partial,'r');
      try{await handle.sync();}finally{await handle.close();}
      await fsp.rename(partial,bin);
      const record={id,name:path.basename(String(name||'source.pptx')),file:original,sourcePath:inputPath||null,sourceFingerprint:inputPath?original:null,paths:parsed.entries.map(e=>e.part)};
      await atomic(info,JSON.stringify(record));
      return {id,name:record.name,size,sha256:original.sha256,paths:record.paths};
    }catch(err){
      await fsp.unlink(partial).catch(()=>{}); await fsp.unlink(bin).catch(()=>{});
      throw err;
    }
  }
  async function readArchive(id,{verify=false}={}){
    const {bin,info}=files(id); let rec;
    try{rec=JSON.parse(await fsp.readFile(info,'utf8'));}catch(_){throw E(404,'원본 보관을 찾을 수 없습니다. PPTX를 다시 열어 주세요.');}
    if(rec.id!==id||!rec.file||!Array.isArray(rec.paths))throw E(409,'원본 보관 기록을 읽을 수 없습니다.');
    const current=await metadata(bin).catch(()=>null);
    if(!same(rec.file,current))throw E(409,'보관한 원본의 바이트가 바뀌었거나 없어졌습니다. 파일을 다시 열어 주세요.');
    if(verify&&rec.sourcePath&&!same(rec.sourceFingerprint,await metadata(rec.sourcePath).catch(()=>null)))throw conflict();
    return {bin,rec};
  }
  async function oneVisible(id, slide, dest){
    const base=await readArchive(id,{verify:true});
    await space(base.rec.file.size);
    const zip=await zipAt(base.bin);
    const order=await presentation(zip);
    const entry=order.entries.find(x=>x.part===slide);
    if(!entry)throw E(422,'요청한 원본 슬라이드를 찾을 수 없습니다.');
    const at=order.list.index+order.list[0].indexOf('>')+1;
    zip.file('ppt/presentation.xml',order.raw.slice(0,at)+entry.tag+order.raw.slice(at+order.list[1].length),{createFolders:false});
    await streamZip(zip,dest);
    return base.rec.file;
  }
  async function commit(id, slide, draftFile, expectedHash){
    const base=await readArchive(id,{verify:true});
    await space(base.rec.file.size);
    const edited=await metadata(draftFile);
    if(edited.sha256!==expectedHash)throw E(409,'PowerPoint 저장본이 다시 바뀌었습니다. 저장이 끝난 뒤 다시 가져오세요.');
    const original=await zipAt(base.bin), draft=await zipAt(draftFile);
    const a=await presentation(original),b=await presentation(draft);
    if(b.entries.length!==1 || !a.entries.some(x=>x.part===slide) ||
      a.dimensions.cx!==b.dimensions.cx || a.dimensions.cy!==b.dimensions.cy)throw E(422,'편집본에 하나의 호환되는 슬라이드만 있어야 합니다.');
    const nextXml=await replacement(original,draft,slide,b.entries[0].part);
    if(nextXml===await xml(original,slide))throw E(409,'선택한 슬라이드의 실제 내용이 바뀌지 않았습니다.');
    original.file(slide,nextXml,{createFolders:false});
    const nextId=key(),out=files(nextId),partial=out.bin+'.partial';
    try{
      await streamZip(original,partial);
      await readArchive(id,{verify:true});
      if(!same(edited,await metadata(draftFile)))throw E(409,'저장본이 다시 바뀌어 적용하지 않았습니다.');
      const merged=await metadata(partial);
      const handle=await fsp.open(partial,'r');
      try{await handle.sync();}finally{await handle.close();}
      await fsp.rename(partial,out.bin);
      await atomic(out.info,JSON.stringify({...base.rec,id:nextId,file:merged}));
      return {id:nextId,name:base.rec.name,slidePath:slide,sha256:merged.sha256,bytes:merged.size,unchanged:a.entries.length-1};
    }catch(err){await fsp.unlink(partial).catch(()=>{});await fsp.unlink(out.bin).catch(()=>{});throw err;}
  }

  let writes=Promise.resolve();
  const statePath=(k)=>{if(!STATE.test(k))throw E(404,'저장 항목을 찾을 수 없습니다.'); return path.join(stateDir,k+'.json');};
  async function readState(k) {
    try{return JSON.parse(await fsp.readFile(statePath(k),'utf8'));}
    catch(err){if(err.code==='ENOENT')return null;throw err;}
  }
  const serial=(fn)=>{const out=writes.then(fn);writes=out.catch(()=>{});return out;};
  function saveProject(payload){
    return serial(async()=>{
      const {doc}=payload||{};
      if(!doc || !Array.isArray(doc.slides)||!doc.slides.length || typeof doc.docId!=='string')throw E(422,'저장할 프로젝트를 읽을 수 없습니다.');
      const existing=await readState('doc');
      if(payload.force!==true && (existing?.rev||0)!==(payload.baseRev||0))throw E(409,'저장기가 다른 편집본을 먼저 기록했습니다.');

      const rev=(existing?.rev||0)+1,at=new Date().toISOString();
      await atomic(statePath('doc'),JSON.stringify({kind:'figdeck-doc',docId:doc.docId,rev,updatedAt:at,doc:{...doc,rev}}));
      return {status:'saved',docId:doc.docId,rev,at};
    });
  }
  return {
    readArchive,writeArchive,oneVisible,commit,readState,saveProject,
    setState:(k,value)=>serial(()=>atomic(statePath(k),JSON.stringify(value))),
    deleteState:(k)=>serial(()=>fsp.unlink(statePath(k)).catch(err=>{if(err.code!=='ENOENT')throw err;})),
    registerFile:async(filename,{editorBudget=false}={})=>{
      const size=(await fsp.stat(filename)).size;
      if(size>MAX_ARCHIVE)throw E(413,'PPTX 파일은 최대 128MiB까지 보관할 수 있습니다.');
      await space(size);
      return writeArchive(fs.createReadStream(filename),filename,filename,editorBudget);
    },
  };
}
module.exports={createWorkspace,MAX_ARCHIVE,MAX_PROJECT,presentation,replacement,xml,relPart,rels,decode,attributes};
