/* Desktop one-slide workbench. The bridge owns file identity and validation; no file bytes enter this renderer. */
(function(){
  'use strict';
  const api=window.xynxDesktop?.oneSlide;
  if(!api)return;
  const byId=(suffix)=>document.getElementById('one-slide-'+suffix);
  const box=byId('dialog'), feedback=byId('feedback'), input=byId('page');
  const entryBtn=document.getElementById('open-one-slide');
  const actionNames=['pick','prepare','change-page','keep-page','launch','check','export'];
  let deck=null,busy=false,selecting=false,launched=false,showSaved=false,recheck=false,returnFocus=null;

  function mb(bytes){return (bytes/(1024*1024)).toFixed(2)+' MiB';}
  function say(text,bad){feedback.textContent=text||'';feedback.dataset.state=bad?'error':'info';}
  function primaryName(){
    if(!deck)return 'pick';
    if(!deck.job||selecting)return 'prepare';
    if(showSaved)return 'change-page';
    if(deck.job.ready&&!recheck)return 'export';
    return launched?'check':'launch';
  }
  function sync(){
    const job=deck?.job, choose=Boolean(deck&&(!job||selecting)), primary=primaryName();
    byId('file').hidden=byId('source-detail').hidden=!deck;
    byId('empty').hidden=Boolean(deck);
    byId('selection').hidden=!choose;
    byId('job').hidden=!job||choose;
    byId('close').disabled=byId('change-source').disabled=input.disabled=busy;
    const show={
      pick:!deck,prepare:choose,'change-page':Boolean(job&&!choose),'keep-page':Boolean(job&&choose),
      launch:Boolean(job&&!choose),check:Boolean(job&&!choose),export:Boolean(job?.ready&&!choose&&!recheck)
    };
    for(const name of actionNames){
      const button=byId(name);
      button.hidden=!show[name];
      button.disabled=busy||!show[name];
      const parent=byId(name===primary?'primary':'secondary');
      if(button.parentElement!==parent)parent.append(button);
    }
    if(!deck)return;
    const source=byId('source');
    source.textContent=source.title=byId('source-name').textContent=deck.name;
    byId('source-meta').textContent=mb(deck.bytes);
    input.max=String(deck.count);
    byId('count').textContent='/ '+deck.count;
    if(!job)return;
    const total=document.createElement('span');
    total.textContent='/ '+deck.count;
    byId('job-info').replaceChildren(String(job.page),total);
    byId('job-state').textContent=showSaved?'수정본 저장됨':job.ready&&!recheck?'저장 확인됨':launched?'PowerPoint 저장 대기':'편집 파일 준비됨';
    byId('export').textContent=showSaved?'다른 이름으로 저장…':'새 PPTX 저장…';
    byId('file-details').hidden=false;
    byId('file-label').textContent='편집 파일 · '+mb(job.bytes);
    byId('path').textContent=job.file;
    byId('text-only').hidden=!(showSaved&&deck.saved?.scope==='text-only');
  }
  function replaceDeck(next){
    deck=next;selecting=false;recheck=false;showSaved=Boolean(next?.saved);
    // A reopened job may already have been edited outside this window.
    launched=Boolean(next?.job);
    input.value=String(next?.job?.page||1);
    byId('file-details').hidden=!next?.job;
    byId('text-only').hidden=!(showSaved&&next.saved.scope==='text-only');
    if(!next?.job)byId('path').textContent='';
  }
  function savedCopy(next){
    const saved=next?.saved;
    return '저장 완료 · '+saved.name+' · 나머지 '+saved.unchanged+'장 보존'+(saved.scope==='text-only'?' · 텍스트만 반영':'');
  }
  async function act(progress,fn,done,onFailure){
    if(busy)return;
    const previous=document.activeElement;
    busy=true;sync();say(progress);
    let focus;
    try{focus=done(await fn());}
    catch(e){
      say(String(e?.message||e).replace(/^Error invoking remote method '[^']+': Error:\s*/,'').trim(),true);
      focus=onFailure?.();
    }finally{
      busy=false;sync();
      if(box.open){
        if(focus==='main')byId(primaryName()).focus();
        else if(focus)byId(focus).focus();
        else if(previous?.isConnected&&box.contains(previous))previous.focus();
      }
    }
  }
  function show(opener){
    if(box.open)return;
    returnFocus=opener||document.activeElement;
    box.showModal();
    act('작업 불러오는 중…',()=>api.status(),next=>{
      replaceDeck(next);
      say(next?.saved?savedCopy(next):'');
      return 'main';
    });
  }
  function pick(){
    act('파일 선택 중…',()=>api.pick(),next=>{
      if(!next){say('');return;}
      replaceDeck(next);say('');return 'page';
    });
  }
  entryBtn.hidden=false;
  entryBtn.addEventListener('click',()=>{
    const menu=document.getElementById('open-menu');
    const toggle=document.getElementById('btn-open-menu');
    if(menu)menu.hidden=true;
    toggle?.setAttribute('aria-expanded','false');
    show(toggle);
  });
  window.xynxDesktop.onCommand(command=>{if(command==='one-slide')show();});
  byId('close').onclick=()=>box.close();
  box.addEventListener('close',()=>{if(returnFocus?.isConnected)returnFocus.focus();});
  box.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  byId('pick').onclick=byId('change-source').onclick=pick;
  byId('change-page').onclick=()=>{
    if(!deck?.job||busy)return;
    selecting=true;input.value=String(deck.job.page);say('');sync();input.focus();input.select();
  };
  byId('keep-page').onclick=()=>{
    selecting=false;say(showSaved?savedCopy(deck):'');sync();byId(primaryName()).focus();
  };
  byId('selection').onsubmit=e=>{
    e.preventDefault();
    if(!input.reportValidity())return;
    act('편집 파일 준비 중…',()=>api.prepare(input.valueAsNumber),next=>{
      replaceDeck(next);launched=false;
      say('');return 'main';
    });
  };
  byId('launch').onclick=()=>act('PowerPoint 여는 중…',()=>api.launch(),next=>{
    if(next.launched){
      launched=true;recheck=true;showSaved=false;say('');return 'main';
    }
    byId('help').open=true;
    say('PowerPoint를 열지 못했습니다. 아래 작업 정보의 편집 파일을 직접 열어 주세요.',true);
    return 'help-title';
  });
  byId('check').onclick=()=>act('저장 확인 중…',()=>api.check(),next=>{
    deck=next;recheck=false;showSaved=false;
    say('');return 'main';
  });
  byId('export').onclick=()=>act('새 PPTX 저장 중…',()=>api.export(),next=>{
    if(!next?.saved){say('저장 취소 · 편집 파일 유지');return;}
    replaceDeck(next);say(savedCopy(next));return 'main';
  });
  sync();
})();
