"""用户管理业务逻辑：CRUD、批量、状态、密码、复制、导入导出、日志。

含唯一有效管理员保护、暂停/归档登录拦截。所有写操作记录到 user_admin_logs。
"""

import re

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password, now_utc, uid, verify_password
from app.models.email_verify_code import PURPOSE_BIND
from app.models.user import ACTIVE, ADMIN, ARCHIVED, User, UserAdminLog
from app.schemas.auth import SelfProfileUpdate
from app.schemas.user import UserCreate, UserImport, UserUpdate
from app.services import email_code_service

VALID_ROLES = {"admin", "teacher", "student", "viewer"}
VALID_STATUSES = {"active", "paused", "archived"}


# ---------- 序列化 ----------
def wechat_summary(wechat: dict | None) -> dict | None:
    """返回前端需要的绑定状态，不泄露 openid 或 unionid。"""
    if not wechat or not (wechat.get("openid") or wechat.get("miniOpenid")):
        return None
    return {
        "bound": True,
        "nickname": str(wechat.get("nickname") or "微信用户"),
        "avatar": str(wechat.get("avatar") or ""),
        "boundAt": wechat.get("boundAt") or wechat.get("miniBoundAt"),
        "lastLoginAt": wechat.get("lastLoginAt") or wechat.get("miniLastLoginAt"),
    }


def to_dict(user: User) -> dict:
    return {
        "username": user.username,
        "role": user.role,
        "status": user.status,
        "display_name": user.display_name,
        "email": user.email,
        "phone": user.phone,
        "subject": user.subject,
        "tags": user.tags or [],
        "note": user.note,
        "source": user.source,
        "wechat": wechat_summary(user.wechat),
        "legalConsentVersion": user.legal_consent_version,
        "legalConsentAt": user.legal_consent_at.isoformat() if user.legal_consent_at else None,
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "updated_at": user.updated_at.isoformat() if user.updated_at else None,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
        "last_active_at": user.last_active_at.isoformat() if user.last_active_at else None,
        "archived_at": user.archived_at.isoformat() if user.archived_at else None,
        "has_password": bool(user.password_hash),
    }


def log_to_dict(log: UserAdminLog) -> dict:
    return {
        "id": log.id,
        "action": log.action,
        "target_username": log.target_username,
        "actor": log.actor,
        "detail": log.detail,
        "clientIp": log.client_ip,
        "userAgent": log.user_agent,
        "at": log.at.isoformat() if log.at else None,
    }


# ---------- 查询 ----------
async def get_by_username(db: AsyncSession, username: str) -> User | None:
    r = await db.execute(select(User).where(User.username == username))
    return r.scalar_one_or_none()


async def count_active_admins(db: AsyncSession, exclude: str | None = None) -> int:
    q = select(func.count()).select_from(User).where(User.role == ADMIN, User.status == ACTIVE)
    if exclude:
        q = q.where(User.username != exclude)
    r = await db.execute(q)
    return int(r.scalar() or 0)


async def list_users(
    db: AsyncSession,
    *,
    query: str | None = None,
    role: str | None = None,
    status: str | None = None,
    page: int = 1,
    page_size: int = 20,
):
    q = select(User)
    if query:
        like = f"%{query}%"
        q = q.where(
            or_(
                User.username.ilike(like),
                User.display_name.ilike(like),
                User.email.ilike(like),
                User.subject.ilike(like),
            )
        )
    if role and role != "ALL":
        q = q.where(User.role == role)
    if status and status != "ALL":
        q = q.where(User.status == status)

    total_q = select(func.count()).select_from(q.subquery())
    total = int((await db.execute(total_q)).scalar() or 0)

    q = q.order_by(User.created_at).offset((page - 1) * page_size).limit(page_size)
    users = (await db.execute(q)).scalars().all()
    return list(users), total


async def subscription_summaries(db: AsyncSession, usernames: list[str]) -> dict[str, dict]:
    """按用户名汇总订阅与付款信息，供用户管理列表展示。"""
    from app.core.permissions import DEFAULT_PLANS
    from app.models.subscription import Subscription, SubscriptionOrder

    names = [str(name).strip() for name in usernames if str(name or "").strip()]
    if not names:
        return {}
    plan_names = {p["planId"]: p["name"] for p in DEFAULT_PLANS}
    subs = (
        await db.execute(select(Subscription).where(Subscription.username.in_(names)))
    ).scalars().all()
    paid_rows = (
        await db.execute(
            select(SubscriptionOrder.username)
            .where(
                SubscriptionOrder.username.in_(names),
                SubscriptionOrder.pay_status == "paid",
            )
            .distinct()
        )
    ).scalars().all()
    paid_set = {str(name) for name in paid_rows}
    out: dict[str, dict] = {}
    for s in subs:
        out[s.username] = {
            "planId": s.plan_id,
            "planName": plan_names.get(s.plan_id, s.plan_id),
            "status": s.status,
            "startedAt": s.started_at.isoformat() if s.started_at else None,
            "expiresAt": s.expires_at.isoformat() if s.expires_at else None,
            "source": s.source or "default",
            "note": s.note or "",
            "updatedAt": s.updated_at.isoformat() if s.updated_at else None,
            # 真实付款：存在已支付订单，或订阅由微信支付开通。
            "paid": s.username in paid_set or s.source == "wechat_pay",
        }
    for name in names:
        if name not in out:
            out[name] = {
                "planId": "free",
                "planName": plan_names.get("free", "免费学员"),
                "status": "none",
                "startedAt": None,
                "expiresAt": None,
                "source": "default",
                "note": "",
                "updatedAt": None,
                "paid": name in paid_set,
            }
    return out


async def list_logs(db: AsyncSession, limit: int = 100) -> list[UserAdminLog]:
    r = await db.execute(select(UserAdminLog).order_by(UserAdminLog.at.desc()).limit(limit))
    return list(r.scalars().all())


# ---------- 写操作 ----------
async def _guard_email_available(db: AsyncSession, email: str | None, exclude: str | None = None) -> str | None:
    """一邮箱绑一账号：返回规范化后可用邮箱；被占用抛 ValueError。"""
    normalized = email_code_service.normalize_email(email)
    if not normalized:
        return None
    if not email_code_service.is_valid_email(normalized):
        raise ValueError("邮箱格式不正确")
    query = select(User).where(User.email == normalized)
    if exclude:
        query = query.where(User.username != exclude)
    if (await db.execute(query.limit(1))).scalar_one_or_none():
        raise ValueError("该邮箱已被其他账号使用")
    return normalized


async def create_user(db: AsyncSession, data: UserCreate, actor: str = "system", *, commit: bool = True) -> User:
    if await get_by_username(db, data.username):
        raise ValueError("用户名已存在")
    if data.role not in VALID_ROLES:
        raise ValueError("角色非法")
    if data.status and data.status not in VALID_STATUSES:
        raise ValueError("状态非法")
    normalized_email = await _guard_email_available(db, data.email)
    user = User(
        username=data.username,
        password_hash=hash_password(data.password),
        role=data.role,
        status=data.status or ACTIVE,
        display_name=data.display_name,
        email=normalized_email,
        phone=data.phone,
        subject=data.subject or "PMP",
        tags=data.tags or [],
        note=data.note,
        source=data.source or "user-management",
    )
    db.add(user)
    await log_action(db, "create_user", data.username, actor, f"新建用户，角色 {data.role}")
    if commit:
        await db.commit()
        await db.refresh(user)
    else:
        await db.flush()
    return user


async def update_user(db: AsyncSession, username: str, data: UserUpdate, actor: str) -> User:
    user = await _require(db, username)
    if data.role is not None and data.role != user.role:
        await _guard_last_admin(db, username)
        user.role = data.role
    if data.status is not None and data.status != user.status:
        if data.status not in VALID_STATUSES:
            raise ValueError("状态非法")
        await _guard_last_admin(db, username, allow_only_when_staying_active=data.status)
        user.status = data.status
        user.archived_at = now_utc() if data.status == ARCHIVED else None
    if data.email is not None:
        user.email = await _guard_email_available(db, data.email, exclude=username)
    for f in ("display_name", "phone", "subject", "note"):
        v = getattr(data, f)
        if v is not None:
            setattr(user, f, v)
    if data.tags is not None:
        user.tags = data.tags
    await log_action(db, "update_user", username, actor, "更新用户资料")
    await db.commit()
    await db.refresh(user)
    return user


async def update_self_profile(
    db: AsyncSession,
    user: User,
    data: SelfProfileUpdate,
    *,
    recent_wechat_auth: bool = False,
) -> User:
    new_email = email_code_service.normalize_email(data.email)
    if new_email and not email_code_service.is_valid_email(new_email):
        raise ValueError("邮箱格式不正确")
    if new_email and new_email != email_code_service.normalize_email(user.email):
        # 一邮箱绑一账号：变更目标邮箱必须先验证码确认（真实性 + 控制权）。
        other = (
            await db.execute(
                select(User).where(User.email == new_email, User.username != user.username).limit(1)
            )
        ).scalar_one_or_none()
        if other:
            raise ValueError("该邮箱已被其他账号使用")
        if not data.email_code:
            raise ValueError("修改邮箱需先获取邮箱验证码")
        bound_username = await email_code_service.verify_and_consume(
            db, new_email, PURPOSE_BIND, data.email_code
        )
        if bound_username != user.username:
            raise ValueError("验证码与当前账号不匹配")
    if data.new_password:
        # Serialize first setup: a second request must see the password just set.
        user = (await db.execute(select(User).where(User.username == user.username)
                .with_for_update().execution_options(populate_existing=True))).scalar_one()
        if user.password_hash:
            if not data.current_password or not verify_password(data.current_password, user.password_hash):
                raise ValueError("当前密码不正确")
        elif not recent_wechat_auth or not wechat_summary(user.wechat):
            raise ValueError("首次设置密码需要近期微信认证，请重新微信登录后在 10 分钟内设置。")
        user.password_hash = hash_password(data.new_password)
    user.email = new_email if data.email is not None else user.email
    for field in ("display_name", "phone", "subject", "note"):
        value = getattr(data, field)
        if value is not None:
            setattr(user, field, value.strip())
    if data.tags is not None:
        user.tags = list(dict.fromkeys(tag.strip() for tag in data.tags if tag.strip()))[:40]
    await log_action(db, "update_self_profile", user.username, user.username, "用户自助更新资料")
    await db.commit()
    await db.refresh(user)
    return user


async def set_status(db: AsyncSession, username: str, status: str, actor: str) -> User:
    user = await _require(db, username)
    if status not in VALID_STATUSES:
        raise ValueError("状态非法")
    if user.role == ADMIN and user.status == ACTIVE and status != ACTIVE:
        if await count_active_admins(db, exclude=username) == 0:
            raise ValueError("至少保留一个有效管理员")
    user.status = status
    user.archived_at = now_utc() if status == ARCHIVED else None
    await log_action(db, "set_status", username, actor, f"状态改为 {status}")
    await db.commit()
    await db.refresh(user)
    return user


async def reset_password(db: AsyncSession, username: str, new_password: str, actor: str) -> None:
    user = await _require(db, username)
    user.password_hash = hash_password(new_password)
    await log_action(db, "reset_password", username, actor, "重置密码")
    await db.commit()


async def reset_password_by_email(
    db: AsyncSession, username: str, new_password: str,
    client_ip: str | None = None, user_agent: str | None = None,
) -> None:
    """邮箱验证码验证通过后的密码落库（审计 actor 即本人）。"""
    user = await get_by_username(db, username)
    if not user:
        raise ValueError("用户不存在")
    user.password_hash = hash_password(new_password)
    await log_action(db, "password_reset_by_email", username, username, "通过邮箱验证码重置密码", client_ip, user_agent)
    await db.commit()
    await db.refresh(user)


async def duplicate_user(
    db: AsyncSession, src_username: str, new_username: str, new_password: str, actor: str
) -> User:
    if await get_by_username(db, new_username):
        raise ValueError("用户名已存在")
    src = await _require(db, src_username)
    copied_display_name = f"{src.display_name or src.username} 副本"[:120]
    new = User(
        username=new_username,
        password_hash=hash_password(new_password),
        role=src.role,
        status=ACTIVE,
        display_name=copied_display_name,
        # 一邮箱绑一账号：副本不继承邮箱，避免唯一索引冲突。
        email=None,
        phone=src.phone,
        subject=src.subject,
        tags=list(src.tags or []),
        note=src.note,
        source="duplicated",
    )
    db.add(new)
    await log_action(db, "duplicate_user", new_username, actor, f"复制自 {src_username}")
    await db.commit()
    await db.refresh(new)
    return new


def batch_log_fields(usernames: list[str], summary: str) -> tuple[str | None, str]:
    """Keep batch audit targets within the single-username database column."""
    if len(usernames) == 1:
        return usernames[0], summary
    preview = ", ".join(usernames[:20])
    suffix = f" 等 {len(usernames)} 个账号" if len(usernames) > 20 else ""
    return None, f"{summary}；目标：{preview}{suffix}"


async def delete_users(db: AsyncSession, usernames: list[str], actor: str) -> int:
    if not usernames:
        return 0
    admins_to_delete = []
    for un in usernames:
        u = await get_by_username(db, un)
        if u and u.role == ADMIN and u.status == ACTIVE:
            admins_to_delete.append(un)
    if (await count_active_admins(db)) - len(admins_to_delete) < 1:
        raise ValueError("至少保留一个有效管理员")
    users = (await db.execute(select(User).where(User.username.in_(usernames)))).scalars().all()
    for u in users:
        await db.delete(u)
    target, detail = batch_log_fields(usernames, f"删除 {len(users)} 个用户")
    await log_action(db, "delete_users", target, actor, detail)
    await db.commit()
    return len(users)


async def batch_update(db: AsyncSession, data, actor: str) -> int:
    if not data.usernames:
        return 0
    users = (await db.execute(select(User).where(User.username.in_(data.usernames)))).scalars().all()
    n = 0
    for u in users:
        if data.role and data.role != "KEEP":
            u.role = data.role
        if data.status and data.status != "KEEP":
            u.status = data.status
            u.archived_at = now_utc() if data.status == ARCHIVED else None
        if data.subject and data.subject != "KEEP":
            u.subject = data.subject
        n += 1
    target, detail = batch_log_fields(data.usernames, f"批量更新 {n} 个用户")
    await log_action(db, "batch_update", target, actor, detail)
    await db.commit()
    return n


async def clear_logs(db: AsyncSession, actor: str) -> None:
    logs = (await db.execute(select(UserAdminLog))).scalars().all()
    for log in logs:
        await db.delete(log)
    await log_action(db, "clear_logs", None, actor, "清空操作日志")
    await db.commit()


# ---------- 认证 ----------
async def authenticate(db: AsyncSession, username: str, password: str) -> User | None:
    user = await get_by_username(db, username)
    if not user or not verify_password(password, user.password_hash):
        return None
    if user.status != ACTIVE:
        raise PermissionError("账号已停用或归档，无法登录")
    user.last_login_at = now_utc()
    user.last_active_at = now_utc()
    await db.commit()
    await db.refresh(user)
    return user


def record_legal_consent(user: User, accepted_terms_version: str | None) -> None:
    """Record the policy version only when a browser explicitly supplied one."""
    version = str(accepted_terms_version or "").strip()
    if not version:
        return
    user.legal_consent_version = version
    user.legal_consent_at = now_utc()


# ---------- 导入导出 ----------
async def build_export(db: AsyncSession, usernames: list[str] | None = None) -> dict:
    if usernames:
        users = (await db.execute(select(User).where(User.username.in_(usernames)))).scalars().all()
    else:
        users = (await db.execute(select(User))).scalars().all()
    return {
        "format": "kg-users-export",
        "version": 1,
        "users": [
            {
                "username": u.username,
                "role": u.role,
                "status": u.status,
                "display_name": u.display_name,
                "email": u.email,
                "phone": u.phone,
                "subject": u.subject,
                "tags": u.tags or [],
                "note": u.note,
                "source": u.source,
                "wechat": u.wechat,
            }
            for u in users
        ],
    }


async def import_users(db: AsyncSession, payload: UserImport, actor: str) -> tuple[int, int]:
    added = 0
    skipped = 0
    seen_emails: set[str] = set()
    for rec in payload.users:
        un = rec.username
        if not un or await get_by_username(db, un):
            skipped += 1
            continue
        normalized_email = email_code_service.normalize_email(rec.email)
        if normalized_email is not None:
            if (
                not email_code_service.is_valid_email(normalized_email)
                or normalized_email in seen_emails
                or (await db.execute(select(User).where(User.email == normalized_email).limit(1))).scalar_one_or_none()
            ):
                skipped += 1
                continue
            seen_emails.add(normalized_email)
        role = rec.role if rec.role in VALID_ROLES else "student"
        status = rec.status if rec.status in VALID_STATUSES else ACTIVE
        db.add(
            User(
                username=un,
                password_hash=hash_password(payload.initial_password),
                role=role,
                status=status,
                display_name=rec.display_name,
                email=normalized_email,
                phone=rec.phone,
                subject=rec.subject or "PMP",
                tags=rec.tags or [],
                note=rec.note,
                source="import",
            )
        )
        added += 1
    await log_action(db, "import_users", None, actor, f"导入 {added} 个用户，跳过 {skipped} 个")
    await db.commit()
    return added, skipped


# ---------- 辅助 ----------
async def _require(db: AsyncSession, username: str) -> User:
    user = await get_by_username(db, username)
    if not user:
        raise ValueError("用户不存在")
    return user


async def _guard_last_admin(db: AsyncSession, username: str, allow_only_when_staying_active: str | None = None) -> None:
    """防止把唯一有效管理员降级或停用。"""
    user = await get_by_username(db, username)
    if not user or user.role != ADMIN or user.status != ACTIVE:
        return
    if await count_active_admins(db, exclude=username) == 0:
        raise ValueError("至少保留一个有效管理员")


async def log_action(
    db: AsyncSession,
    action: str,
    target_username: str | None,
    actor: str,
    detail: str | None = None,
    client_ip: str | None = None,
    user_agent: str | None = None,
) -> None:
    db.add(
        UserAdminLog(
            id=uid("log_"),
            action=action,
            target_username=target_username,
            actor=actor,
            detail=detail,
            client_ip=client_ip,
            user_agent=user_agent,
        )
    )
