from datetime import datetime
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlmodel import Field, Relationship

from database import Base

if TYPE_CHECKING:
    from models.animation import AnimationRecord
    from models.health import AIConversation, HealthRecord, WeeklyHealthSummary
    from models.learning import LearningGoal, LearningStat
    from models.question import WrongQuestion
    from models.upload import UploadedFile


class User(Base, table=True):
    __tablename__ = "users"

    id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, primary_key=True, autoincrement=True),
    )
    username: str = Field(sa_column=Column(String(50), unique=True, nullable=False, index=True))
    email: Optional[str] = Field(
        default=None,
        sa_column=Column(String(100), unique=True, nullable=True, index=True),
    )
    password_hash: str = Field(sa_column=Column(String(255), nullable=False))
    role: str = Field(
        default="user",
        sa_column=Column(String(20), default="user", nullable=False, index=True),
    )
    avatar: Optional[str] = Field(default=None, sa_column=Column(String(255), nullable=True))
    nickname: Optional[str] = Field(default=None, sa_column=Column(String(50), nullable=True))
    bio: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    created_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, default=datetime.utcnow, nullable=False),
    )
    updated_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(
            DateTime,
            default=datetime.utcnow,
            onupdate=datetime.utcnow,
            nullable=False,
        ),
    )

    learning_stats: List["LearningStat"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    wrong_questions: List["WrongQuestion"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    health_records: List["HealthRecord"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    ai_conversations: List["AIConversation"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    learning_goals: List["LearningGoal"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    weekly_health_summaries: List["WeeklyHealthSummary"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    uploaded_files: List["UploadedFile"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )

    def to_dict(self):
        return {
            "id": self.id,
            "username": self.username,
            "email": self.email,
            "role": self.role,
            "avatar": self.avatar,
            "nickname": self.nickname,
            "bio": self.bio,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
