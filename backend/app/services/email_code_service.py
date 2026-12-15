"""邮箱验证码业务：发码、校验、限流。

单码制语义通过「只认最新一行」实现：物理保留历史行用于限流计数，
发码时惰性清理过期超 24h 的行。码只存 hmac-sha256 哈希。

防枚举约定：reset-request 对未绑定邮箱不发码但返回与命中相同的文案，
限流超限时同样静默返回（不区分邮箱是否存在），仅日志区分。
"""

import hashlib
import hmac
import re
import secrets
from collections.abc import Callable
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import now_utc, uid
from app.models.email_verify_code import EmailVerifyCode, PURPOSE_BIND, PURPOSE_RESET
from app.models.user import User
from app.services import mailer

EMAIL_RE = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
CODE_ERROR_TEXT = "验证码错误或已过期"


def normalize_email(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lower()
    return cleaned or None


def is_valid_email(value: str | None) -> bool:
    return bool(value) and bool(EMAIL_RE.fullmatch(str(value)))


def _hash_code(code: str) -> str:
    key = settings.SECRET_KEY.encode("utf-8")
    return hmac.new(key, code.encode("utf-8"), hashlib.sha256).hexdigest()


def _generate_code() -> str:
    return str(secrets.randbelow(10**6)).zfill(6)


async def _rate_limit_exceeded(db: AsyncSession, email: str, ip: str | None) -> str | None:
    """返回超限原因文案；未超限返回 None。滑动 24h 窗口 + 同邮箱 60s 间隔。"""
    now = now_utc()
    recent = (
        await db.execute(
            select(EmailVerifyCode.id)
            .where(
                EmailVerifyCode.email == email,
                EmailVerifyCode.created_at > now - timedelta(seconds=settings.EMAIL_CODE_RESEND_INTERVAL_SECONDS),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if recent:
        return "发送过于频繁，请稍后再试"
    per_email = (
        await db.execute(
            select(EmailVerifyCode.id)
            .where(EmailVerifyCode.email == email, EmailVerifyCode.created_at > now - timedelta(hours=24))
            .limit(settings.EMAIL_CODE_DAILY_LIMIT_PER_EMAIL + 1)
        )
    ).scalars().all()
    if len(per_email) >= settings.EMAIL_CODE_DAILY_LIMIT_PER_EMAIL:
        return "该邮箱今日发送次数已达上限，请明天再试"
    if ip:
        per_ip = (
            await db.execute(
                select(EmailVerifyCode.id)
                .where(EmailVerifyCode.sent_ip == ip, EmailVerifyCode.created_at > now - timedelta(hours=24))
                .limit(settings.EMAIL_CODE_DAILY_LIMIT_PER_IP + 1)
            )
        ).scalars().all()
        if len(per_ip) >= settings.EMAIL_CODE_DAILY_LIMIT_PER_IP:
            return "发送次数已达上限，请明天再试"
    return None


async def _send_and_record(
    db: AsyncSession,
    *,
    email: str,
    username: str,
    purpose: str,
    subject: str,
    render_fn: Callable[[str], str],
    ip: str | None,
) -> None:
    """先生成码并发邮件（失败则不落任何记录），成功后写发码记录并提交。"""
    code = _generate_code()
    await mailer.send_email(email, subject, render_fn(code))
    db.add(
        EmailVerifyCode(
            id=uid("evc_"),
            email=email,
            username=username,
            purpose=purpose,
            code_hash=_hash_code(code),
            expires_at=now_utc() + timedelta(seconds=settings.EMAIL_CODE_TTL_SECONDS),
            sent_ip=ip,
        )
    )
    await db.commit()


async def issue_reset_code(db: AsyncSession, email: str, ip: str | None) -> bool:
    """重置密码发码。未绑定邮箱或限流超限时静默返回 False（防枚举）。"""
    email = normalize_email(email) or ""
    users = (
        await db.execute(select(User).where(User.email == email).order_by(User.created_at))
    ).scalars().all()
    if not users:
        return False
    if await _rate_limit_exceeded(db, email, ip):
        return False
    # 惰性清理：过期超 24h 的行不再参与计数，直接删。
    await db.execute(
        delete(EmailVerifyCode).where(
            EmailVerifyCode.expires_at < now_utc() - timedelta(hours=24),
        )
    )
    usernames = [u.username for u in users]
    await _send_and_record(
        db,
        email=email,
        username=usernames[0],
        purpose=PURPOSE_RESET,
        subject="重置密码验证码",
        render_fn=lambda code: mailer.render_reset_email(code, usernames),
        ip=ip,
    )
    from app.services import user_service

    await user_service.log_action(
        db, "email_code_sent", usernames[0], "system", f"重置密码验证码已发送 {email}", ip
    )
    await db.commit()
    return True


async def issue_bind_code(db: AsyncSession, user: User, email: str, ip: str | None) -> None:
    """绑定/换绑邮箱发码（登录态）。冲突与限流明确报错。"""
    email = normalize_email(email) or ""
    if not is_valid_email(email):
        raise ValueError("邮箱格式不正确")
    other = (
        await db.execute(
            select(User).where(User.email == email, User.username != user.username).limit(1)
        )
    ).scalar_one_or_none()
    if other:
        raise ValueError("该邮箱已被其他账号使用")
    reason = await _rate_limit_exceeded(db, email, ip)
    if reason:
        raise ValueError(reason)
    await db.execute(
        delete(EmailVerifyCode).where(
            EmailVerifyCode.expires_at < now_utc() - timedelta(hours=24),
        )
    )
    await _send_and_record(
        db,
        email=email,
        username=user.username,
        purpose=PURPOSE_BIND,
        subject="绑定邮箱验证码",
        render_fn=mailer.render_bind_email,
        ip=ip,
    )
    from app.services import user_service

    await user_service.log_action(
        db, "email_code_sent", user.username, user.username, f"绑定邮箱验证码已发送 {email}", ip
    )
    await db.commit()


async def verify_and_consume(db: AsyncSession, email: str, purpose: str, code: str) -> str:
    """校验最新验证码，成功删除该行并返回绑定账号名；失败统一文案。

    失败路径立即 commit（attempts 累计跨请求生效）；成功路径仅 flush，
    由调用方与后续写操作同事务提交。
    """
    email = normalize_email(email) or ""
    code = (code or "").strip()
    row = (
        await db.execute(
            select(EmailVerifyCode)
            .where(EmailVerifyCode.email == email, EmailVerifyCode.purpose == purpose)
            .order_by(EmailVerifyCode.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if row is None:
        raise ValueError(CODE_ERROR_TEXT)
    if row.expires_at < now_utc() or row.attempts >= settings.EMAIL_CODE_MAX_ATTEMPTS:
        await db.delete(row)
        await db.commit()
        raise ValueError(CODE_ERROR_TEXT)
    if not hmac.compare_digest(row.code_hash, _hash_code(code)):
        row.attempts += 1
        if row.attempts >= settings.EMAIL_CODE_MAX_ATTEMPTS:
            await db.execute(
                delete(EmailVerifyCode).where(
                    EmailVerifyCode.email == email, EmailVerifyCode.purpose == purpose
                )
            )
            from app.services import user_service

            await user_service.log_action(
                db, "email_code_exhausted", row.username, "system", f"验证码错误次数用尽 {email}"
            )
        await db.commit()
        raise ValueError(CODE_ERROR_TEXT)
    username = row.username
    await db.delete(row)
    await db.flush()
    return username


async def purge_codes(db: AsyncSession, email: str) -> None:
    await db.execute(
        delete(EmailVerifyCode).where(EmailVerifyCode.email == (normalize_email(email) or ""))
    )
