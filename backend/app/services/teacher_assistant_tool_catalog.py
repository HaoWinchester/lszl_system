"""Dependency-free MCP schemas, available before business services initialize."""

def definitions():
    def tool(name,description,properties,required=()):
        return {'name':name,'description':description,'inputSchema':{'type':'object','properties':properties,'required':list(required),'additionalProperties':False}}
    uid={'type':'string','description':'list_files 中真实的上传 ID'}
    intent={'type':'object','properties':{
        'reply':{'type':'string'},
        'settings':{'type':'object','properties':{
            'names':{'type':'object','additionalProperties':{'type':'string'},'description':'精确命名：以真实上传 ID 为键、老师要求的完整名称为值。“命名为 X”必须使用此字段；如已有旧后缀，需同时将 nameSuffix 设为 ""。'},
            'nameSuffix':{'type':'string','description':'仅当老师明确要求追加后缀时使用；不能用于“命名为”。'},
            'allowedRoles':{'type':'array','items':{'type':'string','enum':['teacher','student','admin','viewer']},'description':'明确可见角色。“只有教师能看到”填写 ["teacher"]；教师和学员填写 ["teacher","student"]。未指定时省略以保留已有范围；只有明确撤销所有开放角色时使用 []，不能用空数组代替明确指定的角色。'},
            'accessLevel':{'type':'string','enum':['private','free','member'],'description':'访问等级；与 allowedRoles 独立。'},
            'enabledModes':{'type':'array','items':{'type':'string','enum':['deep_recall','multi_question_canvas','practice_mode']}},
            'duplicatePolicy':{'type':'string','enum':['independent','reuse','cancel']},
            'publish':{'type':'boolean'},'directPublish':{'type':'boolean'}}},
        'items':{'type':'array','items':{'type':'object'}},
        'blockers':{'type':'array','items':{'type':'string'}}}}
    return [tool('list_files','列出此会话实际附件及解析状态；没有附件时明确返回空列表。',{}),
        tool('read_file','默认不传 page，按全文 offset 连续读取完整 JSON 或有来源标注的文档，每次最多8000字符。按 nextRead 续读；仅定位特定段落/页时传 page，单段结束不代表全文结束。',{'uploadId':uid,'page':{'type':'integer','minimum':1},'offset':{'type':'integer','minimum':0},'limit':{'type':'integer','minimum':1,'maximum':8000}},['uploadId']),
        tool('read_image','读取附件页面真实图像。返回视觉 image block；OCR 文本不等于视觉理解。',{'uploadId':uid,'name':{'type':'string'}},['uploadId','name']),
        tool('prepare_import','仅在老师要求导入、整理题库或修改预览时生成可审核预览。不能执行导入/发布。settings/items 使用教师整理协议；文档首次提取 questions 须由你读取原文后忠实提交，最多500题，之后用筛选/patch修改，不能重写原题。核对返回的 settings 和 items.name 是否落实老师要求，不符时更正预览。',{'intent':intent},['intent']),
        tool('list_papers','列出系统中全部试卷，含所有老师/管理员名下（id/名称/题型/题目数/是否已发布/revision）。老师提到某张试卷但未给 ID 时，先调用本工具定位；平时不要主动调用。',{}),
        tool('get_paper','读取一张试卷的完整内容：每题的顺序、题干摘要、题型、答案要点与 revision。任何编辑操作前必须先调用本工具获取真实题目列表和 revision，禁止凭记忆或猜测编辑。',{'paperId':{'type':'string','description':'list_papers 返回的试卷 ID'}},['paperId']),
        tool('update_paper_content','按提交的完整列表原子替换试卷题目（用于调整顺序、删除题目、追加已有题目）。注意：这是全量替换——列表里没写的题会被移除，必须基于 get_paper 的最新结果提交完整列表（每项含 bankId/questionId/order，order 从 1 连续、不重复，1~500 题；score 省略则沿用原值或默认 1 分）。一次最多删除 20 题；已发布给学生看的试卷会被拒绝，需先下架。',{'paperId':{'type':'string'},'expectedRevision':{'type':'integer','minimum':1,'description':'get_paper 返回的 revision'},'questions':{'type':'array','items':{'type':'object','properties':{'bankId':{'type':'string','description':'get_paper 返回的每题 bankId'},'questionId':{'type':'string'},'order':{'type':'integer','minimum':1},'score':{'type':'number','minimum':0}},'required':['bankId','questionId','order'],'additionalProperties':False},'description':'修改后的完整题目列表，按目标顺序排列'}},['paperId','expectedRevision','questions']),
        tool('update_question_content','按字段修改单道题的内容（题干/选项/答案/解析/题型/难度）。只提交老师明确要求修改的字段，不要猜测或重写未提及的内容；不清楚现状时先用 get_paper 查看。一次只改一题，多题逐次调用。已发布试卷中的题目会被拒绝。',{'questionId':{'type':'string'},'patch':{'type':'object','description':'要修改的字段子集，如 {"analysis":"新解析"} 或 {"correctAnswer":"B"}；字段含义与题目结构一致','additionalProperties':True}},['questionId','patch']),
        tool('set_paper_published','上架或下架试卷。上架会冻结当前草稿生成新的发布版本并对学生可见；下架后学生不可再做这张卷。必须老师明确说过上架/下架才调用，不得自行决定。',{'paperId':{'type':'string'},'published':{'type':'boolean','description':'true=上架，false=下架'},'expectedRevision':{'type':'integer','minimum':1,'description':'get_paper 返回的 revision'}},['paperId','published','expectedRevision'])]
