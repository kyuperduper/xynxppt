'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { makePptx } = require('./fixtures');
const { createBridge, sha256File } = require('../bridge-core');
const JSZip = require(require('../web-vendor').jszipPath());
const webRoot=path.join(__dirname,'..','..','web');

async function world(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'xynxppt-native-test-'));
  let bridge=await createBridge({webRoot,workRoot:root,noLaunch:true});
  t.after(async()=>{await bridge.close();await fs.rm(root,{recursive:true,force:true});});
  return {
    root, get bridge(){return bridge;},
    async restart(){const port=bridge.port;await bridge.close();bridge=await createBridge({webRoot,workRoot:root,noLaunch:true});return port;},
    fetch(route,options={}){return fetch(bridge.origin+route,{...options,headers:{'X-Xynx-Token':bridge.token,...options.headers}});},
  };
}
const post=(value,type='application/json')=>({method:'POST',headers:{'Content-Type':type},body:JSON.stringify(value)});
async function read(res){const out=await res.json();assert.ok(res.ok, JSON.stringify(out));return out;}
async function withLayout(bytes,index) {
  const zip=await JSZip.loadAsync(bytes);
  zip.file('ppt/slideLayouts/slideLayout1.xml','<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>');
  const name='ppt/slides/_rels/slide'+index+'.xml.rels';
  const link='<Relationship Id="rId42" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>';
  const old=zip.file(name)?await zip.file(name).async('string'):'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  zip.file(name,old.replace('</Relationships>',link+'</Relationships>'));
  return zip.generateAsync({type:'nodebuffer'});
}

test('native scoped replacement retains other ZIP parts and the saved project survives a bridge restart',async t=>{
  const w=await world(t);
  const original=path.join(w.root,'fixture.pptx');
  const bytes=await withLayout(await makePptx([{title:'First'},{title:'Change Me',notes:'speaker note'},{title:'Third'}]),2);
  await fs.writeFile(original,bytes);
  const source=await w.bridge.workspace.registerFile(original);
  const edit=await read(await w.fetch('/edit-slide',post({archiveId:source.id,slidePath:source.paths[1],name:'single.pptx'},'application/vnd.xynxppt.edit+json')));
  assert.equal(edit.native,true);
  const draft=await JSZip.loadAsync(await fs.readFile(edit.path));
  const part=source.paths[1];
  const before=await draft.file(part).async('string');
  assert.match(before,/Change Me/);
  draft.file(part,before.replace('Change Me','Only one changes'),{createFolders:false});
  await fs.writeFile(edit.path,await draft.generateAsync({type:'nodebuffer'}));
  const saved=await read(await w.fetch('/edit-slide/'+edit.sessionId+'/commit',post({sha256:await sha256File(edit.path)})));
  assert.equal(saved.unchanged,2);
  assert.equal(await sha256File(original),source.sha256);
  const archive=await w.bridge.workspace.readArchive(saved.id,{verify:true});
  const a=await JSZip.loadAsync(bytes),b=await JSZip.loadAsync(await fs.readFile(archive.bin));
  for(const name of Object.keys(a.files).filter(n=>!a.files[n].dir)){
    if(name===part)assert.match(await b.file(name).async('string'),/Only one changes/);
    else assert.deepEqual(await b.file(name).async('nodebuffer'),await a.file(name).async('nodebuffer'),name);
  }
  await read(await w.fetch('/workspace/project',{
    method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({baseRev:0,doc:{docId:'synthetic',nativeSource:saved.id,slides:source.paths.map(p=>({path:p}))}}),
  }));
  await w.restart();
  const restored=await read(await w.fetch('/workspace/state/doc'));
  assert.equal(restored.value.doc.nativeSource,saved.id);
  const anonymous=await fetch(w.bridge.origin+'/workspace/archive/'+saved.id);
  assert.equal(anonymous.status,401);
  const badOrigin=await w.fetch('/workspace/archive/'+saved.id,{headers:{Origin:'https://fixture.invalid'}});
  assert.equal(badOrigin.status,403);
});

test('an external rewrite of the originally selected file is never overwritten',async t=>{
  const w=await world(t);
  const original=path.join(w.root,'fixture.pptx');
  await fs.writeFile(original,await makePptx([{title:'Before'},{title:'Keep'}]));
  const source=await w.bridge.workspace.registerFile(original);
  const edit=await read(await w.fetch('/edit-slide',post({archiveId:source.id,slidePath:source.paths[0],name:'single.pptx'},'application/vnd.xynxppt.edit+json')));
  const draft=await JSZip.loadAsync(await fs.readFile(edit.path));
  draft.file(source.paths[0],(await draft.file(source.paths[0]).async('string')).replace('Before','After'));
  await fs.writeFile(edit.path,await draft.generateAsync({type:'nodebuffer'}));
  const originalVersion=(await makePptx([{title:'External New Version'}]));
  await fs.writeFile(original,originalVersion);
  const reply=await w.fetch('/edit-slide/'+edit.sessionId+'/commit',post({sha256:await sha256File(edit.path)}));
  assert.equal(reply.status,409);
  assert.deepEqual(await fs.readFile(original),originalVersion);
  assert.ok((await fs.stat(edit.path)).isFile());
  assert.equal((await w.fetch('/edit-slide/'+edit.sessionId+'?keep=1',{method:'DELETE'})).status,200);
  assert.ok((await fs.stat(edit.path)).isFile());
});
