from datetime import datetime
from typing import Optional

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.mysql import LONGTEXT
from sqlmodel import Field

from database import Base


class AnimationRecord(Base, table=True):
    """用户生成的知识动画，缓存 HTML 以便回看，避免重复生成。"""

    __tablename__ = "animation_records"

    id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, primary_key=True, autoincrement=True),
    )
    user_id: int = Field(sa_column=Column(Integer, ForeignKey("users.id"), nullable=False, index=True))
    topic: str = Field(sa_column=Column(String(120), nullable=False))
    # 动画 HTML 通常 10–40KB，MySQL 用 LONGTEXT 兜底
    html_content: str = Field(
        sa_column=Column(Text().with_variant(LONGTEXT, "mysql"), nullable=False)
    )
    created_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, default=datetime.utcnow, nullable=False, index=True),
    )

    def to_dict(self, include_html=True):
        data = {
            "id": self.id,
            "topic": self.topic,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_html:
            data["html_content"] = self.html_content
        return data
