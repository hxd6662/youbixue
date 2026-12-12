from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import relationship

from src.storage.database.mysql_db import Base


class UploadedFile(Base):
    """用户上传的图片记录，文件以 UUID 重命名后落盘"""

    __tablename__ = "uploaded_files"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    original_name = Column(String(255), nullable=True)
    stored_name = Column(String(64), unique=True, nullable=False, index=True)
    url = Column(String(255), nullable=False)
    thumbnail_url = Column(String(255), nullable=True)
    mime_type = Column(String(64), nullable=True)
    size_bytes = Column(Integer, default=0, nullable=False)
    width = Column(Integer, nullable=True)
    height = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    user = relationship("User", back_populates="uploaded_files")

    def to_dict(self):
        return {
            "id": self.id,
            "url": self.url,
            "thumbnail_url": self.thumbnail_url,
            "original_name": self.original_name,
            "mime_type": self.mime_type,
            "size_bytes": self.size_bytes,
            "width": self.width,
            "height": self.height,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
