"""payment_collections

Revision ID: c5e9b3a7d214
Revises: b7d2e9a4c810
Create Date: 2026-12-08

只创建 payment_collections 一张表：公开收款页（/payment.html）填金额生成
微信 Native 二维码，支付成功仅记录收款，不联动订阅。

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'c5e9b3a7d214'
down_revision: Union[str, None] = 'b7d2e9a4c810'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('payment_collections',
    sa.Column('id', sa.String(length=64), nullable=False),
    sa.Column('amount', sa.Integer(), nullable=False),
    sa.Column('description', sa.String(length=128), nullable=False),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('pay_method', sa.String(length=32), nullable=False),
    sa.Column('note', sa.Text(), nullable=True),
    sa.Column('code_url', sa.Text(), nullable=True),
    sa.Column('transaction_id', sa.String(length=64), nullable=True),
    sa.Column('paid_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('payer_ip', sa.String(length=64), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("status IN ('pending', 'paid', 'cancelled')", name='ck_payment_collections_status'),
    sa.CheckConstraint('amount > 0', name='ck_payment_collections_amount_positive'),
    sa.PrimaryKeyConstraint('id')
    )


def downgrade() -> None:
    op.drop_table('payment_collections')
