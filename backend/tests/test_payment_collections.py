"""公开收款页后端接口：创建收款单、二维码、状态轮询、微信回调分支与限流。"""

import asyncio
from datetime import timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.core import rate_limit
from app.db.session import AsyncSessionLocal
from app.main import app
from app.models.payment_collection import PaymentCollection
from app.services import payment_collection_service, system_service, wechat_pay_service


async def _demo_cfg(_db=None):
    return {"enableDemo": True, "apiV3Key": "test-api-v3-key"}


async def _delete_collections(order_ids: list[str]) -> None:
    if not order_ids:
        return
    async with AsyncSessionLocal() as db:
        await db.execute(delete(PaymentCollection).where(PaymentCollection.id.in_(order_ids)))
        await db.commit()


def test_create_collection_rejects_invalid_amounts(monkeypatch) -> None:
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    client = TestClient(app)
    for bad in [0, -100, 1_000_001, 12.5, "100", None]:
        resp = client.post("/api/v1/payments/collections", json={"amountFen": bad})
        assert resp.status_code == 400, f"amountFen={bad!r}: {resp.text}"


def test_create_collection_demo_mode_and_public_endpoints(monkeypatch) -> None:
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    client = TestClient(app)
    created = client.post("/api/v1/payments/collections", json={"amountFen": 8800})
    assert created.status_code == 200, created.text
    data = created.json()
    assert data["payStatus"] == "pending"
    assert data["amountFen"] == 8800
    order_id = data["orderId"]
    assert len(order_id) <= 32
    try:
        qr = client.get(f"/api/v1/payments/collections/{order_id}/qrcode")
        assert qr.status_code == 200, qr.text
        assert qr.headers["content-type"] == "image/png"

        status = client.get(f"/api/v1/payments/collections/{order_id}/status")
        assert status.status_code == 200, status.text
        assert status.json()["status"] == "pending"
        assert status.json()["amountFen"] == 8800

        missing = client.get("/api/v1/payments/collections/no-such-order/qrcode")
        assert missing.status_code == 404
    finally:
        asyncio.run(_delete_collections([order_id]))


def test_wechat_notify_marks_collection_paid_and_is_idempotent(monkeypatch) -> None:
    token = uuid4().hex[:8]
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    client = TestClient(app)
    created = client.post("/api/v1/payments/collections", json={"amountFen": 500})
    assert created.status_code == 200, created.text
    order_id = created.json()["orderId"]
    try:
        monkeypatch.setattr(wechat_pay_service, "verify_signature", lambda *a, **k: True)
        monkeypatch.setattr(
            wechat_pay_service,
            "decrypt_resource",
            lambda resource, key: {
                "trade_state": "SUCCESS",
                "out_trade_no": order_id,
                "transaction_id": f"wx_txn_{token}",
                "amount": {"total": 500, "currency": "CNY"},
            },
        )
        resp = client.post("/api/v1/subscriptions/wechat-pay/notify", json={"resource": {}})
        assert resp.status_code == 200, resp.text
        assert resp.json()["code"] == "SUCCESS"

        status = client.get(f"/api/v1/payments/collections/{order_id}/status")
        assert status.json()["status"] == "paid"
        assert status.json()["paidAt"]

        # 幂等：微信重复推送同一单仍返回 SUCCESS，不重复处理
        resp2 = client.post("/api/v1/subscriptions/wechat-pay/notify", json={"resource": {}})
        assert resp2.status_code == 200, resp2.text
        assert resp2.json()["code"] == "SUCCESS"
    finally:
        asyncio.run(_delete_collections([order_id]))


def test_wechat_notify_rejects_collection_amount_mismatch(monkeypatch) -> None:
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    client = TestClient(app)
    created = client.post("/api/v1/payments/collections", json={"amountFen": 500})
    order_id = created.json()["orderId"]
    try:
        monkeypatch.setattr(wechat_pay_service, "verify_signature", lambda *a, **k: True)
        monkeypatch.setattr(
            wechat_pay_service,
            "decrypt_resource",
            lambda resource, key: {
                "trade_state": "SUCCESS",
                "out_trade_no": order_id,
                "transaction_id": "wx_txn_bad",
                "amount": {"total": 999, "currency": "CNY"},
            },
        )
        resp = client.post("/api/v1/subscriptions/wechat-pay/notify", json={"resource": {}})
        assert resp.status_code == 400, resp.text
        assert "金额不一致" in resp.json()["message"]

        status = client.get(f"/api/v1/payments/collections/{order_id}/status")
        assert status.json()["status"] == "pending"
    finally:
        asyncio.run(_delete_collections([order_id]))


def test_notify_unknown_order_still_returns_order_not_found(monkeypatch) -> None:
    """回归保护：收款单分支不得吞掉订阅订单的既有行为。"""
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    monkeypatch.setattr(wechat_pay_service, "verify_signature", lambda *a, **k: True)
    monkeypatch.setattr(
        wechat_pay_service,
        "decrypt_resource",
        lambda resource, key: {
            "trade_state": "SUCCESS",
            "out_trade_no": "definitely-missing-order",
            "transaction_id": "wx_txn_x",
            "amount": {"total": 100, "currency": "CNY"},
        },
    )
    client = TestClient(app)
    resp = client.post("/api/v1/subscriptions/wechat-pay/notify", json={"resource": {}})
    assert resp.status_code == 400, resp.text
    assert "订单不存在" in resp.json()["message"]


def test_create_collection_is_ip_rate_limited(monkeypatch) -> None:
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    client = TestClient(app)
    order_ids: list[str] = []
    try:
        for i in range(10):
            resp = client.post("/api/v1/payments/collections", json={"amountFen": 100 + i})
            assert resp.status_code == 200, f"#{i}: {resp.text}"
            order_ids.append(resp.json()["orderId"])
        limited = client.post("/api/v1/payments/collections", json={"amountFen": 200})
        assert limited.status_code == 429
    finally:
        rate_limit.reset_all()
        asyncio.run(_delete_collections(order_ids))


def test_service_amount_validation_boundaries() -> None:
    assert payment_collection_service.validate_amount_fen(1) == 1
    assert payment_collection_service.validate_amount_fen(1_000_000) == 1_000_000
    for bad in [0, -1, 1_000_001, 1.5, "1", True, None]:
        try:
            payment_collection_service.validate_amount_fen(bad)
        except ValueError:
            continue
        raise AssertionError(f"expected ValueError for {bad!r}")


def test_expired_pending_collection_is_cancelled_and_qrcode_404(monkeypatch) -> None:
    """30 分钟未支付的收款单就地作废：状态轮询可见，二维码不再可取。"""
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    client = TestClient(app)
    created = client.post("/api/v1/payments/collections", json={"amountFen": 300})
    assert created.status_code == 200, created.text
    order_id = created.json()["orderId"]
    try:
        async def backdate() -> None:
            async with AsyncSessionLocal() as db:
                col = await db.get(PaymentCollection, order_id)
                assert col is not None
                col.created_at = col.created_at - timedelta(minutes=31)
                await db.commit()

        asyncio.run(backdate())
        status = client.get(f"/api/v1/payments/collections/{order_id}/status")
        assert status.status_code == 200
        assert status.json()["status"] == "cancelled"
        qr = client.get(f"/api/v1/payments/collections/{order_id}/qrcode")
        assert qr.status_code == 404
    finally:
        asyncio.run(_delete_collections([order_id]))


def test_demo_notify_marks_collection_paid(monkeypatch) -> None:
    """演示环境（本地/UAT）可直接把收款单标记已支付；未知单号仍走订阅路径。"""
    rate_limit.reset_all()
    monkeypatch.setattr(system_service, "get_wechat_pay_config", _demo_cfg)
    client = TestClient(app)
    created = client.post("/api/v1/payments/collections", json={"amountFen": 200})
    order_id = created.json()["orderId"]
    try:
        resp = client.post("/api/v1/subscriptions/wechat-pay/demo-notify", json={"orderId": order_id})
        assert resp.status_code == 200, resp.text
        assert resp.json()["order"]["status"] == "paid"

        status = client.get(f"/api/v1/payments/collections/{order_id}/status")
        assert status.json()["status"] == "paid"

        missing = client.post("/api/v1/subscriptions/wechat-pay/demo-notify", json={"orderId": "no-such-order"})
        assert missing.status_code == 400
        assert "订单不存在" in missing.json()["detail"]
    finally:
        asyncio.run(_delete_collections([order_id]))
