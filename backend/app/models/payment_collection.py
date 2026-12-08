"""公开收款单模型：独立页面填金额生成微信 Native 二维码，支付成功仅记录。"""

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class PaymentCollection(Base):
    """免登录收款单。id 即微信 out_trade_no，与订阅订单表互不关联。"""

    __tablename__ = "payment_collections"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'paid', 'cancelled')", name="ck_payment_collections_status"),
        CheckConstraint("amount > 0", name="ck_payment_collections_amount_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    amount: Mapped[int] = mapped_column(Integer, nullable=False)  # 分
    description: Mapped[str] = mapped_column(String(128), default="系统收款")
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending/paid/cancelled
    pay_method: Mapped[str] = mapped_column(String(32), default="wechat")
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    code_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    transaction_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payer_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
