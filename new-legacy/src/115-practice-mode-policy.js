'use strict';
;(function(global){
  function forMode(mode,{reviewOnly=false,instantFeedback=true}={}){
    // 复仇模式答错必进补救流程，对错是流程必需，恒显示；其余模式尊重即时反馈开关。
    const showCorrectness=reviewOnly||mode==='revenge'||instantFeedback!==false;
    const known=['challenge','scholar','practice','revenge'].includes(mode);
    return Object.freeze({
      canAnswer:known&&!reviewOnly,
      canExplain:reviewOnly||(mode==='practice'&&showCorrectness),
      showCorrectness,
      autoAdvance:known&&!reviewOnly&&(mode!=='practice'||!showCorrectness),
      canSubmit:!reviewOnly&&mode==='revenge',
      showHealth:!reviewOnly&&['challenge','scholar'].includes(mode),
      showTimer:!reviewOnly&&mode==='scholar',
      autoComplete:!reviewOnly&&['challenge','scholar','practice'].includes(mode),
    });
  }
  global.KGPracticeModePolicy=Object.freeze({forMode});
})(window);
