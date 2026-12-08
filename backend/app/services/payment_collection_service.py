"""公开收款业务：填金额创建微信 Native 收款单，回调仅记录收款，不联动订阅。"""

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import now_utc
from app.models.payment_collection import PaymentCollection
from app.services import subscription_service, system_service, wechat_pay_service

MIN_AMOUNT_FEN = 1  # ¥0.01
MAX_AMOUNT_FEN = 1_000_000  # ¥10,000
DESCRIPTION = "系统收款"
COLLECTION_EXPIRE_MINUTES = 30  # 超时未支付作废；与微信下单 time_expire 保持一致


def validate_amount_fen(value: object) -> int:
    """公开接口只收整数分；非整数或越界直接拒绝，防止刷错单。"""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("金额格式不正确")
    if value < MIN_AMOUNT_FEN or value > MAX_AMOUNT_FEN:
        raise ValueError(f"金额超出允许范围（{MIN_AMOUNT_FEN / 100:.2f}~{MAX_AMOUNT_FEN / 100:.0f} 元）")
    return value


def collection_to_dict(o: PaymentCollection) -> dict:
    return {
        "orderId": o.id,
        "amountFen": o.amount,
        "description": o.description,
        "status": o.status,
        "paidAt": o.paid_at.isoformat() if isinstance(o.paid_at, datetime) else None,
        "createdAt": o.created_at.isoformat() if isinstance(o.created_at, datetime) else None,
    }


async def create_collection(db: AsyncSession, amount_fen: int, payer_ip: str | None) -> PaymentCollection:
    """创建收款单并按支付配置生成 code_url（demo 或真实 Native 下单）。"""
    amount_fen = validate_amount_fen(amount_fen)
    o = PaymentCollection(
        id=subscription_service.native_out_trade_no(),
        amount=amount_fen,
        description=DESCRIPTION,
        status="pending",
        pay_method="wechat",
        payer_ip=payer_ip,
    )
    db.add(o)
    await db.flush()  # 拿 o.id 作为 out_trade_no

    pay_cfg = await system_service.get_wechat_pay_config(db)
    if pay_cfg.get("enableDemo"):
        o.code_url = wechat_pay_service.demo_code_url(o.id)
    elif wechat_pay_service.is_ready(pay_cfg):
        time_expire = (
            now_utc() + timedelta(minutes=COLLECTION_EXPIRE_MINUTES)
        ).isoformat(timespec="seconds")
        try:
            o.code_url = await wechat_pay_service.create_native_order(
                o.id, DESCRIPTION, amount_fen, pay_cfg, time_expire=time_expire
            )
        except Exception:  # noqa: BLE001 - 下单失败置为终态，避免留下永远付不了的 pending 单
            o.code_url = None
    else:
        o.code_url = None
    if not o.code_url:
        o.status = "cancelled"
        o.note = "微信支付暂时不可用，请稍后重试"
    await db.commit()
    await db.refresh(o)
    return o


def is_expired(o: PaymentCollection) -> bool:
    """超过 30 分钟未支付的 pending 单视为过期。"""
    if o.status != "pending" or not isinstance(o.created_at, datetime):
        return False
    return o.created_at < now_utc() - timedelta(minutes=COLLECTION_EXPIRE_MINUTES)


async def get_collection(db: AsyncSession, order_id: str) -> PaymentCollection | None:
    """读取收款单；过期的 pending 单就地作废后再返回。"""
    o = await db.get(PaymentCollection, order_id)
    if o is None:
        return None
    if is_expired(o):
        o.status = "cancelled"
        o.note = "超过 30 分钟未支付，已作废"
        await db.commit()
        await db.refresh(o)
    return o


async def mark_paid(
    db: AsyncSession, out_trade_no: str | None, transaction_id: str | None, received_amount_fen: object
) -> PaymentCollection | None:
    """微信回调入口：是收款单则标记已支付（幂等+金额校验），否则返回 None 交回订阅流程。"""
    if not out_trade_no:
        return None
    result = await db.execute(
        select(PaymentCollection)
        .where(PaymentCollection.id == out_trade_no)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    o = result.scalar_one_or_none()
    if not o:
        return None
    if o.status == "paid":
        return o
    if not subscription_service.payment_amount_matches(o.amount, received_amount_fen):
        raise ValueError("回调金额与收款单不一致")
    o.status = "paid"
    o.transaction_id = transaction_id
    o.paid_at = now_utc()
    await db.commit()
    await db.refresh(o)
    return o
