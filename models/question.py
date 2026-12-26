from datetime import datetime
from typing import TYPE_CHECKING, ClassVar, List, Optional

from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String, Text
from sqlmodel import Field, Relationship

from database import Base

if TYPE_CHECKING:
    from models.user import User


class WrongQuestion(Base, table=True):
    __tablename__ = "wrong_questions"

    id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, primary_key=True, autoincrement=True),
    )
    user_id: int = Field(sa_column=Column(Integer, ForeignKey("users.id"), nullable=False, index=True))
    question_text: str = Field(sa_column=Column(Text, nullable=False))
    question_image: Optional[str] = Field(default=None, sa_column=Column(String(500), nullable=True))
    correct_answer: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    user_answer: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    knowledge_point: Optional[str] = Field(default=None, sa_column=Column(String(200), nullable=True))
    subject: Optional[str] = Field(
        default=None,
        sa_column=Column(String(50), nullable=True, index=True),
    )
    difficulty: str = Field(
        default="medium",
        sa_column=Column(String(20), default="medium", nullable=False),
    )
    analysis: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    tags: Optional[list] = Field(default=None, sa_column=Column(JSON, nullable=True))
    review_count: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
    is_mastered: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
    mastery_level: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
    next_review_date: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, nullable=True, index=True),
    )
    last_review_date: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, nullable=True),
    )
    review_history: Optional[list] = Field(default=None, sa_column=Column(JSON, nullable=True))
    created_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, default=datetime.utcnow, nullable=False),
    )
    reviewed_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, nullable=True),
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

    user: Optional["User"] = Relationship(back_populates="wrong_questions")

    MASTERY_LABELS: ClassVar[dict[int, str]] = {
        0: "完全不会",
        1: "勉强理解",
        2: "基本掌握",
        3: "熟练掌握",
        4: "已精通",
    }

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "question_text": self.question_text,
            "question_image": self.question_image,
            "correct_answer": self.correct_answer,
            "user_answer": self.user_answer,
            "knowledge_point": self.knowledge_point,
            "subject": self.subject,
            "difficulty": self.difficulty,
            "analysis": self.analysis,
            "tags": self.tags,
            "review_count": self.review_count,
            "is_mastered": bool(self.is_mastered),
            "mastery_level": self.mastery_level,
            "mastery_label": self.MASTERY_LABELS.get(self.mastery_level, "未知"),
            "next_review_date": self.next_review_date.isoformat() if self.next_review_date else None,
            "last_review_date": self.last_review_date.isoformat() if self.last_review_date else None,
            "review_history": self.review_history or [],
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "reviewed_at": self.reviewed_at.isoformat() if self.reviewed_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class LearningResource(Base, table=True):
    __tablename__ = "learning_resources"

    id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, primary_key=True, autoincrement=True),
    )
    title: str = Field(sa_column=Column(String(200), nullable=False))
    description: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    resource_type: str = Field(
        sa_column=Column(String(50), nullable=False, index=True),
    )
    content_url: Optional[str] = Field(default=None, sa_column=Column(String(500), nullable=True))
    content: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    attachment_url: Optional[str] = Field(default=None, sa_column=Column(String(500), nullable=True))
    knowledge_points: Optional[list] = Field(default=None, sa_column=Column(JSON, nullable=True))
    subject: Optional[str] = Field(
        default=None,
        sa_column=Column(String(50), nullable=True, index=True),
    )
    difficulty: str = Field(
        default="medium",
        sa_column=Column(String(20), default="medium", nullable=False),
    )
    tags: Optional[list] = Field(default=None, sa_column=Column(JSON, nullable=True))
    view_count: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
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

    def to_dict(self):
        return {
            "id": self.id,
            "title": self.title,
            "description": self.description,
            "resource_type": self.resource_type,
            "content_url": self.content_url,
            "content": self.content,
            "attachment_url": self.attachment_url,
            "knowledge_points": self.knowledge_points,
            "subject": self.subject,
            "difficulty": self.difficulty,
            "tags": self.tags,
            "view_count": self.view_count,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }



class PhotoSearchRecord(Base, table=True):
    __tablename__ = "photo_search_records"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(sa_column=Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False))
    question_id: Optional[int] = Field(default=None, sa_column=Column(Integer, ForeignKey("wrong_questions.id", ondelete="SET NULL")))
    question_text: str = Field(sa_column=Column(Text, nullable=False))
    analysis: str = Field(sa_column=Column(Text, nullable=False))
    created_at: datetime = Field(default_factory=datetime.utcnow, sa_column=Column(DateTime, nullable=False))
