'use strict';
(function(global){
  // "最新"标识名单制：名单存后端 KV（system_settings.latest_paper_names），
  // 经 /api/v1/system/latest-papers 透出，改名单改数据即可、无需发版。
  // 页面初载名单为空（不亮标），loadLatestPapers 拉到名单后由调用方重渲染。
  let latestPapers=new Set();
  function isRecentPublication(paper){
    const name=String(paper?.name??paper?.title??'').trim();
    return latestPapers.has(name);
  }
  async function loadLatestPapers(fetchImpl){
    const doFetch=fetchImpl||global.fetch;
    if(typeof doFetch!=='function')return false;
    const response=await doFetch('/api/v1/system/latest-papers',{credentials:'include'});
    if(!response||!response.ok)return false;
    const data=await response.json().catch(()=>null);
    if(!data||!Array.isArray(data.names))return false;
    const next=new Set(data.names.map(name=>String(name??'').trim()).filter(Boolean));
    if(next.size===latestPapers.size&&[...next].every(name=>latestPapers.has(name)))return false;
    latestPapers=next;
    return true;
  }
  const api=Object.freeze({isRecentPublication,loadLatestPapers});
  global.KGPaperPresentation=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
