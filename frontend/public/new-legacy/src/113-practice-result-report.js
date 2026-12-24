'use strict';

;(function (global) {
  const BAND_COLORS = Object.freeze({
    needsImprovement: '#e83b68',
    belowTarget: '#f7bd2f',
    target: '#74c3b8',
    aboveTarget: '#15958f',
  })
  const BAND_LABELS = Object.freeze({
    needsImprovement: '需要提升',
    belowTarget: '低于目标',
    target: '达到目标',
    aboveTarget: '高于目标',
  })
  const DOMAIN_LABELS = Object.freeze({
    people: '人员',
    process: '流程',
    'business-environment': '商业环境',
  })

  function text(value) { return String(value == null ? '' : value) }
  function escapeHTML(value) {
    return text(value).replace(/[&<>'"]/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
    })[char])
  }
  function stemMarkup(value) { return global.KGStemTable ? global.KGStemTable.render(value) : value }
  function number(value) { const result = Number(value); return Number.isFinite(result) ? result : 0 }
  function point(cx, cy, radius, angle) {
    const radians = (angle - 90) * Math.PI / 180
    return { x: cx + radius * Math.cos(radians), y: cy + radius * Math.sin(radians) }
  }
  function slicePath(cx, cy, radius, start, end) {
    if (end - start >= 359.9) return `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx} ${cy + radius} A ${radius} ${radius} 0 1 1 ${cx} ${cy - radius} Z`
    const first = point(cx, cy, radius, start)
    const last = point(cx, cy, radius, end)
    return `M ${cx} ${cy} L ${first.x.toFixed(2)} ${first.y.toFixed(2)} A ${radius} ${radius} 0 ${end - start > 180 ? 1 : 0} 1 ${last.x.toFixed(2)} ${last.y.toFixed(2)} Z`
  }
  function durationLabel(ms) {
    const seconds = Math.max(0, Math.floor(number(ms) / 1000))
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    const rest = seconds % 60
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
  }
  function pieMarkup(report) {
    const weights = report?.domainWeights || {}
    const domains = report?.domains || {}
    const hasUnsampled = Object.keys(DOMAIN_LABELS).some(domain => number(domains[domain]?.total) === 0)
    const scoredTotal = report.unscoredQuestions?.length ? Object.values(domains).reduce((sum,row)=>sum+number(row.total),0) : number(report?.counts?.total)
    const entries = Object.keys(DOMAIN_LABELS).filter(domain => number(domains[domain]?.total) > 0).map(domain => ({
      domain, weight: hasUnsampled ? Math.round(number(domains[domain].total) / scoredTotal * 100) : Math.max(0, number(weights[domain])),
    }))
    const total = entries.reduce((sum, entry) => sum + entry.weight, 0) || 100
    let angle = 0
    const paths = []
    const labels = []
    entries.forEach((entry) => {
      const size = entry.weight / total * 360
      const end = angle + size
      const mid = angle + size / 2
      const band = domains?.[entry.domain]?.performanceBand || 'target'
      const color = BAND_COLORS[band] || BAND_COLORS.target
      const inner = point(280, 184, 116, mid)
      const elbow = point(280, 184, 143, mid)
      const right = Math.cos((mid - 90) * Math.PI / 180) >= 0
      const lineEndX = right ? 500 : 60
      const anchor = right ? 'start' : 'end'
      const textX = right ? lineEndX + 8 : lineEndX - 8
      paths.push(`<path d="${slicePath(280, 184, 112, angle, end)}" fill="${color}" stroke="#fff" stroke-width="3"><title>${escapeHTML(DOMAIN_LABELS[entry.domain])} ${entry.weight}% · ${escapeHTML(BAND_LABELS[band] || band)}</title></path>`)
      labels.push(`<polyline points="${inner.x.toFixed(1)},${inner.y.toFixed(1)} ${elbow.x.toFixed(1)},${elbow.y.toFixed(1)} ${lineEndX},${elbow.y.toFixed(1)}" fill="none" stroke="#8c96a4" stroke-width="2"/><text x="${textX}" y="${(elbow.y + 5).toFixed(1)}" text-anchor="${anchor}">${escapeHTML(DOMAIN_LABELS[entry.domain])} ${entry.weight}%</text>`)
      angle = end
    })
    return `<svg class="practice-report-pie" viewBox="0 0 560 368" role="img" aria-label="PMP 领域占比与表现等级">${paths.join('')}${labels.join('')}</svg>`
  }
  // Ordinary practice uses observed counts; exam scoring and its frozen weights stay separate.
  function coverageMarkup(report) {
    const total = Math.max(0, number(report?.counts?.total))
    if (!total) return '<p role="status">暂无题目领域分布</p>'
    const colors = {people:'#7465b0',process:'#728ca8','business-environment':'#8a9d87',unknown:'#a1a1aa'}
    const entries = Object.keys(DOMAIN_LABELS).map(domain => ({domain,count:Math.max(0,number(report.domains?.[domain]?.total))}))
    const unknown = Math.max(0,total-entries.reduce((sum,row)=>sum+row.count,0))
    if (unknown) entries.push({domain:'unknown',count:unknown})
    let angle=0
    const rows=entries.filter(row=>row.count>0)
    const label=row=>`${DOMAIN_LABELS[row.domain] || '未标注'} · ${row.count} 题 · ${Number((row.count/total*100).toFixed(2))}%`
    const paths=rows.map(row=>{
      const end=angle+row.count/total*360
      const markup=`<path data-domain="${row.domain}" data-count="${row.count}" data-ratio="${row.count/total}" d="${slicePath(160,160,140,angle,end)}" fill="${colors[row.domain]}" stroke="#fff" stroke-width="2"><title>${label(row)}</title></path>`
      angle=end;return markup
    }).join('')
    return `<svg class="practice-report-pie" viewBox="0 0 320 320" role="img" aria-label="本次题目领域分布">${paths}</svg><ul class="practice-report-legend">${rows.map(row=>`<li><i style="--band-color:${colors[row.domain]}"></i>${label(row)}</li>`).join('')}</ul>`
  }
  function legendMarkup() {
    return `<ul class="practice-report-legend">${Object.keys(BAND_LABELS).map(band => `<li><i style="--band-color:${BAND_COLORS[band]}"></i>${BAND_LABELS[band]}</li>`).join('')}</ul>`
  }
  function bandScaleMarkup(report) {
    const bands = report?.bands || {}
    const points = [0, number(bands.needsImprovement || 50), number(bands.belowTarget || 60), number(bands.target || 80), 100]
    return Object.keys(BAND_LABELS).map((band, index) => {
      const width = Math.max(0, points[index + 1] - points[index])
      return `<span class="practice-report-band-segment" style="--band-color:${BAND_COLORS[band]};flex:${width} 0 0">${BAND_LABELS[band]}</span>`
    }).join('')
  }
  function domainRows(report, isSimulation) {
    const domains = report?.domains || {}
    return Object.keys(DOMAIN_LABELS).map((domain) => {
      const row = domains[domain] || {}
      const band = row.performanceBand || 'target'
      if (!isSimulation) return `<tr><th>${DOMAIN_LABELS[domain]}</th><td>${number(row.total)} / ${number(report?.counts?.total)} 题</td><td>${number(row.correct)} / ${number(row.total)}</td><td>${number(row.total) ? `${number(row.correct / row.total * 100).toFixed(2).replace(/\.00$/, '')}%` : '未评估'}</td><td>${number(row.total) ? '本次覆盖' : '未评估'}</td></tr>`
      if (!number(row.total)) return `<tr><th>${DOMAIN_LABELS[domain]}</th><td>0%</td><td>0 / 0</td><td>未评估</td><td>未评估</td></tr>`
      return `<tr><th>${DOMAIN_LABELS[domain]}</th><td>${number(row.weight ?? report?.domainWeights?.[domain])}%</td><td>${number(row.correct)} / ${number(row.total)}</td><td>${number(row.scorePercent).toFixed(2).replace(/\.00$/, '')}%</td><td><span class="practice-report-band" style="--band-color:${BAND_COLORS[band] || BAND_COLORS.target}">${BAND_LABELS[band] || band}</span></td></tr>`
    }).join('')
  }

  function renderQuestionReview(root, report, options) {
    const section = root.querySelector('[data-question-review]')
    if (!section) return
    const questions = options.questions || []
    const answers = options.answers || {}
    const wrongIds = new Set((report.wrongQuestionIds || []).map(text))
    const unscoredIds = new Set((report.unscoredQuestions || []).map(item=>text(item.questionId)))
    const status = question => answers[question.id]?.correct === true ? 'correct'
      : wrongIds.has(text(question.id)) || answers[question.id]?.correct === false ? 'wrong' : 'unanswered'
    const counts = { all: questions.length, correct: 0, wrong: 0 }
    questions.forEach(question => { const key = status(question); if (key in counts) counts[key] += 1 })
    const labels = { all: '全部', correct: '答对', wrong: '答错' }
    section.innerHTML = `<h2>题目回顾</h2><div class="practice-review-filters" role="group" aria-label="按答题结果筛选">${Object.keys(labels).map(key => `<button type="button" data-review-filter="${key}" aria-pressed="false">${labels[key]}（${counts[key]}）</button>`).join('')}</div><div data-review-content aria-live="polite"></div>`
    const select = filter => {
      section.querySelectorAll('[data-review-card]').forEach(card=>global.KGQuestionComments?.teardown(card))
      section.querySelectorAll('[data-review-filter]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.reviewFilter === filter)))
      const rows = questions.map((question, index) => ({ question, index })).filter(({ question }) => filter === 'all' || status(question) === filter)
      section.querySelector('[data-review-content]').innerHTML = rows.length ? rows.map(({ question, index }) => {
        const answer = answers[question.id] || {}
        const selected = Array.isArray(answer.selectedAnswerIds) ? answer.selectedAnswerIds.map(text) : [text(answer.selectedAnswer)].filter(Boolean)
        const correct = (question.correctAnswerIds || []).map(text)
        const outcome = status(question)
        return `<article class="practice-review-card" data-review-card="${escapeHTML(question.id)}"><header><h3>第 ${index + 1} 题</h3><span class="practice-review-status is-${outcome}">${outcome === 'correct' ? '答对' : outcome === 'wrong' ? '答错' : '未作答'}${unscoredIds.has(text(question.id)) ? ' · 不计分' : ''}</span></header><p class="practice-review-stem">${stemMarkup(escapeHTML(question.stem))}</p>${global.KGQuestionMaterials?.render(question,{selectedPairs:answer.selectedPairs||{},readOnly:true,reveal:true})||''}<ol class="practice-review-options">${(question.options || []).map(option => `<li class="${correct.includes(text(option.id)) ? 'is-correct' : selected.includes(text(option.id)) ? 'is-wrong' : ''}"><strong>${escapeHTML(option.id)}</strong><span>${escapeHTML(option.text)}</span></li>`).join('')}</ol><div class="practice-review-answers"><span>你的答案：${escapeHTML(question.type==='matching'?global.KGQuestionAnswerSet?.answerText(question,answer.selectedPairs):selected.join('、') || '未作答')}</span><span>正确答案：${escapeHTML(question.type==='matching'?global.KGQuestionAnswerSet?.answerText(question,question.matching?.correctPairs):correct.join('、') || '暂无')}</span></div><div class="practice-review-explanation"><strong>题目解析</strong><p>${escapeHTML(text(question.explanation).trim() || '暂无解析')}</p><button type="button" class="practice-secondary-btn" data-question-feedback="${escapeHTML(question.id)}">解析有误或缺失？反馈此题</button></div></article>`
      }).join('') : `<p class="practice-review-empty">${filter === 'wrong' ? '本次没有答错的题目。' : filter === 'correct' ? '本次没有答对的题目。' : '暂无可回顾的题目。'}</p>`
    }
    const mountComments = () => {
      if (!global.KGQuestionComments?.mountCards) return
      const cards = Array.from(section.querySelectorAll('[data-review-card]')).map(card => ({ card, questionId: card.dataset.reviewCard }))
      global.KGQuestionComments.mountCards({ cards })
    }
    const selectWithComments = filter => {
      select(filter); mountComments()
      section.querySelectorAll('[data-question-feedback]').forEach(button => button.addEventListener('click', () => {
        const question=questions.find(item=>text(item.id)===button.dataset.questionFeedback)
        global.KGSupportCenter?.openQuestionFeedback({questionId:button.dataset.questionFeedback,paperId:question?.paperId || options.paperId || report.paperId,releaseId:question?.releaseId || options.releaseId || report.releaseId,sessionId:report.sessionId})
      }))
    }
    section.querySelectorAll('[data-review-filter]').forEach(button => button.addEventListener('click', () => selectWithComments(button.dataset.reviewFilter)))
    selectWithComments(options.reviewFilter === 'all' ? 'all' : 'wrong')
    root.querySelector('[data-report-review-wrong]')?.addEventListener('click', () => {
      selectWithComments('wrong');section.scrollIntoView({behavior:'smooth',block:'start'});
    })
    root.querySelector('[data-report-review-all]')?.addEventListener('click', () => {
      selectWithComments('all')
      section.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    if (!options.onReviewQuestion) root.querySelectorAll('[data-report-unscored]').forEach(button=>button.addEventListener('click',()=>{
      selectWithComments('all')
      const card=Array.from(section.querySelectorAll('[data-review-card]')).find(item=>item.dataset.reviewCard===button.dataset.reportUnscored)
      if(card){card.tabIndex=-1;card.scrollIntoView({behavior:'smooth',block:'start'});card.focus({preventScroll:true})}
    }))
  }

  function render(root, report, options = {}) {
    if (!root || !report || report.official !== false) return false
    root.classList.add('has-practice-report')
    const counts = report.counts || {}
    const score = number(report.scorePercent)
    const isSimulation = report.reportKind === 'simulation' || (!report.reportKind && number(counts.total) >= 60 && !['revenge', 'scholar'].includes(report.mode))
    const unscored = isSimulation && Array.isArray(report.unscoredQuestions) ? report.unscoredQuestions : []
    const pretestNote = unscored.length ? `<section class="practice-report-domain-unavailable practice-report-unscored" aria-label="不计分题说明"><h2>不计分题说明</h2><p>本卷共 ${number(counts.total)} 题，其中 ${number(counts.total)-unscored.length} 道计分题、${unscored.length} 道不计分题。模拟分、通过判定及领域成绩仅按计分题计算；上方答对、答错、未答及全卷正确率仍统计全部题目，错题复盘与经验不受影响。</p><p>以下题目由系统在本次练习开始时随机选定，名单已固定，仅用于模拟，不代表 PMI 真实考试中的预试题。</p><div class="practice-review-filters">${unscored.map(item=>{const label=`第 ${number(item.number)} 题`;return Array.isArray(options.questions)||options.onReviewQuestion?`<button type="button" data-report-unscored="${escapeHTML(item.questionId)}" aria-label="回看${label}（不计分）">${label}</button>`:`<span>${label}</span>`}).join('')}</div></section>` : ''
    const resultClass = report.passed ? 'is-pass' : 'is-fail'
    const questionNumbers = options.questionNumbers || {}
    const wrongIds = Array.isArray(report.wrongQuestionIds) ? report.wrongQuestionIds : []
    const next=options.onNextPractice&&options.nextPractice;
    const nextCount=number(next?.count),newCount=Math.min(nextCount,number(next?.remainingUnseen));
    const nextLabel=nextCount?(newCount===nextCount?`继续练 ${nextCount} 道未做题`:newCount?`继续短练 ${nextCount} 题`:`复习 ${nextCount} 题`):'';
    const nextDetail=nextCount?`未做 ${newCount} 题 · 复习 ${nextCount-newCount} 题。优先未做题，案例题保持完整；以开始时的最新进度为准。`:'';
    const domainDataComplete = report.domainDataComplete !== false
    const domainTaggedTotal = Object.keys(DOMAIN_LABELS).reduce((sum, domain) => sum + number(report?.domains?.[domain]?.total), 0)
    const wrongButtons = wrongIds.map((id) => {
      const label = questionNumbers[id] ? `第 ${questionNumbers[id]} 题` : text(id)
      return `<button type="button" data-review-question="${escapeHTML(id)}" aria-label="回看${escapeHTML(label)}">${escapeHTML(label)}</button>`
    }).join('')
    root.innerHTML = `<article class="practice-result-report"><button type="button" class="practice-report-back" data-report-lobby="top" aria-label="返回练习大厅"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M15.5 4.5 8 12l7.5 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>返回大厅</span></button><button type="button" class="practice-summary-fab" data-report-summary aria-label="返回练习摘要" title="返回练习摘要"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 20V10h3v10zm6 0V4h3v16zm6 0v-7h3v7z" fill="currentColor"/></svg><span>练习摘要</span></button>
      <header class="practice-report-header"><img class="practice-report-logo" src="/assets/logo.jpg" alt="logo"/><div><span>${isSimulation ? 'SIMULATION REPORT' : 'PRACTICE SUMMARY'}</span><h1>${isSimulation ? 'PMP 模拟成绩分析报告' : '本次练习摘要'}</h1></div></header>
      <section class="practice-report-meta"><div><span>学员</span><strong>${escapeHTML(report.learner || '当前学员')}</strong></div><div><span>试卷</span><strong>${escapeHTML(report.paperName || 'PMP 模拟练习')}</strong></div><div><span>日期</span><strong>${escapeHTML(report.examDate || report.completedAt || '')}</strong></div><div><span>报告编号</span><strong>${escapeHTML(report.reportNumber || report.sessionId || '')}</strong></div></section>
      <section class="practice-report-overall ${isSimulation ? resultClass : ''}"><div><span>${isSimulation ? 'OVERALL PERFORMANCE' : 'PRACTICE COVERAGE'}</span><h2>${isSimulation ? escapeHTML(report.resultLabel || `模拟考试结果：${report.passed ? 'PASS' : 'FAIL'}`) : '本次练习摘要'}</h2><p>${isSimulation ? '本结果按本次会话的冻结规则生成。' : '仅反映本次抽取题目的表现。'}</p></div><div class="practice-report-score"><strong>${isSimulation ? score.toFixed(2).replace(/\.00$/, '') : number(report.accuracyPercent).toFixed(2).replace(/\.00$/, '')}</strong><span>${isSimulation ? `模拟分 / 100${report.maxScore ? ` · ${number(report.rawScore)} / ${number(report.maxScore)} 原始分` : ''}` : '本次正确率 / 100'}</span></div></section>
      ${isSimulation ? `<section class="practice-report-band-scale" aria-label="总体表现区间"><div class="practice-report-band-track">${bandScaleMarkup(report)}<i style="left:${Math.max(0, Math.min(100, score))}%" aria-label="你的模拟分 ${score}"></i></div></section>` : ''}
      <section class="practice-report-counts"><div><span>总题数</span><strong>${number(counts.total)}</strong></div><div><span>答对</span><strong>${number(counts.correct)}</strong></div><div><span>答错</span><strong>${number(counts.wrong)}</strong></div><div><span>未答</span><strong>${number(counts.unanswered)}</strong></div><div><span>${unscored.length?'全卷正确率':'正确率'}</span><strong>${number(report.accuracyPercent ?? score).toFixed(2).replace(/\.00$/, '')}%</strong></div><div><span>累计用时</span><strong>${durationLabel(report.durationMs)}</strong></div>${options.experience == null ? '' : `<div><span>本次经验</span><strong>${number(options.experience)}</strong></div>`}</section>
      ${pretestNote}
      <section class="practice-report-next"><h2>下一步建议</h2>${nextCount?`<p>${escapeHTML(nextDetail)}</p><button type="button" class="practice-primary-btn" data-report-next>${escapeHTML(nextLabel)}</button>`:''}${wrongIds.length?'<button type="button" class="practice-secondary-btn" data-report-review-wrong>回看本次错题</button>':''}<ul>${(isSimulation ? (Array.isArray(report.recommendations) ? report.recommendations.filter(item=>wrongIds.length||!String(item).includes('本次错题')) : []) : [wrongIds.length?'优先复盘本次错题及对应知识点':number(counts.unanswered)>0?'先回看本次未答题目和解析，再练习未做过的题目':report.mode==='revenge'?'返回错题区查看待验证或已掌握状态，按到期提示继续巩固':'继续练习未做过的题目，扩大知识覆盖', '扩大题目覆盖后再判断各领域的整体表现']).map(item => `<li>${escapeHTML(item)}</li>`).join('')}</ul></section>
      ${domainDataComplete && isSimulation
        ? `<section class="practice-report-breakdown"><header><span>EXAM BREAKDOWN</span><h2>考试领域分析</h2><p>扇区大小代表领域占比，颜色代表本领域的模拟表现等级。</p>${legendMarkup()}</header>${pieMarkup(report)}</section>
      <section class="practice-report-domains"><h2>各领域成绩</h2><div class="practice-report-table-scroll"><table class="practice-report-domain-table"><thead><tr><th>领域</th><th>占比</th><th>答对 / 总数</th><th>得分率</th><th>表现</th></tr></thead><tbody>${domainRows(report, true)}</tbody></table></div></section>`
        : isSimulation ? `<section class="practice-report-domain-unavailable" role="status"><h2>领域分析暂不可用</h2><p>本试卷包含未标注 PMP 领域的历史题目；总体成绩仍按${unscored.length?'本次计分题':'全部题目'}计算，为避免误导，本次不展示领域饼图与领域等级。</p></section>`
        : domainTaggedTotal ? `<section class="practice-report-breakdown"><header><h2>本次题目领域分布</h2><p>按实际题数统计，颜色仅用于区分领域。</p></header>${coverageMarkup(report)}</section><section class="practice-report-domains"><h2>本次领域覆盖</h2><div class="practice-report-table-scroll"><table class="practice-report-domain-table"><thead><tr><th>领域</th><th>覆盖</th><th>答对 / 总数</th><th>本次正确率</th><th>状态</th></tr></thead><tbody>${domainRows(report, false)}</tbody></table></div>${domainDataComplete ? '' : '<p>部分历史题目缺少领域标注，已计入上方“未标注”题量。</p>'}</section>`
        : `<section class="practice-report-domain-unavailable" role="status"><h2>暂无考试领域数据</h2><p>本套题目尚未划分考试领域，本次不展示领域分布与覆盖统计；正确率与错题复盘不受影响。</p></section>`}
      <nav aria-label="报告操作" class="practice-report-actions">${options.onReviewAll || Array.isArray(options.questions) ? '<button type="button" class="practice-secondary-btn" data-report-review-all="true">回看全部题目与解析</button>' : ''}<button type="button" class="practice-primary-btn" data-report-again="true">再练一次</button><button type="button" class="practice-secondary-btn" data-report-lobby="true">返回大厅</button></nav>
      <section class="practice-report-wrong"><div><h2>本次错题</h2><p>${wrongIds.length ? `共 ${wrongIds.length} 道，${Array.isArray(options.questions) ? '下方已统一展开错题与解析，也可筛选全部或答对的题目。' : '点击题号只读回看答案与解析。'}` : '本次作答没有错题。'}</p></div><div class="practice-report-wrong-list">${wrongButtons}</div></section>
      ${Array.isArray(options.questions) ? '<section class="practice-report-review" data-question-review></section>' : ''}
      <p class="practice-report-disclaimer">${isSimulation ? escapeHTML(report.disclaimer || '平台模拟判定，不代表 PMI 官方考试成绩') : '本报告只反映本次练习题目，不代表考试通过情况'}</p>
      <div class="practice-report-page">${escapeHTML(report.pageNumber || '1 / 1')}</div>
    </article>`
    root.querySelector('[data-report-summary]')?.addEventListener('click',()=>root.querySelector('.practice-report-header')?.scrollIntoView({behavior:'smooth',block:'start'}))
    root.querySelectorAll('[data-review-question]').forEach(button => button.addEventListener('click', () => options.onReviewWrong?.(button.dataset.reviewQuestion)))
    if (!Array.isArray(options.questions)) root.querySelector('[data-report-review-all]')?.addEventListener('click', () => options.onReviewAll?.())
    if (!Array.isArray(options.questions)) root.querySelector('[data-report-review-wrong]')?.addEventListener('click',()=>options.onReviewWrong?.(wrongIds[0]))
    root.querySelector('[data-report-next]')?.addEventListener('click',()=>options.onNextPractice?.())
    renderQuestionReview(root, report, options)
    if(options.onReviewQuestion)root.querySelectorAll('[data-report-unscored]').forEach(button=>button.addEventListener('click',()=>options.onReviewQuestion(button.dataset.reportUnscored)))
    global.KGQuestionMaterials?.bindMedia(root)
    root.querySelector('[data-report-again]')?.addEventListener('click', () => options.onAgain?.())
    root.querySelectorAll('[data-report-lobby]').forEach(button => button.addEventListener('click', () => options.onLobby?.()))
    return true
  }

  global.KGPracticeResultReport = Object.freeze({ render, BAND_COLORS })
})(window)
