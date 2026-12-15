"""认证路由：注册 / 登录 / 退出 / 当前用户 / 微信扫码登录。

登录成功/失败/登出/微信登录均写审计日志。
"""

import json
import re
from typing import Annotated, Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi import status
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.core.auth import CurrentUser, optional_cookie_user, establish_authenticated_session, get_login_session_id, has_recent_wechat_password_proof, record_wechat_password_proof
from app.core.config import settings
from app.core.security import now_utc
from app.core.legal import LEGAL_CONSENT_VERSION, accepted_legal_consent
from app.db.session import get_db
from app.schemas.auth import (
    AuthenticatedResponse,
    EmailBindCodeRequest,
    LoginRequest,
    PasswordResetConfirm,
    PasswordResetRequest,
    RegisterRequest,
    SelfProfileUpdate,
    WechatAccountChoice,
)
from app.schemas.user import UserCreate
from app.models.email_verify_code import PURPOSE_RESET
from app.services import (
    browser_session_service,
    email_code_service,
    system_service,
    user_service,
    wechat_service,
    wechat_account_service,
    referral_service,
)
from app.api.v1 import referrals

router = APIRouter(prefix="/auth", tags=["auth"])
DB = Annotated[AsyncSession, Depends(get_db)]
router.include_router(referrals.router)

SAFE_WECHAT_RETURN_PATHS = {
    "/practice-mode.html",
    "/",
    "/graph",
    "/training",
    "/workspace",
    "/learning/node",
    "/learning/placement-test",
    "/files",
    "/question-bank",
    "/recall",
    "/users",
    "/settings",
    "/login",
    "/member",
    "/index.html",
    "/workbench.html",
    "/learning-path.html",
    "/file-manager.html",
    "/question-bank.html",
    "/question-training.html",
    "/question-workspace.html",
    "/knowledge-recall.html",
    "/user-management.html",
    "/system-settings.html",
    "/guided-learning-node.html",
    "/guided-learning-placement-test.html",
}
def _client_info(request: Request) -> tuple[str | None, str | None]:
    ip = request.client.host if request.client else None
    ua = request.headers.get("user-agent")
    return ip, ua


def _safe_return_path(value: str | None) -> str:
    parsed = urlsplit(str(value or "/"))
    if (
        not str(value or "/").startswith("/")
        or str(value or "/").startswith("//")
        or parsed.scheme
        or parsed.netloc
        or parsed.path not in SAFE_WECHAT_RETURN_PATHS
    ):
        return "/"
    return urlunsplit(("", "", parsed.path, parsed.query, parsed.fragment))


def _wechat_redirect(return_path: str, result: str) -> RedirectResponse:
    parsed = urlsplit(_safe_return_path(return_path))
    query = [(key, value) for key, value in parse_qsl(parsed.query, keep_blank_values=True) if key != "wechat"]
    query.append(("wechat", result))
    location = urlunsplit(("", "", parsed.path, urlencode(query), parsed.fragment))
    return RedirectResponse(url=location, status_code=303)


def _accepted_legal_consent(version: str | None) -> str | None:
    """Enforce the current legal documents at the server boundary."""
    try:
        return accepted_legal_consent(version)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/register", response_model=AuthenticatedResponse)
async def register(req: RegisterRequest, request: Request, db: DB):
    accepted_terms_version = _accepted_legal_consent(req.accepted_terms_version)
    ip, ua = _client_info(request)
    normalized_email = email_code_service.normalize_email(req.email)
    if normalized_email and not email_code_service.is_valid_email(normalized_email):
        raise HTTPException(status_code=400, detail="邮箱格式不正确")
    data = UserCreate(
        username=req.username,
        password=req.password,
        display_name=req.display_name,
        email=normalized_email,
        subject=req.subject,
        role="student",
        source="self-register",
    )
    try:
        user = await user_service.create_user(db, data, actor=req.username, commit=False)
        await referral_service.bind_registration(db, user, req.referral_code or '')
        user_service.record_legal_consent(user, accepted_terms_version)
        await user_service.log_action(db, "login_success", user.username, user.username, "注册并登录", ip, ua)
        await db.commit()
        await db.refresh(user)
    except ValueError as exc:
        await db.rollback()
        await user_service.log_action(db, "register_failed", req.username, req.username, str(exc), ip, ua)
        await db.commit()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(status_code=409, detail="注册信息已变化，请检查用户名后重试") from exc
    login_session_id = await establish_authenticated_session(request, user.username, db)
    await db.refresh(user)
    return {"user": user_service.to_dict(user), "loginSessionId": login_session_id}


@router.post("/login", response_model=AuthenticatedResponse)
async def login(req: LoginRequest, request: Request, db: DB):
    accepted_terms_version = _accepted_legal_consent(req.accepted_terms_version)
    ip, ua = _client_info(request)
    try:
        user = await user_service.authenticate(db, req.username, req.password)
    except PermissionError as e:
        await user_service.log_action(
            db, "login_failed", req.username, req.username, f"账号不可用：{e}", ip, ua
        )
        await db.commit()
        raise HTTPException(status_code=403, detail=str(e))
    if not user:
        await user_service.log_action(
            db, "login_failed", req.username, req.username, "用户名或密码错误", ip, ua
        )
        await db.commit()
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    user_service.record_legal_consent(user, accepted_terms_version)
    await user_service.log_action(db, "login_success", user.username, user.username, "登录成功", ip, ua)
    await db.commit()
    await db.refresh(user)
    login_session_id = await establish_authenticated_session(request, user.username, db)
    await db.refresh(user)
    return {"user": user_service.to_dict(user), "loginSessionId": login_session_id}


def _logout_detail(request: Request) -> str:
    """Only keep documented context; ignore URL queries and arbitrary values."""
    page = request.headers.get("x-kg-page", "").split("?", 1)[0].split("#", 1)[0]
    if page not in SAFE_WECHAT_RETURN_PATHS:
        page = "unknown"
    entry = request.headers.get("x-kg-entry", "")
    if entry not in {"account-menu", "logout-button", "user-action", "cross-tab", "system-settings"}:
        entry = "unknown"
    request_id = request.headers.get("x-request-id", "")
    if not re.fullmatch(r"[0-9a-fA-F-]{32,36}", request_id):
        request_id = "unknown"
    return "退出登录 " + json.dumps({"page": page, "entry": entry, "requestId": request_id}, ensure_ascii=False)


@router.post("/refresh")
async def refresh_session(request: Request, user: CurrentUser):
    if request.state.auth_transport != "cookie":
        raise HTTPException(status_code=400, detail="仅浏览器会话可续期")
    login_session_id = get_login_session_id(request)
    request.scope["_kg_refresh_session"] = True
    return JSONResponse({"ok": True, "loginSessionId": login_session_id,
                         "expiresIn": settings.SESSION_MAX_AGE_SECONDS},
                        headers={"Cache-Control": "no-store"})


@router.post("/logout")
async def logout(request: Request, db: DB):
    un = request.session.get("username")
    await browser_session_service.revoke(db, request)
    pending = request.session.get("wechat_account") or {}
    if pending.get("ticket"):
        await wechat_account_service.cancel(db, str(pending["ticket"]))
    if un:
        ip, ua = _client_info(request)
        await user_service.log_action(db, "logout", un, un, _logout_detail(request), ip, ua)
    await db.commit()
    request.session.clear()
    response = JSONResponse(
        status_code=status.HTTP_200_OK,
        content={"ok": True, "username": un},
    )
    response.delete_cookie(key=settings.SESSION_COOKIE_NAME)
    return response


@router.get("/me", response_model=AuthenticatedResponse)
async def me(request: Request, user: CurrentUser):
    return {
        "user": user_service.to_dict(user),
        "loginSessionId": get_login_session_id(request),
    }


@router.put("/me")
async def update_me(req: SelfProfileUpdate, request: Request, user: CurrentUser, db: DB):
    try:
        updated = await user_service.update_self_profile(
            db, user, req, recent_wechat_auth=has_recent_wechat_password_proof(request, user.username)
        )
    except ValueError as exc:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if req.new_password:
        request.session.pop("wechat_password_proof", None)
    return {"user": user_service.to_dict(updated)}


# ---------- 邮箱验证码：忘记密码 / 绑定邮箱 ----------

RESET_REQUEST_MESSAGE = "若该邮箱已绑定账号，验证码已发送"


@router.post("/password/reset-request")
async def password_reset_request(req: PasswordResetRequest, request: Request, db: DB):
    """忘记密码第一步。恒定响应防枚举：未绑定/限流/SMTP 禁用均返回同文案。"""
    ip, ua = _client_info(request)
    email = email_code_service.normalize_email(req.email)
    if not email_code_service.is_valid_email(email):
        return {"message": RESET_REQUEST_MESSAGE, "expiresIn": settings.EMAIL_CODE_TTL_SECONDS}
    try:
        sent = await email_code_service.issue_reset_code(db, email, ip)
    except Exception as exc:  # noqa: BLE001  SMTP 故障对客户端统一呈现
        await db.rollback()
        raise HTTPException(status_code=502, detail="邮件发送失败，请稍后重试") from exc
    if sent:
        await user_service.log_action(db, "password_reset_requested", email, "system", f"重置请求命中 {email}", ip, ua)
        await db.commit()
    return {"message": RESET_REQUEST_MESSAGE, "expiresIn": settings.EMAIL_CODE_TTL_SECONDS}


@router.post("/password/reset-confirm")
async def password_reset_confirm(req: PasswordResetConfirm, request: Request, db: DB):
    """忘记密码第二步：验证码 + 新密码。验证通过即证明邮箱控制权，可返回账号名。"""
    ip, ua = _client_info(request)
    email = email_code_service.normalize_email(req.email) or ""
    try:
        username = await email_code_service.verify_and_consume(
            db, email, PURPOSE_RESET, req.code
        )
        await user_service.reset_password_by_email(db, username, req.new_password, ip, ua)
        await email_code_service.purge_codes(db, email)
        await db.commit()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "username": username, "message": "密码已重置，请使用新密码登录"}


@router.post("/email/bind-code")
async def email_bind_code(req: EmailBindCodeRequest, request: Request, user: CurrentUser, db: DB):
    """登录态请求绑定/换绑邮箱验证码。冲突与限流明确报错。"""
    ip, ua = _client_info(request)
    try:
        await email_code_service.issue_bind_code(db, user, req.email, ip)
    except ValueError as exc:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001  SMTP 故障对客户端统一呈现
        await db.rollback()
        raise HTTPException(status_code=502, detail="邮件发送失败，请稍后重试") from exc
    return {"ok": True, "message": "验证码已发送，请查收邮件", "expiresIn": settings.EMAIL_CODE_TTL_SECONDS}


# ---------- 微信扫码登录 ----------
@router.get("/wechat/config")
async def wechat_config(db: DB):
    """登录页据此决定显示哪个按钮。绝不返回 appSecret。"""
    cfg = await system_service.get_wechat_config(db)
    return {
        "mode": wechat_service.compute_mode(cfg),
        "hasAppId": bool(cfg.get("appId")),
        "hasSecret": bool(cfg.get("appSecret")),
        "scope": cfg.get("scope", "snsapi_login"),
        "enableDemo": bool(cfg.get("enableDemo")),
    }


@router.get("/wechat/auth-url")
async def wechat_auth_url(
    request: Request,
    db: DB,
    intent: Literal["login", "bind", "recover"] = "login",
    return_path: str = "/",
    accepted_terms_version: str | None = None,
):
    requested_terms_version = accepted_terms_version
    if intent == "login":
        accepted_terms_version = _accepted_legal_consent(requested_terms_version)
    else:
        accepted_terms_version = None
    cfg = await system_service.get_wechat_config(db)
    if wechat_service.compute_mode(cfg) != "official":
        raise HTTPException(status_code=400, detail="未配置正式微信登录（缺 AppID/AppSecret 或未启用）")
    current = await optional_cookie_user(request, db)
    username = current.username if current else ""
    if intent in {"bind", "recover"} and not username:
        raise HTTPException(status_code=401, detail="请先登录后再绑定微信")
    url, state = wechat_service.build_auth_url(cfg)
    request.session["wechat_oauth"] = {
        "state": state,
        "intent": intent,
        "returnPath": _safe_return_path(return_path),
        "username": username,
        "acceptedTermsVersion": accepted_terms_version,
    }
    return {"authUrl": url, "state": state}


@router.get("/wechat/callback")
async def wechat_callback(code: str, state: str, request: Request, db: DB):
    pending = request.session.pop("wechat_oauth", None)
    if not pending or pending.get("state") != state:
        return _wechat_redirect("/", "state-invalid")

    return_path = _safe_return_path(pending.get("returnPath"))
    cfg = await system_service.get_wechat_config(db)
    try:
        token = await wechat_service.exchange_code(cfg, code)
        info = await wechat_service.fetch_userinfo(
            cfg, token.get("access_token", ""), token.get("openid", "")
        )
        profile = {
            "openid": token.get("openid", ""),
            "unionid": token.get("unionid") or info.get("unionid", ""),
            "nickname": info.get("nickname", ""),
            "avatar": info.get("avatar", ""),
        }
        if pending.get("intent") in {"bind", "recover"}:
            username = str(pending.get("username") or "")
            if not username or request.session.get("username") != username:
                return _wechat_redirect(return_path, "bind-failed")
            user = await optional_cookie_user(request, db)
            if not user or user.username != username:
                return _wechat_redirect(return_path, "bind-failed")
            if pending.get("intent") == "recover":
                owner = await wechat_service.find_by_wechat_identity(db, profile["openid"], profile["unionid"])
                if not owner or owner.username != username:
                    return _wechat_redirect(return_path, "bind-failed")
                raw = await wechat_account_service.issue(db, profile, username)
                request.session["wechat_account"] = {"ticket": raw, "returnPath": return_path}
                return _wechat_redirect(return_path, "account-required")
            user = await wechat_service.bind_user(db, user, profile, "wechat-bind")
            action, detail, result = "wechat_bind", "微信账号绑定成功", "bind-success"
        else:
            accepted_terms_version = _accepted_legal_consent(pending.get("acceptedTermsVersion"))
            user = await wechat_service.find_or_create_user(db, profile, {**cfg, "autoCreateUser": False}, "wechat")
            if not user:
                await browser_session_service.revoke(db, request)
                raw = await wechat_account_service.issue(db, profile)
                request.session.clear()
                request.session["wechat_account"] = {
                    "ticket": raw, "returnPath": return_path, "acceptedTermsVersion": accepted_terms_version,
                    "authenticatedAt": now_utc().timestamp(),
                }
                return _wechat_redirect(return_path, "account-required")
            user_service.record_legal_consent(user, accepted_terms_version)
            await establish_authenticated_session(request, user.username, db)
            await db.refresh(user)
            record_wechat_password_proof(request, user.username)
            action, detail, result = "wechat_login", "微信扫码登录", "login-success"
    except (PermissionError, ValueError) as exc:
        await db.rollback()
        result = "bind-conflict" if "已绑定其他账号" in str(exc) else (
            "bind-failed" if pending.get("intent") in {"bind", "recover"} else "login-failed")
        return _wechat_redirect(return_path, result)
    except Exception:  # noqa: BLE001
        return _wechat_redirect(return_path, "provider-failed")
    ip, ua = _client_info(request)
    await user_service.log_action(db, action, user.username, user.username, detail, ip, ua)
    await db.commit()
    return _wechat_redirect(return_path, result)


@router.delete("/wechat/binding")
async def unbind_wechat(request: Request, user: CurrentUser, db: DB):
    updated = await wechat_service.unbind_user(db, user)
    ip, ua = _client_info(request)
    await user_service.log_action(db, "wechat_unbind", updated.username, updated.username, "解除微信绑定", ip, ua)
    await db.commit()
    return {"user": user_service.to_dict(updated)}


@router.post("/wechat/demo-login", response_model=AuthenticatedResponse)
async def wechat_demo_login(
    request: Request,
    db: DB,
    accepted_terms_version: str | None = None,
):
    accepted_terms_version = _accepted_legal_consent(accepted_terms_version)
    cfg = await system_service.get_wechat_config(db)
    if not cfg.get("enableDemo"):
        raise HTTPException(status_code=403, detail="演示模式未开启")
    profile = wechat_service.profile_for_demo()
    user = await wechat_service.find_or_create_user(db, profile, cfg, "wechat-demo")
    user_service.record_legal_consent(user, accepted_terms_version)
    ip, ua = _client_info(request)
    await user_service.log_action(
        db, "wechat_demo_login", user.username, user.username, "微信演示扫码登录", ip, ua
    )
    await db.commit()
    await db.refresh(user)
    login_session_id = await establish_authenticated_session(request, user.username, db)
    await db.refresh(user)
    return {"user": user_service.to_dict(user), "loginSessionId": login_session_id}


@router.get('/wechat/account')
async def pending_wechat_account(request: Request, db: DB):
    await optional_cookie_user(request, db)
    pending = request.session.get('wechat_account') or {}
    try:
        ticket = await wechat_account_service.pending(db, str(pending.get('ticket') or ''), request.session.get('username'))
    except wechat_account_service.AccountLinkError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    cfg = await system_service.get_wechat_config(db)
    return {'mode': 'recover' if ticket.source_username else 'choose',
            'canCreate': not ticket.source_username and bool(cfg.get('autoCreateUser', True))}


@router.delete('/wechat/account')
async def cancel_wechat_account(request: Request, db: DB):
    pending = request.session.pop('wechat_account', {})
    await wechat_account_service.cancel(db, str(pending.get('ticket') or ''))
    return {'ok': True}


@router.post('/wechat/account', response_model=AuthenticatedResponse)
async def complete_wechat_account(req: WechatAccountChoice, request: Request, db: DB):
    await optional_cookie_user(request, db)
    pending = request.session.get('wechat_account') or {}
    try:
        ticket = await wechat_account_service.pending(db, str(pending.get('ticket') or ''), request.session.get('username'))
        source_username = ticket.source_username
        accepted_version = None if source_username else _accepted_legal_consent(pending.get('acceptedTermsVersion'))
        cfg = await system_service.get_wechat_config(db)
        user = await wechat_account_service.complete(db, ticket, req.action, req.username, req.password, cfg)
        user_service.record_legal_consent(user, accepted_version)
        ip, ua = _client_info(request)
        await user_service.log_action(db, 'wechat_account_recover' if source_username else 'wechat_account_link',
            user.username, source_username or user.username,
            '微信关联原账号：' + str(source_username or req.action), ip, ua)
        await db.commit()
        await db.refresh(user)
    except wechat_account_service.AccountLinkError as exc:
        await db.rollback()
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(status_code=409, detail='微信绑定已变化，请重新扫码。') from exc
    except PermissionError as exc:
        await db.rollback()
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    authenticated_at = pending.get("authenticatedAt")
    session_id = await establish_authenticated_session(request, user.username, db)
    await db.refresh(user)
    if isinstance(authenticated_at, (int, float)):
        record_wechat_password_proof(request, user.username, authenticated_at)
    return {'user': user_service.to_dict(user), 'loginSessionId': session_id}
