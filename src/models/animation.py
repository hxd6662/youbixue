from datetime import datetime
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Text
from sqlalchemy.dialects.mysql import LONGTEXT
from src.storage.database.mysql_db import Base


class AnimationRecord(Base):
    """用户生成的知识动画，缓存 HTML 以便回看，避免重复生成。"""

    __tablename__ = "animation_records"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    topic = Column(String(120), nullable=False)
    # 动画 HTML 通常 10–40KB，MySQL 用 LONGTEXT 兜底
    html_content = Column(Text().with_variant(LONGTEXT, "mysql"), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    def to_dict(self, include_html=True):
        data = {
            "id": self.id,
            "topic": self.topic,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_html:
            data["html_content"] = self.html_content
        return data
