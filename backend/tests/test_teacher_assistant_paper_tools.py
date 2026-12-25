"""教师助手对话式试卷编辑工具（list/get/update/publish）的回归测试。"""

import asyncio
import json
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from test_teacher_assistant import users, login


def _seed_paper(owner, paper_id, bank_id=None, question_count=2, released=False):
    """建一张 owner 名下的草稿卷（可选造 active 发布行），返回题目 ID 列表。"""
    from app.db.session import AsyncSessionLocal
    from app.models.paper_release import PaperRelease
    from app.models.question import ExamPaper, PaperQuestion, Question, QuestionBank

    bank_id = bank_id or f'{paper_id}-bank'
    qids = [f'{paper_id}-q{i}' for i in range(1, question_count + 1)]

    async def seed():
        async with AsyncSessionLocal() as db:
            db.add(QuestionBank(id=bank_id, owner_id=owner, name='测试题库'))
            await db.flush()
            for qid in qids:
                db.add(Question(
                    id=qid, bank_id=bank_id, title=f'题目{qid}', type='single_choice',
                    scope='internal',
                    stem_parts=[{'type': 'text', 'text': '题干'}],
                    options=[{'id': 'a', 'text': '选项A'}, {'id': 'b', 'text': '选项B'}],
                    correct_answer='a', correct_answer_ids=[],
                    analysis='根据题干选择正确选项。', revision=1,
                    content_metadata={'subjectFacets': [
                        {'dimensionId': 'exam-domain', 'valueId': 'people'}]}))
            db.add(ExamPaper(
                id=paper_id, owner_id=owner, name='测试卷', subject='PMP',
                total_count=question_count, status='draft', revision=1,
                created_by=owner, updated_by=owner))
            await db.flush()
            for index, qid in enumerate(qids):
                db.add(PaperQuestion(paper_id=paper_id, question_id=qid, order_index=index, score=2))
            if released:
                db.add(PaperRelease(id=f'{paper_id}-rel', paper_id=paper_id, version=1,
                                    status='published', name='测试卷', subject='PMP',
                                    publisher_id=owner, question_count=question_count))
            await db.commit()
    asyncio.run(seed())
    return qids


def _session_and_job(client, username):
    login(client, username)
    sid = client.post('/api/v1/teacher-assistant/sessions').json()['session']['id']
    url = '/api/v1/teacher-assistant/sessions/' + sid
    jid = client.post(url + '/messages', json={'content': '整理试卷', 'requestId': uuid4().hex}).json()['session']['job']['id']

    async def running():
        from app.db.session import AsyncSessionLocal
        from app.models.teacher_assistant import TeacherAssistantJob as Job
        async with AsyncSessionLocal() as db:
            job = await db.get(Job, jid)
            job.status = 'running'
            await db.commit()
    asyncio.run(running())
    return sid, jid


def _payload(result):
    return json.loads(result['content'][0]['text'])


def test_catalog_and_prompt_cover_paper_tools():
    from app.services.teacher_assistant_tool_catalog import definitions
    from app.worker.teacher_assistant import CONVERSATION_SYSTEM
    names = {t['name'] for t in definitions()}
    assert {'list_papers', 'get_paper', 'update_paper_content', 'update_question_content', 'set_paper_published'} <= names
    for name in ('list_papers', 'get_paper', 'update_paper_content', 'update_question_content', 'set_paper_published'):
        assert json.dumps(next(t for t in definitions() if t['name'] == name), ensure_ascii=False)
    assert '全量替换' in CONVERSATION_SYSTEM
    assert 'released=true' in CONVERSATION_SYSTEM
    assert '下架' in CONVERSATION_SYSTEM


def test_list_and_get_paper_cover_all_owners():
    """试卷工具不限 owner：任一老师可列出/读取/编辑系统中全部试卷。"""
    from app.services import teacher_assistant_tools as tools
    a, b, _ = users()
    with TestClient(app) as c:
        qids = _seed_paper(a, 'pap-list-a')
        sid_a, jid_a = _session_and_job(c, a)
        sid_b, jid_b = _session_and_job(c, b)

        async def run():
            # 全量回归时同库已有其他用例残留的试卷，断言只看本用例的目标卷，不依赖全库计数。
            listed = _payload(await tools.call_tool(a, sid_a, jid_a, 'list_papers', {}))
            mine = next(p for p in listed['papers'] if p['id'] == 'pap-list-a')
            assert mine['released'] is False and mine['revision'] == 1
            assert mine['questionCount'] == 2

            other = _payload(await tools.call_tool(b, sid_b, jid_b, 'list_papers', {}))
            assert 'pap-list-a' in [p['id'] for p in other['papers']]

            detail = _payload(await tools.call_tool(a, sid_a, jid_a, 'get_paper', {'paperId': 'pap-list-a'}))
            assert detail['released'] is False and detail['revision'] == 1
            assert [q['questionId'] for q in detail['questions']] == qids
            assert detail['questions'][0]['bankId'] and detail['questions'][0]['order'] == 1

            cross = _payload(await tools.call_tool(b, sid_b, jid_b, 'get_paper', {'paperId': 'pap-list-a'}))
            assert cross['released'] is False and cross['revision'] == 1

            edited = _payload(await tools.call_tool(b, sid_b, jid_b, 'update_paper_content', {
                'paperId': 'pap-list-a', 'expectedRevision': 1,
                'questions': [{'bankId': 'pap-list-a-bank', 'questionId': q, 'order': order}
                              for order, q in enumerate(reversed(qids), 1)]}))
            assert edited['ok'] is True and edited['revision'] == 2

            missing = _payload(await tools.call_tool(b, sid_b, jid_b, 'get_paper', {'paperId': '不存在'}))
            assert missing['ok'] is False and missing['error'] == 'NOT_FOUND'
        asyncio.run(run())


def test_reorder_updates_draft_and_rejects_bad_input():
    from app.db.session import AsyncSessionLocal
    from app.models.question import PaperQuestion
    from app.services import teacher_assistant_tools as tools
    a, _, _ = users()
    with TestClient(app) as c:
        qids = _seed_paper(a, 'pap-reorder', question_count=3)
        sid, jid = _session_and_job(c, a)

        async def run():
            bank = 'pap-reorder-bank'
            bad = _payload(await tools.call_tool(a, sid, jid, 'update_paper_content', {
                'paperId': 'pap-reorder', 'expectedRevision': 1,
                'questions': [{'bankId': bank, 'questionId': qids[0], 'order': 2},
                              {'bankId': bank, 'questionId': qids[1], 'order': 2}]}))
            assert bad['ok'] is False and bad['error'] == 'INVALID'

            ok = _payload(await tools.call_tool(a, sid, jid, 'update_paper_content', {
                'paperId': 'pap-reorder', 'expectedRevision': 1,
                'questions': [{'bankId': bank, 'questionId': q, 'order': order}
                              for order, q in enumerate(reversed(qids), 1)]}))
            assert ok['ok'] is True and ok['revision'] == 2 and ok['questionCount'] == 3

            async with AsyncSessionLocal() as db:
                rows = (await db.execute(
                    __import__('sqlalchemy').select(PaperQuestion.question_id)
                    .where(PaperQuestion.paper_id == 'pap-reorder')
                    .order_by(PaperQuestion.order_index))).scalars().all()
            assert rows == list(reversed(qids))

            conflict = _payload(await tools.call_tool(a, sid, jid, 'update_paper_content', {
                'paperId': 'pap-reorder', 'expectedRevision': 1,
                'questions': [{'bankId': bank, 'questionId': q, 'order': order}
                              for order, q in enumerate(qids, 1)]}))
            assert conflict['ok'] is False and conflict['error'] == 'REVISION_CONFLICT'
            assert conflict['currentRevision'] == 2
        asyncio.run(run())


def test_delete_limit_blocks_mass_removal():
    from app.services import teacher_assistant_tools as tools
    a, _, _ = users()
    with TestClient(app) as c:
        qids = _seed_paper(a, 'pap-bulk', question_count=25)
        sid, jid = _session_and_job(c, a)

        async def run():
            bank = 'pap-bulk-bank'
            keep = [{'bankId': bank, 'questionId': q, 'order': order} for order, q in enumerate(qids[:3], 1)]
            denied = _payload(await tools.call_tool(a, sid, jid, 'update_paper_content', {
                'paperId': 'pap-bulk', 'expectedRevision': 1, 'questions': keep}))
            assert denied['ok'] is False and denied['error'] == 'TOO_MANY_DELETIONS'
            assert '22' in denied['message']

            allowed = _payload(await tools.call_tool(a, sid, jid, 'update_paper_content', {
                'paperId': 'pap-bulk', 'expectedRevision': 1,
                'questions': [{'bankId': bank, 'questionId': q, 'order': order}
                              for order, q in enumerate(qids[:10], 1)]}))
            assert allowed['ok'] is True and allowed['questionCount'] == 10
        asyncio.run(run())


def test_published_paper_rejects_content_edits_but_allows_lifecycle():
    from app.db.session import AsyncSessionLocal
    from app.models.paper_release import PaperRelease
    from app.services import teacher_assistant_tools as tools
    a, _, _ = users()
    with TestClient(app) as c:
        qids = _seed_paper(a, 'pap-pub', question_count=2, released=True)
        sid, jid = _session_and_job(c, a)

        async def run():
            bank = 'pap-pub-bank'
            edit = _payload(await tools.call_tool(a, sid, jid, 'update_paper_content', {
                'paperId': 'pap-pub', 'expectedRevision': 1,
                'questions': [{'bankId': bank, 'questionId': qids[0], 'order': 1}]}))
            assert edit['ok'] is False and edit['error'] == 'PAPER_PUBLISHED'

            patch = _payload(await tools.call_tool(a, sid, jid, 'update_question_content', {
                'questionId': qids[0], 'patch': {'analysis': '试图修改'}}))
            assert patch['ok'] is False and patch['error'] == 'PAPER_PUBLISHED'

            withdraw = _payload(await tools.call_tool(a, sid, jid, 'set_paper_published', {
                'paperId': 'pap-pub', 'published': False, 'expectedRevision': 1}))
            assert withdraw['ok'] is True and withdraw['status'] == 'draft'

            async with AsyncSessionLocal() as db:
                release = await db.get(PaperRelease, 'pap-pub-rel')
                assert release.status == 'withdrawn'

            republish = _payload(await tools.call_tool(a, sid, jid, 'set_paper_published', {
                'paperId': 'pap-pub', 'published': True, 'expectedRevision': 2}))
            assert republish['ok'] is True and republish['status'] == 'published'
        asyncio.run(run())


def test_question_patch_updates_and_validation_failures():
    from app.db.session import AsyncSessionLocal
    from app.models.question import Question
    from app.services import teacher_assistant_tools as tools
    a, _, _ = users()
    with TestClient(app) as c:
        qids = _seed_paper(a, 'pap-patch', question_count=2)
        sid, jid = _session_and_job(c, a)

        async def run():
            ok = _payload(await tools.call_tool(a, sid, jid, 'update_question_content', {
                'questionId': qids[0], 'patch': {'analysis': '新解析内容。'}}))
            assert ok['ok'] is True
            async with AsyncSessionLocal() as db:
                question = await db.get(Question, qids[0])
                assert question.analysis == '新解析内容。'

            invalid = _payload(await tools.call_tool(a, sid, jid, 'update_question_content', {
                'questionId': qids[1], 'patch': {'type': 'multiple_choice'}}))
            assert invalid['ok'] is False and invalid['error'] == 'IMPORT_VALIDATION_FAILED'

            missing = _payload(await tools.call_tool(a, sid, jid, 'update_question_content', {
                'questionId': '不存在', 'patch': {'analysis': 'x'}}))
            assert missing['ok'] is False and missing['error'] == 'NOT_FOUND'

            empty = _payload(await tools.call_tool(a, sid, jid, 'update_question_content', {
                'questionId': qids[0], 'patch': {}}))
            assert empty['ok'] is False and empty['error'] == 'INVALID'
        asyncio.run(run())


def test_question_shared_with_published_paper_is_frozen():
    from app.db.session import AsyncSessionLocal
    from app.models.question import ExamPaper, PaperQuestion
    from app.services import teacher_assistant_tools as tools
    a, _, _ = users()
    with TestClient(app) as c:
        qids = _seed_paper(a, 'pap-draft', question_count=1)
        shared = qids[0]
        _seed_paper(a, 'pap-live', bank_id='pap-live-bank', question_count=0, released=True)

        async def link():
            async with AsyncSessionLocal() as db:
                db.add(PaperQuestion(paper_id='pap-live', question_id=shared, order_index=0, score=1))
                await db.commit()
        asyncio.run(link())
        sid, jid = _session_and_job(c, a)

        async def run():
            denied = _payload(await tools.call_tool(a, sid, jid, 'update_question_content', {
                'questionId': shared, 'patch': {'analysis': '试图修改'}}))
            assert denied['ok'] is False and denied['error'] == 'PAPER_PUBLISHED'
        asyncio.run(run())
