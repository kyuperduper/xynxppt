'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fsp=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const JSZip=require('../../web/vendor/jszip.min.js');
const {makePptx,NS}=require('./fixtures');
const {prepareService,enter,LARGE_MAX}=require('../native-one-slide');

const relationships=(inner)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+inner+'</Relationships>';
const rel=(id,type,target)=>'<Relationship Id="'+id+'" Type="'+NS.r+'/'+type+'" Target="'+target+'"/>';
async function fixture(file,{linked=false, streamFiles=true}={}){
  const z=await JSZip.loadAsync(await makePptx([{title:'Keep One'},{title:'Change me',notes:'Keep notes'}]));
  z.file('_rels/.rels',relationships(rel('rId1','officeDocument','ppt/presentation.xml')));
  const p=await z.file('ppt/_rels/presentation.xml.rels').async('string');
  z.file('ppt/_rels/presentation.xml.rels',p.replace('</Relationships>',rel('rId20','slideMaster','slideMasters/slideMaster1.xml')+'</Relationships>'));
  const pres=await z.file('ppt/presentation.xml').async('string');
  z.file('ppt/presentation.xml',pres.replace('<p:sldIdLst>','<p:sldMasterIdLst><p:sldMasterId id="100" r:id="rId20"/></p:sldMasterIdLst><p:sldIdLst>'));
  z.file('ppt/slides/_rels/slide2.xml.rels',relationships(rel('rId1','notesSlide','../notesSlides/notesSlide2.xml')+rel('rId2','slideLayout','../slideLayouts/slideLayout1.xml')+
    (linked?rel('rId3','slide','slide1.xml'):'')+rel('rId4','image','../media/image2.png')));
  z.file('ppt/slideLayouts/slideLayout1.xml','<p:sldLayout xmlns:p="'+NS.p+'"/>');
  z.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels',relationships(rel('rId1','slideMaster','../slideMasters/slideMaster1.xml')));
  z.file('ppt/slideMasters/slideMaster1.xml','<p:sldMaster xmlns:p="'+NS.p+'"/>');
  z.file('ppt/slideMasters/_rels/slideMaster1.xml.rels',relationships(rel('rId1','slideLayout','../slideLayouts/slideLayout1.xml')));
  z.file('ppt/media/other-page.png',Buffer.from([0,1,2,3,41]));
  z.file('ppt/media/image2.png',Buffer.from([0,1,2,3,42]));
  const bytes=await z.generateAsync({type:'nodebuffer',compression:'DEFLATE',streamFiles});
  await fsp.writeFile(file,bytes);
  return bytes;
}
async function setup(t,opts){
  const root=await fsp.mkdtemp(path.join(os.tmpdir(),'native-one-slide-'));
  t.after(()=>fsp.rm(root,{recursive:true,force:true}));
  const source=path.join(root,'original.pptx'), dest=path.join(root,'output.pptx');
  const before=await fixture(source,opts);
  const svc=await prepareService(root);
  return {root,source,dest,before,svc};
}
async function patch(file, change){
  const zip=await JSZip.loadAsync(await fsp.readFile(file));
  const xml=await zip.file('ppt/slides/slide2.xml').async('string');
  zip.file('ppt/slides/slide2.xml',xml.replace(/Change me|First edit/,change));
  await fsp.writeFile(file,await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
}

test('one-slide route keeps the source and its other ZIP bytes and is resumable',async t=>{
  const {root,source,dest,before,svc}=await setup(t);
  assert.equal((await svc.pick(source)).count,2);
  const job=(await svc.prepare(2)).job;
  const draft=await JSZip.loadAsync(await fsp.readFile(job.file));
  assert.ok(draft.file('ppt/slides/slide2.xml'));assert.equal(draft.file('ppt/slides/slide1.xml'),null);
  assert.ok(draft.file('ppt/media/image2.png'));assert.equal(draft.file('ppt/media/other-page.png'),null);
  assert.ok(draft.file('ppt/notesSlides/notesSlide2.xml'));
  const resumed=await prepareService(root);
  assert.equal(resumed.status().job.file,job.file);
  await assert.rejects(resumed.check(),{status:409});
  await patch(job.file,'New text');
  await resumed.check();const seal=resumed.destination().key;
  await fsp.writeFile(dest,'keep destination');
  await assert.rejects(resumed.export(dest,seal),{status:409});
  assert.equal(await fsp.readFile(dest,'utf8'),'keep destination');
  await fsp.unlink(dest);
  const result=await resumed.export(dest,seal);
  assert.equal(result.saved.unchanged,1);
  const old=await JSZip.loadAsync(before), next=await JSZip.loadAsync(await fsp.readFile(dest),{checkCRC32:true});
  assert.deepEqual(Object.keys(old.files).sort(),Object.keys(next.files).sort());
  for(const [name,part] of Object.entries(old.files))if(!part.dir){
    const oldBytes=await part.async('nodebuffer'), newBytes=await next.file(name).async('nodebuffer');
    if(name==='ppt/slides/slide2.xml')assert.equal(newBytes.toString(),oldBytes.toString().replace('Change me','New text'));
    else assert.deepEqual(newBytes,oldBytes);
  }
  assert.deepEqual(await fsp.readFile(source),before);
});

test('stale source and changed-after-check draft never create output',async t=>{
  const {source,dest,before,svc}=await setup(t,{streamFiles:false});
  await svc.pick(source);
  const job=(await svc.prepare(2)).job;
  await patch(job.file,'First edit');await svc.check();
  let seal=svc.destination().key;
  await patch(job.file,'Second edit');
  await assert.rejects(svc.export(dest,seal),{status:409});
  await svc.check();seal=svc.destination().key;
  const changed=Buffer.from(before);
  changed[12]^=1;await fsp.writeFile(source,changed);
  await assert.rejects(svc.export(dest,seal),{status:409});
  await assert.rejects(fsp.stat(dest),{code:'ENOENT'});
  assert.deepEqual(await fsp.readFile(source),changed);
});

test('cross-slide dependency and over-cap source fail closed without creating a draft',async t=>{
  const {root,source,svc}=await setup(t,{linked:true});
  await svc.pick(source);
  await assert.rejects(svc.prepare(2),{status:422});
  assert.equal(svc.status().job,null);
  const tooBig=path.join(root,'over.pptx');
  await fsp.writeFile(tooBig,'not a ZIP');
  await fsp.truncate(tooBig,LARGE_MAX+1);
  await assert.rejects(enter(tooBig),{status:413});
  assert.equal(svc.status().name,'original.pptx');
});
