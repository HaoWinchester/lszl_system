"""user_email_unique_and_reset_codes

Revision ID: a3f8c2d91b47
Revises: c5e9b3a7d214
Create Date: 2026-12-15

邮箱找回密码功能：
1. users.email 部分唯一索引（排除 NULL）——一邮箱绑一账号。
   升级前先去重存量：按 email 分组保留 created_at 最早（并列取 username
   字典序最小）者，其余置 NULL；空字符串视为未填写，一并置 NULL。
2. 新表 email_verify_codes：邮箱验证码（reset 重置密码 / bind 绑定邮箱），
   单码制，只存 hmac 哈希。

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'a3f8c2d91b47'
down_revision: Union[str, None] = 'c5e9b3a7d214'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 空字符串视为未填写（部分唯一索引只排 NULL，不排 ''）。
    op.execute("UPDATE users SET email = NULL WHERE email = ''")

    # 存量重复 email 去重：每组保留最早注册（并列取 username 最小）的账号。
    op.execute("""
        UPDATE users SET email = NULL
        WHERE email IS NOT NULL
          AND username NOT IN (
              SELECT DISTINCT ON (email) username
              FROM users
              WHERE email IS NOT NULL
              ORDER BY email, created_at ASC, username ASC
          )
    """)

    op.create_index(
        'uq_users_email_active',
        'users',
        ['email'],
        unique=True,
        postgresql_where=sa.text('email IS NOT NULL'),
    )

    op.create_table('email_verify_codes',
        sa.Column('id', sa.String(length=64), nullable=False),
        sa.Column('email', sa.String(length=120), nullable=False),
        sa.Column('username', sa.String(length=64), nullable=False),
        sa.Column('purpose', sa.String(length=16), nullable=False),
        sa.Column('code_hash', sa.String(length=128), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('sent_ip', sa.String(length=64), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("purpose IN ('reset', 'bind')", name='ck_email_verify_codes_purpose'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_email_verify_codes_email_purpose', 'email_verify_codes', ['email', 'purpose'])
    op.create_index('ix_email_verify_codes_created_at', 'email_verify_codes', ['created_at'])


def downgrade() -> None:
    op.drop_index('ix_email_verify_codes_created_at', table_name='email_verify_codes')
    op.drop_index('ix_email_verify_codes_email_purpose', table_name='email_verify_codes')
    op.drop_table('email_verify_codes')
    op.drop_index('uq_users_email_active', table_name='users')
