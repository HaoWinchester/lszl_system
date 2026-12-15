"""邮箱验证码找回密码 / 注册绑定邮箱 / 一邮箱一账号 的回归测试。"""

from fastapi.testclient import TestClient

from app.main import app

RESET_REQUEST_TEXT = "若该邮箱已绑定账号，验证码已发送"


def _register(client: TestClient, username: str, email: str | None = None, password: str = "pass1234"):
    payload = {"username": username, "password": password}
    if email is not None:
        payload["email"] = email
    return client.post("/api/v1/auth/register", json=payload)


def _reset_code(captured_mail, email: str) -> str | None:
    for to, subject, code in reversed(captured_mail):
        if to == email and "重置密码" in subject:
            return code
    return None


def test_register_with_and_without_email(captured_mail) -> None:
    with TestClient(app) as client:
        ok = _register(client, "邮箱注册用户", email="With-Case@Example.com")
        assert ok.status_code == 200, ok.text
        me = client.get("/api/v1/auth/me").json()["user"]
        assert me["email"] == "with-case@example.com"

        ok2 = _register(client, "无邮箱注册用户")
        assert ok2.status_code == 200, ok2.text
        me2 = client.get("/api/v1/auth/me").json()["user"]
        assert me2["email"] is None


def test_register_duplicate_email_rejected(captured_mail) -> None:
    with TestClient(app) as client:
        assert _register(client, "先到用户", email="dupe@example.com").status_code == 200
        dup = _register(client, "后到用户", email="dupe@example.com")
        assert dup.status_code == 400
        assert "已被其他账号使用" in dup.json()["detail"]


def test_register_invalid_email_rejected(captured_mail) -> None:
    with TestClient(app) as client:
        bad = _register(client, "坏邮箱用户", email="not-an-email")
        assert bad.status_code == 400


def test_reset_request_unknown_email_returns_constant_message(captured_mail) -> None:
    with TestClient(app) as client:
        resp = client.post("/api/v1/auth/password/reset-request", json={"email": "nobody@example.com"})
        assert resp.status_code == 200
        assert resp.json()["message"] == RESET_REQUEST_TEXT
        assert not captured_mail


def test_password_reset_full_flow(captured_mail) -> None:
    with TestClient(app) as client:
        assert _register(client, "找回密码用户", email="recover@example.com", password="oldpass1").status_code == 200
        client.post("/api/v1/auth/logout")

        req = client.post("/api/v1/auth/password/reset-request", json={"email": "Recover@Example.com"})
        assert req.status_code == 200
        assert req.json()["message"] == RESET_REQUEST_TEXT
        code = _reset_code(captured_mail, "recover@example.com")
        assert code, captured_mail

        wrong = client.post(
            "/api/v1/auth/password/reset-confirm",
            json={"email": "recover@example.com", "code": "000000", "newPassword": "newpass1"},
        )
        assert wrong.status_code == 400

        confirm = client.post(
            "/api/v1/auth/password/reset-confirm",
            json={"email": "recover@example.com", "code": code, "newPassword": "newpass1"},
        )
        assert confirm.status_code == 200, confirm.text
        assert confirm.json()["username"] == "找回密码用户"

        login = client.post(
            "/api/v1/auth/login", json={"username": "找回密码用户", "password": "newpass1"}
        )
        assert login.status_code == 200, login.text


def test_password_reset_code_locked_after_five_wrong_attempts(captured_mail) -> None:
    with TestClient(app) as client:
        assert _register(client, "锁定测试用户", email="lock@example.com").status_code == 200
        assert client.post("/api/v1/auth/password/reset-request", json={"email": "lock@example.com"}).status_code == 200
        code = _reset_code(captured_mail, "lock@example.com")
        assert code

        for _ in range(5):
            resp = client.post(
                "/api/v1/auth/password/reset-confirm",
                json={"email": "lock@example.com", "code": "999999", "newPassword": "whatever1"},
            )
            assert resp.status_code == 400

        exhausted = client.post(
            "/api/v1/auth/password/reset-confirm",
            json={"email": "lock@example.com", "code": code, "newPassword": "whatever1"},
        )
        assert exhausted.status_code == 400


def test_reset_resend_within_interval_is_silent(captured_mail) -> None:
    with TestClient(app) as client:
        assert _register(client, "重发限流用户", email="resend@example.com").status_code == 200
        first = client.post("/api/v1/auth/password/reset-request", json={"email": "resend@example.com"})
        assert first.status_code == 200
        assert len(captured_mail) == 1

        second = client.post("/api/v1/auth/password/reset-request", json={"email": "resend@example.com"})
        # 防枚举：限流静默，响应恒定，不重复发码。
        assert second.status_code == 200
        assert second.json()["message"] == RESET_REQUEST_TEXT
        assert len(captured_mail) == 1


def test_bind_code_conflict_and_success(captured_mail) -> None:
    with TestClient(app) as client:
        assert _register(client, "被绑用户", email="taken@example.com").status_code == 200
        client.post("/api/v1/auth/logout")
        assert _register(client, "抢绑用户").status_code == 200

        conflict = client.post("/api/v1/auth/email/bind-code", json={"email": "taken@example.com"})
        assert conflict.status_code == 400
        assert "已被其他账号使用" in conflict.json()["detail"]

        ok = client.post("/api/v1/auth/email/bind-code", json={"email": "fresh-bind@example.com"})
        assert ok.status_code == 200, ok.text
        code = next(c for to, _, c in reversed(captured_mail) if to == "fresh-bind@example.com")
        assert code

        updated = client.put(
            "/api/v1/auth/me", json={"email": "fresh-bind@example.com", "emailCode": code}
        )
        assert updated.status_code == 200, updated.text
        assert client.get("/api/v1/auth/me").json()["user"]["email"] == "fresh-bind@example.com"


def test_profile_email_change_requires_code(captured_mail) -> None:
    with TestClient(app) as client:
        assert _register(client, "无码改邮用户", email="must-code@example.com").status_code == 200
        no_code = client.put("/api/v1/auth/me", json={"email": "other@example.com"})
        assert no_code.status_code == 400
        assert "验证码" in no_code.json()["detail"]
        # 未变更的邮箱不需要验证码。
        same = client.put("/api/v1/auth/me", json={"email": "must-code@example.com"})
        assert same.status_code == 200, same.text
