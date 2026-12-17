/* Local-only, bounded large-file one-slide workspace. Independent of the editor JSON. */
'use strict';
const fsp=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {openPackage,writePackage,MiB,error}=require('./bounded-package');
const {presentation,replacement,xml,relPart,rels,decode,attributes}=require('./native-workspace');
const officeText=require('./office-text-preserve');

const LARGE_MAX=512*MiB;           // separate route only; normal workspace remains 128 MiB
const DRAFT_MAX=32*MiB;
const DRAFT_EXPAND_MAX=64*MiB;
const XML_MAX=4*MiB;
const NFC_PART=/^ppt\/(?:slides|slideLayouts|slideMasters|notesSlides|notesMasters|theme|media|charts|fonts)\/[A-Za-z0-9_.-]+$/;
const SLIDE=/^ppt\/slides\/[A-Za-z0-9_.-]+\.xml$/;
const EDITABLE_LIMIT=400;          // enough for huge media decks, bounds the selection screen
const REL_ROOT='http://schemas.openxmlformats.org/package/2006/relationships';
const NAMESPACES=['http://schemas.openxmlformats.org/officeDocument/2006/relationships/','http://purl.oclc.org/ooxml/officeDocument/relationships/'];
const simple=new Set(['slide','slideMaster','slideLayout','notesMaster','notesSlide','theme','image','font','chart','chartStyle','chartColorStyle','presProps','tableStyles']);
const SAFE_IMG=/\.(?:png|jpe?g|gif|bmp|webp|tiff?)$/i;
const same=(x,y)=>x?.size===y?.size&&x?.sha256===y?.sha256;
const denied=(m)=>error(422,m||'선택한 장의 연결 구조는 이 원본 보존 경로에서 지원하지 않습니다. 원본은 그대로입니다.');
const stale=()=>error(409,'선택한 원본이 바뀌었거나 이동했습니다. 원본은 수정하지 않았습니다. 파일을 다시 선택해 주세요.');
const token=()=>crypto.randomBytes(16).toString('hex');
const kind=(r)=>NAMESPACES.find(prefix=>r.type.startsWith(prefix)) ? r.type.slice(r.type.lastIndexOf('/')+1) : '';
const escaped=(s)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const relationshipName=(n)=>n==='ppt/presentation.xml'?'ppt/_rels/presentation.xml.rels':relPart(n);
function rewriteTags(xmlText, element, fn){
  return xmlText.replace(new RegExp('<(?:[\\w-]+:)?'+escaped(element)+'(?=\\s)[^<>]*\\/>','g'),fn);
}
function relDoc(raw,owner,select){
  const map=rels(raw,owner);
  // This mode only writes canonical self-closing relationship records. Don't
  // accidentally retain unparsed links or XML entities when making a subset.
  const tags=[...raw.matchAll(/<(?:[\w-]+:)?Relationship(?=[\s>])/g)];
  if(tags.length!==map.size||/<!\s*(?:DOCTYPE|ENTITY)|<!\[CDATA\[/i.test(raw))throw denied();
  return {
    map,
    select:()=>rewriteTags(raw,'Relationship',tag=>select(map.get(attributes(tag).Id))?tag:''),
  };
}
const attrRelId=(tag)=>{const a=attributes(tag);return a['r:id']||Object.entries(a).find(([k])=>k.endsWith(':id'))?.[1];};
function boundedKeys(count){if(count>EDITABLE_LIMIT)throw error(413,'현재 한 장 편집은 최대 400장까지 선택할 수 있습니다.');}
function normalizedInput(file) {
  if(typeof file!=='string'||!path.isAbsolute(file)||!file.toLowerCase().endsWith('.pptx'))throw denied('PPTX 파일을 선택해 주세요.');
  return file;
}
async function presentationAt(archive){
  for(const name of ['[Content_Types].xml','_rels/.rels','ppt/presentation.xml','ppt/_rels/presentation.xml.rels']){
    const x=archive.entries.get(name);
    if(!x||x.size>XML_MAX)throw denied();
  }
  const originalTypes=await xml(archive,'[Content_Types].xml');
  if(/macroEnabled|vbaProject|digital-signature/i.test(originalTypes))throw denied('서명·매크로가 포함된 PPTX는 한 장 모드에서 열지 않습니다.');
  const rawRoot=await xml(archive,'_rels/.rels');
  const baseRels=relDoc(rawRoot,'',r=>kind(r)==='officeDocument'&&!r.external&&r.target==='ppt/presentation.xml');
  if([...baseRels.map.values()].filter(r=>kind(r)==='officeDocument').length!==1||
     ![...baseRels.map.values()].some(r=>kind(r)==='officeDocument'&&!r.external&&r.target==='ppt/presentation.xml'))throw denied();
  const order=await presentation(archive);
  boundedKeys(order.entries.length);
  return {order,originalTypes,rawRoot:baseRels.select()};
}
async function projection(archive,presentationInfo,selected) {
  const {order,originalTypes,rawRoot}=presentationInfo,entry=order.entries.find(item=>item.part===selected);
  if(!entry||!SLIDE.test(selected))throw denied('선택한 페이지를 찾을 수 없습니다.');
  const present='ppt/presentation.xml',ptrel=relationshipName(present);
  const include=new Set(['[Content_Types].xml','_rels/.rels',present,ptrel]);
  const rewritten=new Map([['_rels/.rels',rawRoot]]);
  let total=0, packed=0;
  function add(name,bound){
    const x=archive.entries.get(name);
    if(!x||x.size>bound||include.size>200)throw denied('선택한 장의 미디어나 연결 부품이 너무 크거나 찾을 수 없습니다.');
    if(include.has(name))return x;
    total+=x.size;packed+=x.packed;
    if(total>DRAFT_EXPAND_MAX||packed>DRAFT_MAX-4*MiB)throw error(413,'선택한 장과 연결 자원이 한 장 편집 한도를 넘습니다.');
    include.add(name);
    return x;
  }
  const verifiedLayout=rels(await xml(archive,relationshipName(selected)),selected);
  const layouts=[...verifiedLayout.values()].filter(r=>kind(r)==='slideLayout'&&!r.external);
  if(layouts.length!==1)throw denied('선택한 장의 레이아웃이 불분명합니다.');
  const keepLayout=layouts[0].target;
  function accept(r,owner){
    const type=kind(r);
    if(type==='slideMaster'&&owner===present)return include.has(r.target);
    if(type==='notesMaster'&&owner===present)return include.has(r.target);
    if(type==='slide')return r.target===selected&&(owner===present||owner.startsWith('ppt/notesSlides/'));
    if(type==='slideLayout'&&owner.startsWith('ppt/slideMasters/'))return r.target===keepLayout;
    return true;
  }
  async function visit(name){
    if(include.has(name))return;
    const xmlName=/\.xml$/i.test(name);
    if(!NFC_PART.test(name)&&!/^(?:ppt\/(?:presProps|tableStyles)\.xml)$/.test(name))throw denied();
    add(name,xmlName?XML_MAX:14*MiB);
    if(name.startsWith('ppt/media/')&&!SAFE_IMG.test(name))throw denied('SVG, 동영상·오디오 또는 지원하지 않는 미디어가 연결된 장은 이 단계에서 편집하지 않습니다.');
    if(xmlName){
      const body=await xml(archive,name);
      if(/<(?:[\w-]+:)?(?:oleObj|control)(?=[\s/>])/i.test(body))throw denied();
    }else await archive.partHash(name); // prove bounded byte counts and CRC before opening external editor
    const rel=relationshipName(name);
    if(!archive.entries.has(rel))return;
    add(rel,XML_MAX);
    const list=relDoc(await xml(archive,rel),name,r=>accept(r,name));
    for(const r of list.map.values()){
      const type=kind(r);
      if(r.external||!simple.has(type)||(type==='slide'&&!accept(r,name)))throw denied('다른 슬라이드, 외부 링크 또는 편집을 지원하지 않는 자원이 연결된 장입니다.');
      if(accept(r,name))await visit(r.target);
    }
    if(name.startsWith('ppt/slideMasters/')){
      const source=await xml(archive,name);
      rewritten.set(name,rewriteTags(source,'sldLayoutId',tag=>list.map.get(attrRelId(tag))?.target===keepLayout?tag:''));
    }
    if(name.startsWith('ppt/slideMasters/'))rewritten.set(rel,list.select());
  }
  await visit(selected);
  const presRels=relDoc(await xml(archive,ptrel),present,r=>accept(r,present)&&include.has(r.target)&&!r.external);
  for(const r of presRels.map.values())if(!r.external&&new Set(['presProps','tableStyles']).has(kind(r)))await visit(r.target);
  const at=order.list.index+order.list[0].indexOf('>')+1;
  let body=order.raw.slice(0,at)+entry.tag+order.raw.slice(at+order.list[1].length);
  for(const tagName of ['sldMasterId','notesMasterId'])body=rewriteTags(body,tagName,tag=>include.has(presRels.map.get(attrRelId(tag))?.target)?tag:'');
  // These presentation-level metadata lists may refer to slides intentionally
  // not in this temporary file. They are never altered in the final merge.
  body=body.replace(/<(?:[\w-]+:)?(?:custShowLst|sectionLst|extLst|embeddedFontLst|handoutMasterIdLst)(?=[\s>])[^>]*>[\s\S]*?<\/(?:[\w-]+:)?(?:custShowLst|sectionLst|extLst|embeddedFontLst|handoutMasterIdLst)\s*>/g,'');
  rewritten.set(present,body);
  rewritten.set(ptrel,presRels.select());
  rewritten.set('[Content_Types].xml',rewriteTags(originalTypes,'Override',tag=>include.has(decode(attributes(tag).PartName).slice(1))?tag:''));
  return {parts:archive.ordered.filter(x=>include.has(x.name)),rewrite:rewritten};
}

async function open(file,max){return openPackage(normalizedInput(file),max);}
async function enter(file){
  const z=await open(file,LARGE_MAX);
  try{
    const {order}=await presentationAt(z);
    const identity=await z.fingerprint();
    return {file,identity,name:path.basename(file),count:order.entries.length};
  }finally {await z.close();}
}
async function verify(z,identity){if(!same(identity,await z.fingerprint()))throw stale();}
async function slice(entry,page,to){
  const base=await open(entry.file,LARGE_MAX).catch(e=>{if(e.code==='ENOENT')throw stale();throw e;});
  try{
    await verify(base,entry.identity);
    const p=await presentationAt(base);
    const ord=p.order.entries[page-1];
    if(!ord)throw denied('선택한 페이지 번호를 확인해 주세요.');
    const out=await projection(base,p,ord.part);
    const result=await writePackage(base,to,{...out,maxBytes:DRAFT_MAX});
    return {...result,part:ord.part};
  }finally{await base.close();}
}
async function apply(entry,job,dest) {
  normalizedInput(dest);
  if(path.resolve(entry.file)===path.resolve(dest))throw error(409,'원본이 아닌 새 파일 이름을 선택해 주세요.');
  const original=await open(entry.file,LARGE_MAX).catch(e=>{if(e.code==='ENOENT')throw stale();throw e;});
  let draft;
  const partial=path.join(path.dirname(dest),'.xynxppt-'+token()+'.partial');
  let made=false;
  try{
    if(await fsp.lstat(dest).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))throw error(409,'이미 같은 이름이 있습니다. 다른 이름을 선택해 주세요.');
    if(fsp.statfs){
      const d=await fsp.statfs(path.dirname(dest));
      if(d.bavail*d.bsize<original.fileBytes+24*MiB)throw error(507,'대상 폴더의 여유 공간이 부족합니다.');
    }
    await verify(original,entry.identity);
    draft=await open(job.file,DRAFT_MAX);
    const confirmed=await draft.fingerprint();
    if(confirmed.sha256===job.sha256)throw error(409,'아직 적용할 변경이 없습니다. 편집 파일을 저장한 뒤 다시 확인해 주세요.');
    if(!job.acceptSha||job.acceptSha!==confirmed.sha256)throw error(409,'편집 파일이 다시 바뀌었습니다. 다시 확인한 뒤 내보내 주세요.');
    const {order:a}=await presentationAt(original),{order:b}=await presentationAt(draft);
    if(b.entries.length!==1||a.entries[job.page-1]?.part!==job.part||
      a.dimensions.cx!==b.dimensions.cx||a.dimensions.cy!==b.dimensions.cy)throw denied('편집 파일에는 호환되는 슬라이드가 한 장만 있어야 합니다.');
    // Close over the edited package as well; a user edit cannot add unsupported
    // or network-using relationship types. Other content is never copied back.
    await projection(draft,{...(await presentationAt(draft)),order:b},b.entries[0].part);
    let scope="slide";
    const next=await replacement(original,draft,job.part,b.entries[0].part,{...officeText,onTextOnly:()=>{scope="text-only";}});
    if(next===await xml(original,job.part))throw error(409,'장 본문에 적용할 변경이 없습니다. 노트와 마스터는 바뀌지 않습니다.');
    const result=await writePackage(original,partial,{rewrite:new Map([[job.part,next]]),maxBytes:LARGE_MAX,keepComment:true});
    made=true;
    await verify(original,entry.identity);
    if(!same(confirmed,await draft.fingerprint()))throw error(409,'편집 파일이 다시 바뀌었습니다. 다시 확인해 주세요.');
    // Exclusive publish; link never overwrites, returns a complete file or nothing.
    await fsp.link(partial,dest).catch(e=>{
      if(e.code==='EEXIST')throw error(409,'대상 이름이 이미 사용 중입니다. 다른 이름을 선택해 주세요.');
      if(['ENOTSUP','EOPNOTSUPP','EPERM','EXDEV'].includes(e.code))throw error(422,'이 저장 위치에서는 완성된 결과의 안전한 파일 생성을 지원하지 않습니다. 다른 로컬 폴더를 선택해 주세요.');
      throw e;
    });
    return {name:path.basename(dest),unchanged:a.entries.length-1,page:job.page,scope,...result};
  }finally{
    if(made)await fsp.unlink(partial).catch(()=>{});
    await original.close();
    if(draft)await draft.close();
  }
}

async function prepareService(root){
  const dir=path.join(root,'one-slide-v1');
  const manifest=path.join(dir,'session.json');
  await fsp.mkdir(dir,{recursive:true,mode:0o700});
  let data;
  try{if((await fsp.stat(manifest)).size<65536)data=JSON.parse(await fsp.readFile(manifest,'utf8'));}catch{data=null;}
  const validPath=(file)=>typeof file==='string'&&path.dirname(file)===dir&&/^slide-[a-f0-9]{32}\.pptx$/.test(path.basename(file));
  if(!data?.entry||!data?.version||data.version!==1||data.job&&!validPath(data.job.file))data=null;
  let busy=false;
  async function exclusive(fn){
    if(busy)throw error(409,'앞선 한 장 편집 작업을 처리 중입니다.');
    busy=true;
    try{return await fn();}finally{busy=false;}
  }
  async function save(next){
    const partial=path.join(dir,token()+'.json');
    let h;
    try{h=await fsp.open(partial,'wx',0o600);await h.writeFile(JSON.stringify(next));await h.sync();await h.close();h=null;await fsp.rename(partial,manifest);data=next;}
    finally{if(h)await h.close().catch(()=>{});await fsp.unlink(partial).catch(()=>{});}
  }
  function status(){
    if(!data?.entry)return null;
    const {name,count,identity}=data.entry;
    return {name,count,bytes:identity.size,job:data.job?{page:data.job.page,file:data.job.file,bytes:data.job.bytes,ready:!!data.job.acceptSha}:null,saved:data.saved||null};
  }
  function assertOpen(){if(!data?.entry)throw error(409,'먼저 PPTX를 선택해 주세요.');}
  function assertJob(){assertOpen();if(!data.job)throw error(409,'먼저 슬라이드를 열어 주세요.');}
  return {
    status,
    pick:(file)=>exclusive(async()=>{const entry=await enter(file);await save({version:1,entry});return status();}),
    prepare:(page)=>exclusive(async()=>{
      assertOpen();
      if(!Number.isInteger(page)||page<1||page>data.entry.count)throw denied('페이지 번호를 확인해 주세요.');
      const created=path.join(dir,'slide-'+token()+'.pptx');
      const details=await slice(data.entry,page,created);
      try {await save({version:1,entry:data.entry,job:{...details,page,file:created}});}
      catch(e){await fsp.unlink(created).catch(()=>{});throw e;}
      return status();
    }),
    check:()=>exclusive(async()=>{
      assertJob();
      const z=await open(data.job.file,DRAFT_MAX);
      try{
        const v=await z.fingerprint();
        if(v.sha256===data.job.sha256)throw error(409,'PowerPoint에서 편집 파일을 저장한 다음 다시 확인해 주세요.');
        await presentationAt(z);await save({...data,job:{...data.job,acceptSha:v.sha256}});
        return status();
      }finally{await z.close();}
    }),
    destination:()=>data?.job&&data.job.acceptSha?{file:path.join(path.dirname(data.entry.file),data.entry.name.slice(0,-5)+'-수정-'+data.job.page+'.pptx'),key:data.job.file+':'+data.job.acceptSha}:null,
    export:(dest,key)=>exclusive(async()=>{
      assertJob();
      if(key!==data.job.file+':'+data.job.acceptSha)throw error(409,'대상 장이 바뀌었습니다. 다시 확인한 뒤 내보내 주세요.');
      const saved=await apply(data.entry,data.job,dest);
      try{await save({...data,saved});return status();}
      catch{return {...status(),saved};} // the file was published; do not hide success
    }),
  };
}
function bindOneSlideIPC({handler,service,dialog,window,launch}) {
  const allowedFilter=[{name:'PowerPoint (.pptx)',extensions:['pptx']}];
  let choosing=false;
  async function oneDialog(fn) {
    if(choosing)throw error(409,'먼저 열린 파일 선택 창을 닫아 주세요.');
    choosing=true;try{return await fn();}finally{choosing=false;}
  }
  handler('xynx:one-slide-status',()=>service.status());
  handler('xynx:one-slide-pick',()=>oneDialog(async()=>{
    const result=await dialog.showOpenDialog(window(),{title:'큰 PPTX 원본 선택',filters:allowedFilter,properties:['openFile']});
    return result.canceled||!result.filePaths?.[0]?null:service.pick(result.filePaths[0]);
  }));
  handler('xynx:one-slide-prepare',(page)=>service.prepare(page));
  handler('xynx:one-slide-launch',async()=>{
    const file=service.status()?.job?.file;
    if(!file)throw error(409,'편집 파일을 먼저 준비해 주세요.');
    const reason=await launch(file);
    return {launched:!reason,reason:reason||null};
  });
  handler('xynx:one-slide-check',()=>service.check());
  handler('xynx:one-slide-export',()=>oneDialog(async()=>{
    const proposal=service.destination();
    if(!proposal)throw error(409,'편집 파일을 저장하고 확인해 주세요.');
    const result=await dialog.showSaveDialog(window(),{title:'원본 그대로 두고 새 PPTX 저장',defaultPath:proposal.file,filters:allowedFilter});
    return result.canceled||!result.filePath?null:service.export(result.filePath.toLowerCase().endsWith('.pptx')?result.filePath:result.filePath+'.pptx',proposal.key);
  }));
}
module.exports={enter,slice,apply,prepareService,bindOneSlideIPC,LARGE_MAX,DRAFT_MAX};
