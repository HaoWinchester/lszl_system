"""ORM 模型汇总。新增模型在此 import，供 Alembic autogenerate 检测。"""

from app.models.browser_session import RevokedBrowserSession
from app.models.email_verify_code import EmailVerifyCode
from app.models.wechat_account import WechatAccountTicket
from app.models.analytics import FeatureUsageEvent
from app.models.content_prep import (
    ContentPrepDraft,
    Principle,
    QuestionAuditLog,
    QuestionBankCollaborator,
    QuestionEditLock,
    QuestionTagConfig,
    QuestionUploadBatch,
    SynthesisPreset,
)
from app.models.course_management import CourseDraft, CourseRelease, LearningTask
from app.models.file import CurrentFile, FileContent, FileTag, Folder, GraphFile, Tag
from app.models.engagement import Announcement, AnnouncementAudience, Feedback, FeedbackReceipt, FeedbackReply, MessageReceipt
from app.models.finance import FinanceRecord
from app.models.guided_learning import GuidedActivity, GuidedCourse, GuidedCourseActivity, GuidedLearningProgress
from app.models.paper import PaperCategory, PaperGenerationBatch, PaperImportOperation
from app.models.payment_collection import PaymentCollection
from app.models.paper_release import PaperRelease, PaperReleaseQuestion
from app.models.practice_growth import PracticeGrowthAnswer, PracticeGrowthDay, PracticeGrowthSetting
from app.models.question import (
    ExamPaper,
    PaperQuestion,
    Question,
    QuestionBank,
    QuestionCleanupAudit,
)
from app.models.question_comment import QuestionComment, QuestionCommentFavorite, QuestionCommentLike
from app.models.question_favorite import QuestionFavorite
from app.models.recall_acceptance import ContentPrepRecallAcceptance
from app.models.runtime_migration import RuntimeMigrationItem, RuntimeMigrationRun
from app.models.runtime_state import RuntimeState
from app.models.shared_runtime_state import SharedRuntimeState
from app.models.subscription import RedeemCode, Subscription, SubscriptionOrder
from app.models.subject_facet import SubjectFacetSchema
from app.models.system import RoleTheme, SystemSetting
from app.models.security import SecurityIPBlock
from app.models.teaching_content import (
    ActivityCollection,
    ActivityOverride,
    ActivityTag,
    ContentSubject,
    ContentTaxonomy,
    RecallAssociationLibrary,
    TaxonomyNode,
    TeachingContentAudit,
    TeachingContentRevision,
)
from app.models.training import (
    CanvasWorkspace,
    LearningEvent,
    PersonalSynthesisCard,
    PracticeMistake,
    PracticeSession,
    PracticeVerification,
    RecallProgress,
    TrainingProgress,
)
from app.models.referral import ReferralBinding, ReferralCode
from app.models.user import User, UserAdminLog
from app.models.wechat_mini import WechatMiniAuthTicket, WechatMiniSession

__all__ = [
    "RevokedBrowserSession",
    "EmailVerifyCode",
    "ReferralBinding",
    "ReferralCode",
    "WechatAccountTicket",
    "User",
    "FeatureUsageEvent",
    "UserAdminLog",
    "WechatMiniAuthTicket",
    "WechatMiniSession",
    "RoleTheme",
    "SystemSetting",
    "FinanceRecord",
    "PaymentCollection",
    "SecurityIPBlock",
    "Folder",
    "GraphFile",
    "FileContent",
    "Tag",
    "FileTag",
    "CurrentFile",
    "QuestionBank",
    "QuestionBankCollaborator",
    "ContentPrepDraft",
    "Question",
    "QuestionComment",
    "QuestionCommentLike",
    "QuestionCommentFavorite",
    "QuestionFavorite",
    "Principle",
    "SynthesisPreset",
    "QuestionTagConfig",
    "QuestionEditLock",
    "QuestionUploadBatch",
    "QuestionAuditLog",
    "CourseDraft",
    "CourseRelease",
    "LearningTask",
    "ExamPaper",
    "PaperQuestion",
    "PaperCategory",
    "PaperGenerationBatch",
    "PaperImportOperation",
    "PaperRelease",
    "PaperReleaseQuestion",
    "PracticeGrowthAnswer",
    "PracticeGrowthDay",
    "PracticeGrowthSetting",
    "QuestionCleanupAudit",
    "ContentPrepRecallAcceptance",
    "TrainingProgress",
    "RecallProgress",
    "LearningEvent",
    "PersonalSynthesisCard",
    "PracticeMistake",
    "PracticeSession",
    "PracticeVerification",
    "CanvasWorkspace",
    "GuidedCourse",
    "GuidedActivity",
    "GuidedCourseActivity",
    "GuidedLearningProgress",
    "RuntimeState",
    "SharedRuntimeState",
    "RuntimeMigrationRun",
    "RuntimeMigrationItem",
    "SubjectFacetSchema",
    "ContentSubject",
    "ContentTaxonomy",
    "TaxonomyNode",
    "ActivityCollection",
    "ActivityTag",
    "ActivityOverride",
    "RecallAssociationLibrary",
    "TeachingContentAudit",
    "TeachingContentRevision",
]
from app.models.question_material import QuestionAsset, QuestionMaterial, QuestionMaterialRevision

from app.models.teacher_assistant import TeacherAssistantSession, TeacherAssistantUpload, TeacherAssistantJob

from app.models.graph_asset import GraphAsset
from app.models.graph_question import GraphQuestionBinding, GraphQuestionAttempt
from app.models.graph_template import GraphTemplate, GraphTemplateVersion, GraphTemplateLoad
from app.models.knowledge_audio import KnowledgeAudio
