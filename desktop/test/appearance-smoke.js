/* Run locally: electron test/appearance-smoke.js. No real documents or Office. */
'use strict';
const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {createBridge}=require('../bridge-core'),Zip=require('../../web/vendor/jszip.min.js'),{makePptx}=require('./fixtures');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'xynxppt-appearance-'));
app.setPath('userData',tmp);app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-background-networking');
const ns='xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const rel=(type,t)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+type+'" Target="'+t+'"/></Relationships>';
const bg=c=>'<p:bg><p:bgPr><a:solidFill><a:srgbClr val="'+c+'"/></a:solidFill></p:bgPr></p:bg>';
async function fixture(){
  const z=await Zip.loadAsync(await makePptx([{}, {}, {}]));
  const shape='<p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="476250"/></a:xfrm><a:prstGeom prst="rightArrow"/></p:spPr><p:txBody><a:bodyPr/><a:lstStyle><a:lvl1pPr><a:defRPr sz="2400" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle><a:p><a:r><a:rPr lang="ko-KR"/><a:t>기본</a:t></a:r><a:r><a:rPr sz="3000"><a:solidFill><a:srgbClr val="FFFF00"/></a:solidFill></a:rPr><a:t>강조</a:t></a:r></a:p></p:txBody></p:sp>';
  for(const i of [1,2,3]){
    z.file('ppt/slides/slide'+i+'.xml','<p:sld '+ns+'><p:cSld>'+(i===3?bg('AA0044'):'')+'<p:spTree>'+shape+'</p:spTree></p:cSld></p:sld>');
    z.file('ppt/slides/_rels/slide'+i+'.xml.rels',rel('slideLayout','../slideLayouts/slideLayout'+(i===1?2:1)+'.xml'));
  }
  for(const i of [1,2]){
    z.file('ppt/slideLayouts/slideLayout'+i+'.xml','<p:sldLayout '+ns+'><p:cSld>'+(i===1?bg('567890'):'')+'</p:cSld></p:sldLayout>');
    z.file('ppt/slideLayouts/_rels/slideLayout'+i+'.xml.rels',rel('slideMaster','../slideMasters/slideMaster'+i+'.xml'));
    z.file('ppt/slideMasters/slideMaster'+i+'.xml','<p:sldMaster '+ns+'><p:cSld>'+bg(i===1?'000000':'123456')+'</p:cSld></p:sldMaster>');
  }
  return z.generateAsync({type:'base64'});
}
// Executed in a sandboxed renderer in the normal web app.
async function inspect(b64){
  const result=await FD.importer.importBase64(b64,'minimal.pptx'), doc=result.doc, e=doc.slides[0].elements[0];
  const d=document.createElement('div');FD.view.buildText(e,d);document.body.appendChild(d);
  const painted=[...d.querySelectorAll('.t-inner span')].map(s=>[s.textContent,getComputedStyle(s).color,getComputedStyle(s).fontSize]);d.remove();
  const mask=[['M',0,0],['C',0,.2,.3,1,1,.5],['L',1,1],['Z']];
  const pic={...FD.newElement('image'),src:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN10AAAAASUVORK5CYII=',pptxCrop:{l:20000,r:30000,t:0,b:0},pptxMask:mask};
  doc.slides[0].elements.push(pic);
  const out=await FD.exporter.buildPackage({doc,noPassthrough:true}), raw=await out.blob.arrayBuffer();
  const reread=await FD.importer.importArrayBuffer(raw,'regenerated.pptx');
  const p=reread.doc.slides[0].elements.find(x=>x.type==='image'),img=FD.view.buildElement(p,true).querySelector('img');
  return {bg:doc.slides.map(s=>s.background),shape:e.shape,painted,stale:FD.pptxRuns({...e,text:'새 내용'}),
    global:FD.pptxRuns({...e,color:'#123456'}).every(r=>r.style.color==null),crop:FD.cropRect(p),mask:FD.pictureMask(p),clip:img.parentNode.style.clipPath.startsWith('path(')};
}
(async()=>{let win,bridge;
  try{
    await app.whenReady();
    bridge=await createBridge({webRoot:path.resolve(__dirname,'../../web'),workRoot:tmp,libraryDir:path.join(tmp,'lib'),noLaunch:true});
    win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true}});
    win.webContents.session.webRequest.onBeforeRequest((r,cb)=>{const u=new URL(r.url);cb({cancel:u.origin!==bridge.origin&&!['blob:','data:'].includes(u.protocol)});});
    await win.loadURL(bridge.origin+'/index.html');
    const res=await win.webContents.executeJavaScript('('+inspect.toString()+')('+JSON.stringify(await fixture())+')');
    assert.deepEqual(res.bg,['#123456','#567890','#AA0044']);assert.equal(res.shape,'rightArrow');
    assert.deepEqual(res.painted,[['기본','rgb(255, 255, 255)','32px'],['강조','rgb(255, 255, 0)','40px']]);
    assert.equal(res.stale,null);assert.equal(res.global,true);assert.equal(res.crop.x,-.4);assert.equal(res.crop.w,2);assert.equal(res.clip,true);
    assert.deepEqual(res.mask,[['M',0,0],['C',0,.2,.3,1,1,.5],['L',1,1],['Z']]);
    console.log('PASS: master/layout/slide priority, run styling, stale edit guard, arrow, cropped curved picture export and reimport');
  }catch(e){console.error(e);process.exitCode=1;}
  finally{if(win)win.destroy();if(bridge)await bridge.close();await fs.promises.rm(tmp,{recursive:true,force:true});app.exit(process.exitCode||0);}
})();
