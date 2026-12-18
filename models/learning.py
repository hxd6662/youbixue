from datetime import date, datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Integer, String, Text
from sqlmodel import Field, Relationship

from database import Base

if TYPE_CHECKING:
    from models.user import User


class LearningStat(Base, table=True):
    __tablename__ = "learning_stats"

    id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, primary_key=True, autoincrement=True),
    )
    user_id: int = Field(sa_column=Column(Integer, ForeignKey("users.id"), nullable=False, index=True))
    study_date: date = Field(sa_column=Column(Date, nullable=False, index=True))
    study_minutes: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
    questions_attempted: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
    questions_correct: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
    created_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime, default=datetime.utcnow, nullable=False),
    )

    user: Optional["User"] = Relationship(back_populates="learning_stats")

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "study_date": self.study_date.isoformat() if self.study_date else None,
            "study_minutes": self.study_minutes,
            "questions_attempted": self.questions_attempted,
            "questions_correct": self.questions_correct,
            "accuracy": round(self.questions_correct / self.questions_attempted * 100, 1) if self.questions_attempted > 0 else 0,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class LearningGoal(Base, table=True):
    __tablename__ = "learning_goals"

    id: Optional[int] = Field(
        default=None,
        sa_column=Column(Integer, primary_key=True, autoincrement=True),
    )
    user_id: int = Field(sa_column=Column(Integer, ForeignKey("users.id"), nullable=False, index=True))
    title: str = Field(sa_column=Column(String(200), nullable=False))
    description: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    target_date: Optional[date] = Field(default=None, sa_column=Column(Date, nullable=True))
    is_completed: bool = Field(default=False, sa_column=Column(Boolean, default=False, nullable=False))
    progress: int = Field(default=0, sa_column=Column(Integer, default=0, nullable=False))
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

    user: Optional["User"] = Relationship(back_populates="learning_goals")

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "title": self.title,
            "description": self.description,
            "target_date": self.target_date.isoformat() if self.target_date else None,
            "is_completed": self.is_completed,
            "progress": self.progress,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
