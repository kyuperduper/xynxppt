/* Large-file one-slide dialog, desktop only. No file bytes enter this renderer. */
(function(){
  'use strict';
  const api=window.xynxDesktop?.oneSlide;
  if(!api)return;
  const byId=(suffix)=>document.getElementById('one-slide-'+suffix);
  const box=byId('dialog'), feedback=byId('feedback'),input=byId('page');
  const launch=byId('launch'), check=byId('check'),exportBtn=byId('export');
  const entryBtn=document.getElementById('open-one-slide');
  let deck=null,busy=false;
  function mb(bytes){return (bytes/(1024*1024)).toFixed(2)+' MiB';}
  function say(text,bad){feedback.textContent=text||'';feedback.dataset.state=bad?'error':'info';}
  function sync(){
    byId('pick').disabled=busy;
    byId('selection').hidden=!deck;
    input.disabled=busy;
    byId('prepare').disabled=busy;
    byId('close').disabled=busy;
    byId('job').hidden=!deck?.job;
    check.disabled=launch.disabled=busy;
    exportBtn.disabled=busy||!deck?.job?.ready;
    if(!deck){byId('source').textContent='아직 선택한 원본 없음';return;}
    byId('source').textContent=deck.name+' · '+mb(deck.bytes);
    input.max=String(deck.count);
    byId('count').textContent='/ '+deck.count+'장';
    if(deck.job){
      byId('job-info').textContent=deck.job.page+'번 슬라이드의 편집 파일 '+mb(deck.job.bytes)+(deck.job.ready?' · 저장 확인됨':' · PowerPoint 등에서 한 줄을 수정한 뒤 저장해 주세요');
      byId('path').textContent=deck.job.file;
    }
  }
  async function act(progress,fn,done){
    if(busy)return;
    busy=true;sync();say(progress);
    try{done(await fn());}
    catch(e){say(String(e?.message||e).replace(/^Error invoking remote method '[^']+': Error:\s*/,'').trim(),true);}
    finally{busy=false;sync();}
  }
  function remember(next){if(next){if(deck?.name!==next.name)input.value=String(next.job?.page||1);deck=next;}}
  function show(){
    if(!box.open)box.showModal();
    act('로컬 작업 확인 중…',()=>api.status(),next=>{
      remember(next);
      if(next?.job)input.value=String(next.job.page);
      say(next?.saved?'저장 완료 · '+next.saved.name:'');
    });
  }
  entryBtn.hidden=false;
  entryBtn.addEventListener('click',()=>{
    const menu=document.getElementById('open-menu');
    if(menu)menu.hidden=true;
    document.getElementById('btn-open-menu')?.setAttribute('aria-expanded','false');
    show();
  });
  window.xynxDesktop.onCommand((command)=>{if(command==='one-slide')show();});
  byId('close').onclick=()=>box.close();
  box.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  byId('pick').onclick=()=>act('파일을 선택해 주세요…',()=>api.pick(),next=>{
    remember(next);say(next?'슬라이드 번호를 고르세요.':'파일 선택을 취소했습니다.');
    if(next)input.focus();
  });
  byId('prepare').onclick=()=>{
    if(!input.reportValidity())return;
    act('선택한 장과 연결 자원만 준비하고 있습니다…',()=>api.prepare(input.valueAsNumber),next=>{
      remember(next);say('선택 장의 편집 파일을 준비했습니다. 원본 전체를 편집 화면으로 가져오지 않았습니다.');
      launch.focus();
    });
  };
  launch.onclick=()=>act('편집 파일을 열고 있습니다…',()=>api.launch(),next=>{
    say(next.launched?'편집 앱에 전달했습니다. 편집 파일을 저장한 뒤 여기서 확인하세요.':'자동 실행하지 못했습니다. 표시된 편집 파일을 PowerPoint에서 열어 주세요.',!next.launched);
  });
  check.onclick=()=>act('저장한 편집 파일 확인 중…',()=>api.check(),next=>{
    remember(next);say('변경된 저장 파일 확인. 내보내기 시 선택한 장만 반영할 수 있는지 최종 검사합니다.');
  });
  exportBtn.onclick=()=>act('새 PPTX 이름을 선택하세요…',()=>api.export(),next=>{
    remember(next);
    say(next?.saved?'저장 완료 · '+next.saved.name+' · 다른 '+next.saved.unchanged+'장과 원본은 그대로입니다.'+(next.saved.scope==='text-only'?' PowerPoint 서식 정리 부분은 가져오지 않고 바뀐 문구만 반영했습니다.':''):'저장을 취소했습니다. 편집 파일은 남아 있습니다.');
  });
})();
