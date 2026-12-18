from datetime import datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String
from sqlmodel import Field, Relationship

from database import Base

if TYPE_CHECKING:
    from models.user import User


class UploadedFile(Base, table=True):
    """用户上传的图片记录，文件以 UUID 重命名后落盘"""

    __tablename__ = "uploaded_files"

    id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, primary_key=True, autoincrement=True),
    )
    user_id: int = Field(sa_column=Column(Integer, ForeignKey("users.id"), nullable=False, index=True))
    original_name: Optional[str] = Field(default=None, sa_column=Column(String(255), nullable=True))
    stored_name: str = Field(sa_column=Column(String(64), unique=True, nullable=False, index=True))
    url: str = Field(sa_column=Column(String(255), nullable=False))
    thumbnail_url: Optional[str] = Field(default=None, sa_column=Column(String(255), nullable=True))
    mime_type: Optional[str] = Field(default=None, sa_column=Column(String(64), nullable=True))
    size_bytes: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
    width: Optional[int] = Field(default=None, sa_column=Column(Integer, nullable=True))
    height: Optional[int] = Field(default=None, sa_column=Column(Integer, nullable=True))
    created_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, default=datetime.utcnow, nullable=False, index=True),
    )

    user: Optional["User"] = Relationship(back_populates="uploaded_files")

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
