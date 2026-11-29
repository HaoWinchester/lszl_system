'use strict';

/* Question display-language switch. Student answering and assessment remain Chinese. */
(function(global){
  const schema=()=>global.KGActivitySchemaV1;
  function isStudentPage(){return Boolean(document.body?.matches?.('.guided-node-page,.guided-placement-page'))}
  function isLiveFreeModePage(){return Boolean(document.body?.matches?.('.question-workspace-page,.knowledge-recall-page,.question-training-page,.practice-mode-page'))}
  function mode(){
    const current=schema()?.getLanguageMode?.()||'zh';
    return isStudentPage()?(schema()?.normalizeStudentLanguageMode?.(current)||'zh'):current;
  }
  function sync(){
    const current=mode();
    if(isStudentPage()&&schema()?.getLanguageMode?.()!==current)schema()?.setLanguageMode?.(current);
    document.documentElement.dataset.questionLanguageMode=current;
    document.documentElement.dataset.questionAssessmentLanguage='zh';
    document.querySelectorAll('[data-question-language]').forEach(button=>{
      const active=String(button.dataset.questionLanguage||'')===current;
      button.classList.toggle('is-active',active);
      button.setAttribute('aria-pressed',active?'true':'false');
    });
    document.querySelectorAll('[data-question-language-note]').forEach(note=>{
      note.hidden=current!=='bilingual';
    });
  }
  function bind(){
    sync();
    document.addEventListener('click',async event=>{
      const button=event.target.closest?.('[data-question-language]');
      if(!button)return;
      const requested=schema()?.normalizeLanguageMode?.(button.dataset.questionLanguage)||'zh';
      const next=isStudentPage()?(schema()?.normalizeStudentLanguageMode?.(requested)||'zh'):requested;
      if(next===mode())return;
      if(isStudentPage()&&await window.KGDialogs.confirm('切换题目显示方式会重新加载当前练习，未完成的本页答题状态将清空。是否继续？',{danger:true})===false)return;
      schema()?.setLanguageMode?.(next);
      sync();
      if(!isLiveFreeModePage())global.location?.reload?.();
    });
    global.addEventListener?.('kg:question-language-mode',sync);
  }

  /* 语言切换入口气泡提示：进入做题页后指向切换按钮，可“不再显示”（记录在本机）。 */
  const HINT_DISMISS_KEY='kg_question_language_hint_dismissed_v1';
  const HINT_STYLE_ID='kg-language-hint-style';
  let hintElement=null,hintAnchor=null;
  function hintDismissed(){
    try{return global.localStorage?.getItem(HINT_DISMISS_KEY)==='1'}catch(error){return false}
  }
  function dismissHintForever(){
    try{global.localStorage?.setItem(HINT_DISMISS_KEY,'1')}catch(error){}
  }
  function closeHint(){
    if(!hintElement)return;
    global.removeEventListener('resize',layoutHint);
    global.removeEventListener('scroll',layoutHint,true);
    hintElement.remove();hintElement=null;hintAnchor=null;
  }
  function injectHintStyle(){
    if(document.getElementById(HINT_STYLE_ID))return;
    const style=document.createElement('style');
    style.id=HINT_STYLE_ID;
    style.textContent='.kg-language-hint{position:fixed;z-index:2147483000;max-width:300px;padding:13px 14px 11px;background:#172033;color:#fff;border-radius:12px;font-size:12.5px;line-height:1.65;box-shadow:0 14px 36px rgba(15,23,42,.3)}.kg-language-hint.is-below::after,.kg-language-hint.is-above::after{content:"";position:absolute;width:10px;height:10px;background:#172033;transform:rotate(45deg);left:var(--kg-hint-arrow-x,20px)}.kg-language-hint.is-below::after{top:-5px}.kg-language-hint.is-above::after{bottom:-5px}.kg-language-hint strong{display:block;font-size:13px;margin-bottom:3px}.kg-language-hint p{margin:0;color:#c7cfdd}.kg-language-hint-actions{display:flex;align-items:center;gap:8px;justify-content:flex-end;margin-top:9px}.kg-language-hint button{height:28px;padding:0 12px;border:0;border-radius:8px;font-size:12px;font-weight:750;cursor:pointer}.kg-language-hint .kg-language-hint-dismiss{background:transparent;color:#9fb0c9}.kg-language-hint .kg-language-hint-dismiss:hover{color:#fff}.kg-language-hint .kg-language-hint-ok{background:#2563eb;color:#fff}.kg-language-hint .kg-language-hint-ok:hover{background:#1d4ed8}';
    document.head.appendChild(style);
  }
  function layoutHint(){
    if(!hintElement||!hintAnchor)return;
    if(!hintAnchor.isConnected){closeHint();return}
    const rect=hintAnchor.getBoundingClientRect();
    if(rect.bottom<0||rect.top>global.innerHeight||rect.width===0){closeHint();return}
    const tip=hintElement.getBoundingClientRect();
    const margin=12,gap=12;
    const below=rect.bottom+gap+tip.height<=global.innerHeight-margin||rect.top<global.innerHeight*0.5;
    const left=Math.min(Math.max(margin,rect.right-tip.width),global.innerWidth-tip.width-margin);
    hintElement.classList.toggle('is-below',below);
    hintElement.classList.toggle('is-above',!below);
    const arrowX=Math.min(Math.max(rect.left+rect.width/2-left-5,6),Math.max(tip.width-16,6));
    hintElement.style.left=`${Math.round(left)}px`;
    hintElement.style.top=`${Math.round(below?rect.bottom+gap:rect.top-gap-tip.height)}px`;
    hintElement.style.setProperty('--kg-hint-arrow-x',`${Math.round(arrowX)}px`);
  }
  function showSwitchHint(anchor,texts){
    if(!anchor||hintDismissed()||hintElement)return false;
    injectHintStyle();
    const copy=texts||{};
    hintAnchor=anchor;
    hintElement=document.createElement('div');
    hintElement.className='kg-language-hint';
    hintElement.setAttribute('role','dialog');
    hintElement.setAttribute('aria-label','题目语言切换提示');
    hintElement.innerHTML=`<strong>${copy.title||'做题时可切换题目语言'}</strong><p>${copy.body||'点击旁边的语言按钮，可在中文、English、双语对照之间切换显示。'}</p><div class="kg-language-hint-actions"><button type="button" class="kg-language-hint-dismiss">${copy.dismiss||'不再显示'}</button><button type="button" class="kg-language-hint-ok">${copy.ok||'知道了'}</button></div>`;
    document.body.appendChild(hintElement);
    hintElement.querySelector('.kg-language-hint-ok')?.addEventListener('click',closeHint);
    hintElement.querySelector('.kg-language-hint-dismiss')?.addEventListener('click',()=>{dismissHintForever();closeHint()});
    layoutHint();
    global.addEventListener('resize',layoutHint,{passive:true});
    global.addEventListener('scroll',layoutHint,{capture:true,passive:true});
    return true;
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});
  else bind();
  // 自由做题类页面：加载后直接指向页面内的语言切换控件
  if(document.body?.matches?.('.question-workspace-page,.knowledge-recall-page,.question-training-page')){
    const openWorkspaceHint=()=>showSwitchHint(document.querySelector('.qw-language-switch,[data-question-language]'));
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>global.setTimeout(openWorkspaceHint,350),{once:true});
    else global.setTimeout(openWorkspaceHint,350);
  }
  global.KGQuestionLanguageUI=Object.freeze({sync,getMode:mode,isStudentPage,isLiveFreeModePage,showSwitchHint});
})(window);
