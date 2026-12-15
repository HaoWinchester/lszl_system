"""邮箱验证码表：找回密码 / 绑定邮箱。

单码制：同 email+purpose 发新码前删旧码；码只存 hmac-sha256 哈希。
"""

from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

PURPOSE_RESET = "reset"
PURPOSE_BIND = "bind"


class EmailVerifyCode(Base):
    __tablename__ = "email_verify_codes"
    __table_args__ = (
        Index("ix_email_verify_codes_email_purpose", "email", "purpose"),
        Index("ix_email_verify_codes_created_at", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    email: Mapped[str] = mapped_column(String(120), nullable=False)
    username: Mapped[str] = mapped_column(String(64), nullable=False)
    purpose: Mapped[str] = mapped_column(String(16), nullable=False)
    code_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    sent_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
