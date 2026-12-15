"""邮件发送：SMTP（个人邮箱授权码起步）。

SMTP_ENABLED=false 时仅记日志不发信，用于本地开发与灰度上线。
凭证由部署环境 .env 提供，绝不入库、绝不写日志。
"""

import logging
import ssl

import aiosmtplib
import certifi
from email.message import EmailMessage

from app.core.config import settings

logger = logging.getLogger(__name__)

SYSTEM_NAME = "知识图谱与主动回忆"
SYSTEM_SITE = "https://lszl.aihuanpu.com"


def _tls_context() -> ssl.SSLContext:
    # macOS venv 的 Python 常缺系统 CA；certifi（httpx 已带）统一提供根证书。
    return ssl.create_default_context(cafile=certifi.where())


async def send_email(to: str, subject: str, html: str) -> None:
    if not settings.SMTP_ENABLED:
        logger.info("邮件发送已禁用（SMTP_ENABLED=false），跳过：%s %s", to, subject)
        return
    message = EmailMessage()
    message["From"] = f"{SYSTEM_NAME} <{settings.SMTP_FROM or settings.SMTP_USER}>"
    message["To"] = to
    message["Subject"] = f"【{SYSTEM_NAME}】{subject}"
    message.set_content(html, subtype="html")
    try:
        await aiosmtplib.send(
            message,
            hostname=settings.SMTP_HOST,
            port=settings.SMTP_PORT,
            use_tls=settings.SMTP_USE_SSL,
            username=settings.SMTP_USER,
            password=settings.SMTP_PASSWORD,
            tls_context=_tls_context(),
        )
    except Exception:
        logger.warning("邮件发送失败：%s %s", to, subject, exc_info=True)
        raise
    logger.info("邮件已发送：%s %s", to, subject)


def _page(title: str, body_lines: list[str]) -> str:
    rows = "".join(f"<p style='margin:8px 0;font-size:15px;line-height:1.7'>{line}</p>" for line in body_lines)
    return (
        "<div style='max-width:520px;margin:0 auto;padding:24px;"
        "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#333'>"
        f"<p style='margin:0;font-size:17px;color:#2563eb;font-weight:800;letter-spacing:1px'>{SYSTEM_NAME}</p>"
        "<div style='height:2px;background:linear-gradient(90deg,#2563eb,#bfdbfe);margin:10px 0 18px;border-radius:2px'></div>"
        f"<h2 style='font-size:20px;margin:0 0 16px'>{title}</h2>{rows}"
        "<p style='margin-top:24px;font-size:13px;color:#999'>"
        "若非本人操作，请忽略本邮件，密码不会发生变化。</p>"
        f"<p style='margin-top:6px;font-size:13px;color:#999'>本邮件由 {SYSTEM_NAME} 系统发送"
        f"（<a href='{SYSTEM_SITE}' style='color:#2563eb'>{SYSTEM_SITE}</a>）。</p></div>"
    )


def render_reset_email(code: str, usernames: list[str]) -> str:
    names = "、".join(usernames)
    return _page("重置密码验证码", [
        f"您的账号：<b>{names}</b>",
        f"重置密码验证码：<b style='font-size:22px;letter-spacing:4px'>{code}</b>",
        "验证码 10 分钟内有效，请勿泄露给他人。",
    ])


def render_bind_email(code: str) -> str:
    return _page("绑定邮箱验证码", [
        f"绑定邮箱验证码：<b style='font-size:22px;letter-spacing:4px'>{code}</b>",
        "验证码 10 分钟内有效，请勿泄露给他人。",
    ])
