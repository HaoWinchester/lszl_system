const assert=require('node:assert/strict');
const presentation=require('../src/paper-presentation.js');
const LATEST=['12月新题模考卷(一)','12月新题模考卷(二)','12月新题模考卷(三)'];
const jsonResponse=data=>({ok:true,json:async()=>data});
const fetchNames=names=>async()=>jsonResponse({names});

(async()=>{
  // 初始名单为空：任何试卷都不亮"最新"，发布时间字段不再参与判断
  for(const paper of [{name:LATEST[0]},{title:LATEST[1]},{name:'真题模考卷A'},{publishedAt:Date.now()}])assert.equal(presentation.isRecentPublication(paper),false);

  // 拉取名单后按名单亮标；trim 归一；重复拉取相同名单返回 false
  assert.equal(await presentation.loadLatestPapers(fetchNames(LATEST)),true);
  for(const name of LATEST){assert.equal(presentation.isRecentPublication({name}),true);assert.equal(presentation.isRecentPublication({name:' '+name+' '}),true);assert.equal(presentation.isRecentPublication({title:name}),true)}
  assert.equal(await presentation.loadLatestPapers(fetchNames(LATEST)),false);
  for(const paper of [{name:'真题模考卷A'},{name:'12月新题模考卷(四)'},{name:''},{},{}])assert.equal(presentation.isRecentPublication(paper),false);

  // 换名单即时生效
  assert.equal(await presentation.loadLatestPapers(fetchNames(['真题模考卷A'])),true);
  assert.equal(presentation.isRecentPublication({name:'真题模考卷A'}),true);
  assert.equal(presentation.isRecentPublication({name:LATEST[0]}),false);

  // 接口异常路径：不亮标且名单保持不变
  for(const bad of [undefined,{ok:false},{ok:true,json:async()=>({})},{ok:true,json:async()=>({names:'x'})},null]){
    const before=presentation.isRecentPublication({name:'真题模考卷A'});
    assert.equal(await presentation.loadLatestPapers(async()=>bad),false,'bad='+JSON.stringify(bad));
    assert.equal(presentation.isRecentPublication({name:'真题模考卷A'}),before);
  }

  // 做题页卡片：名单内卷在名称旁亮 practice-paper-latest
  assert.equal(await presentation.loadLatestPapers(fetchNames(LATEST)),true);
  const fs=require('node:fs'),path=require('node:path');
  const controller=fs.readFileSync(path.join(__dirname,'../src/100-practice-mode.js'),'utf8');
  const vm=require('node:vm');
  const context={global:{KGPaperPresentation:presentation},state:{selectedPaperId:''},paperAccess:()=>({allowed:true}),paperCoverage:row=>row.coverage,coverageText:()=>'',escapeHTML:String,vipBadge:()=>'',isMustDoPaper:()=>false,mustDoBadge:()=>'',paperThumbMarkup:()=>'',Number};
  vm.createContext(context);
  vm.runInContext(controller.slice(controller.indexOf('  function paperCardMarkup('),controller.indexOf('  function syncSelectedPaperCards(')),context);
  assert.match(context.paperCardMarkup({id:'latest',name:LATEST[1]}),/practice-paper-latest/);
  assert.doesNotMatch(context.paperCardMarkup({id:'old',publishedAt:Date.now(),name:'真题模考卷B'}),/practice-paper-latest/);
  assert.match(context.paperCardMarkup({id:'progress',coverage:{completedCount:3,totalCount:10}}),/--paper-progress:30%/);
  assert.match(context.paperCardMarkup({id:'progress',coverage:{completedCount:50,totalCount:10}}),/--paper-progress:100%/);
  console.log('paper-presentation-ok');
})().catch(error=>{console.error(error);process.exit(1)});
