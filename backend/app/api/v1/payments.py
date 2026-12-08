"""公开收款路由：免登录填金额生成微信 Native 支付二维码（页面 /payment.html）。"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.client_ip import client_ip
from app.core.rate_limit import enforce_ip_rate_limit
from app.db.session import get_db
from app.services import payment_collection_service, wechat_pay_service

router = APIRouter(prefix="/payments", tags=["payments"])
DB = Annotated[AsyncSession, Depends(get_db)]

# 公开下单接口按 IP 限流，防止被脚本刷微信下单。
COLLECTIONS_IP_PER_MINUTE = 10


@router.post("/collections")
async def create_collection(body: dict, request: Request, db: DB):
    await enforce_ip_rate_limit(db, request, "payments", COLLECTIONS_IP_PER_MINUTE)
    try:
        o = await payment_collection_service.create_collection(
            db, body.get("amountFen"), client_ip(request)
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    return {
        "orderId": o.id,
        "payStatus": o.status,
        "amountFen": o.amount,
        "note": o.note,
        "demo": bool(o.code_url and "demo=1" in o.code_url),
    }


@router.get("/collections/{order_id}/qrcode")
async def collection_qrcode(order_id: str, db: DB):
    """二维码 PNG。单号是不可猜的 UUID hex，泄露二维码本身只会促成正常付款。"""
    o = await payment_collection_service.get_collection(db, order_id)
    if not o or o.status == "cancelled" or not o.code_url:
        raise HTTPException(status_code=404, detail="支付二维码不存在")
    return Response(content=wechat_pay_service.native_qrcode_png(o.code_url), media_type="image/png")


@router.get("/collections/{order_id}/status")
async def collection_status(order_id: str, db: DB):
    """页面轮询收款支付状态。只暴露状态与金额，不泄露其他信息。"""
    o = await payment_collection_service.get_collection(db, order_id)
    if not o:
        raise HTTPException(status_code=404, detail="收款单不存在")
    return payment_collection_service.collection_to_dict(o)
