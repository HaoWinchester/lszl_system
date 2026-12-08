"""v1 API 路由聚合。"""

from fastapi import APIRouter

from app.api.v1 import (
    analytics,
    auth,
    content_prep,
    course_management,
    engagement,
    files,
    health,
    learning,
    papers,
    paper_releases,
    payments,
    practice_growth,
    question_catalog,
    question_comments,
    question_favorites,
    question_materials,
    questions,
    subscriptions,
    system,
    training,
    users,
    wechat_mini_auth,
)

api_router = APIRouter()
api_router.include_router(health.router, tags=["health"])
api_router.include_router(auth.router)
api_router.include_router(wechat_mini_auth.router)
api_router.include_router(users.router)
api_router.include_router(system.router)
api_router.include_router(files.router)
api_router.include_router(questions.router)
api_router.include_router(question_comments.router)
api_router.include_router(question_comments.counts_router)
api_router.include_router(question_favorites.router)
api_router.include_router(papers.router)
api_router.include_router(paper_releases.router)
api_router.include_router(question_catalog.router)
api_router.include_router(question_materials.router)
api_router.include_router(content_prep.router)
api_router.include_router(course_management.router)
api_router.include_router(training.router)
api_router.include_router(learning.router)
api_router.include_router(practice_growth.router)
api_router.include_router(subscriptions.router)
api_router.include_router(payments.router)
api_router.include_router(analytics.router)
api_router.include_router(engagement.router)

from app.api.v1 import teacher_assistant
api_router.include_router(teacher_assistant.router)

from app.api.v1 import finance
api_router.include_router(finance.router)

from app.api.v1 import graph_assets
api_router.include_router(graph_assets.router)

from app.api.v1 import graph_imports
api_router.include_router(graph_imports.router)

from app.api.v1 import graph_questions
api_router.include_router(graph_questions.router)

from app.api.v1 import graph_templates
api_router.include_router(graph_templates.router)

from app.api.v1 import knowledge_audio
api_router.include_router(knowledge_audio.router)
