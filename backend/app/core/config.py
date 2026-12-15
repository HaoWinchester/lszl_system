"""应用配置：从 .env 读取。"""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ENV: str = "dev"
    APP_NAME: str = "KG Graph API"
    API_V1_PREFIX: str = "/api/v1"
    QUESTION_CATALOG_CUTOVER_ENABLED: bool = False
    # 正式联网模式默认使用数据库 Files API；显式 false 仅保留受控兼容/回滚。
    # 切换前须保全旧图谱，runtime 旧键继续只读保留用于审计。
    GRAPH_FILES_API_CUTOVER_ENABLED: bool = True
    # Content Prep 题目级校验临时关闭（2026-08 录入提速需求）：
    # true 时共享草稿同步/批量上传/单题保存跳过题目校验阻断（仅记录 warning 日志，批次内重复 ID 仍拦截）。
    # 恢复校验：删掉环境变量并重启即可，无需改代码。
    CONTENT_PREP_VALIDATION_DISABLED: bool = False
    # Production authentication requires the browser to submit this release's
    # legal-consent version. Tests disable it only for pre-existing fixtures.
    LEGAL_CONSENT_REQUIRED: bool = True

    # 题目类接口限流；应急关停可设置 RATE_LIMIT_ENABLED=false 后重启。
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_QUESTIONS_PER_MINUTE: int = 60
    RATE_LIMIT_QUESTIONS_IP_PER_MINUTE: int = 120
    # Only these direct peers may supply X-Real-IP; never trust arbitrary XFF.
    TRUSTED_PROXY_CIDRS: list[str] = ["127.0.0.1/32", "::1/128"]

    # itsdangerous 签名密钥（生产必改）
    SECRET_KEY: str = "change-me-in-prod"

    # 会话 Cookie 配置（本地联机默认同站点同浏览器 7 天）
    SESSION_COOKIE_NAME: str = "kg_session"
    SESSION_MAX_AGE_SECONDS: int = 60 * 60 * 24 * 7
    SESSION_HOST_CANONICAL: str = "127.0.0.1"
    SESSION_CANONICALIZE_LOCALHOST: bool = False

    # PostgreSQL（async）。本机 Homebrew PG 用 /tmp socket，不监听 TCP。
    DATABASE_URL: str = "postgresql+asyncpg://menghao@/kg_graph_dev?host=/tmp"

    # CORS 允许来源（allow_credentials=True 时不能用 *）
    CORS_ORIGINS: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    # 微信网站应用凭证仅允许由后端运行环境提供，绝不下发到浏览器。
    WECHAT_APP_ID: str = ""
    WECHAT_APP_SECRET: str = ""
    WECHAT_REDIRECT_URI: str = "https://lszl.aihuanpu.com/api/v1/auth/wechat/callback"
    WECHAT_ENABLE_OFFICIAL: bool | None = None
    WECHAT_ENABLE_DEMO: bool | None = None

    # 微信小程序凭证与网站开放平台凭证相互独立，仅后端可读。
    WECHAT_MINI_APP_ID: str = ""
    WECHAT_MINI_APP_SECRET: str = ""
    WECHAT_MINI_ENABLE_DEMO: bool | None = None
    WECHAT_MINI_SESSION_MAX_AGE_SECONDS: int = 60 * 60 * 24 * 30
    WECHAT_MINI_BINDING_TICKET_MAX_AGE_SECONDS: int = 10 * 60

    # 微信 Native 支付凭证仅允许由部署环境和受限文件提供，禁止写入数据库。
    WECHAT_PAY_ENABLE_DEMO: bool | None = None
    WECHAT_PAY_MCH_ID: str = ""
    WECHAT_PAY_API_V3_KEY: str = ""
    WECHAT_PAY_MCH_SERIAL_NO: str = ""
    WECHAT_PAY_MCH_PRIVATE_KEY_FILE: str = ""
    WECHAT_PAY_WX_PUBLIC_KEY_FILE: str = ""
    WECHAT_PAY_WX_PUBLIC_KEY_ID: str = ""
    WECHAT_PAY_APP_ID: str = ""
    WECHAT_PAY_NOTIFY_URL: str = ""
    WECHAT_PAY_MONTHLY_AMOUNT_FEN: int = 2900

    TEACHER_ASSISTANT_STORAGE: str = str(PROJECT_ROOT / "var" / "teacher-assistant")
    # 公司财务发票附件存储（私有，仅经带权限校验的 API 访问）
    FINANCE_INVOICE_STORAGE: str = str(PROJECT_ROOT / "var" / "finance-invoices")
    TEACHER_ASSISTANT_CLAUDE: str = "claude"
    TEACHER_ASSISTANT_MODEL: str = "glm-5.3-flash[1m]"
    TEACHER_ASSISTANT_MODEL_TIMEOUT: int = 150
    TEACHER_ASSISTANT_ENABLED: bool = True

    NEW_LEGACY_RELEASE_ROOT: str = str(PROJECT_ROOT / "frontend" / "new-legacy-releases")
    NEW_LEGACY_FALLBACK_SITE: str = str(PROJECT_ROOT / "frontend" / "public" / "new-legacy")

    # 邮件发送（邮箱验证码：找回密码 / 绑定邮箱）。SMTP_ENABLED=false 时仅记日志不发信，
    # 用于灰度上线与本地开发。凭证由部署环境 .env 提供，绝不入库、绝不回传前端。
    SMTP_ENABLED: bool = False
    SMTP_HOST: str = ""
    SMTP_PORT: int = 465
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    SMTP_USE_SSL: bool = True

    # 邮箱验证码策略：10 分钟有效、错 5 次作废、同邮箱 60 秒重发间隔、
    # 同邮箱每日 10 次、同 IP 每日 20 次（防刷防爆破）。
    EMAIL_CODE_TTL_SECONDS: int = 600
    EMAIL_CODE_MAX_ATTEMPTS: int = 5
    EMAIL_CODE_RESEND_INTERVAL_SECONDS: int = 60
    EMAIL_CODE_DAILY_LIMIT_PER_EMAIL: int = 10
    EMAIL_CODE_DAILY_LIMIT_PER_IP: int = 20


settings = Settings()
