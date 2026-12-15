"""认证请求与响应 schema。"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)
    accepted_terms_version: str | None = Field(default=None, alias="acceptedTermsVersion", max_length=32)


class RegisterRequest(BaseModel):
    referral_code: str | None = Field(default=None, alias="referralCode", max_length=64)
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=4, max_length=128)
    display_name: str | None = None
    email: str | None = Field(default=None, max_length=120)
    subject: str | None = "PMP"
    accepted_terms_version: str | None = Field(default=None, alias="acceptedTermsVersion", max_length=32)


class AuthenticatedResponse(BaseModel):
    user: dict[str, Any]
    loginSessionId: str


class SelfProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=120)
    email_code: str | None = Field(default=None, max_length=8, alias="emailCode")
    phone: str | None = Field(default=None, max_length=40)
    subject: str | None = Field(default=None, max_length=32)
    tags: list[str] | None = Field(default=None, max_length=40)
    note: str | None = Field(default=None, max_length=500)
    current_password: str | None = Field(default=None, max_length=128)
    new_password: str | None = Field(default=None, min_length=4, max_length=128)


class PasswordResetRequest(BaseModel):
    """忘记密码第一步：请求向绑定邮箱发送验证码。响应恒定文案，防枚举。"""

    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=120)


class PasswordResetConfirm(BaseModel):
    """忘记密码第二步：邮箱验证码 + 新密码。"""

    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=120)
    code: str = Field(min_length=4, max_length=8)
    new_password: str = Field(min_length=4, max_length=128, alias="newPassword")


class EmailBindCodeRequest(BaseModel):
    """登录态请求向目标邮箱发送绑定验证码。"""

    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=120)


class WechatAccountChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["bind", "create"]
    username: str = Field(default="", max_length=64)
    password: str = Field(default="", max_length=128)
