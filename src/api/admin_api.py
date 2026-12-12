"""管理员专属 JSON API：演示 401/403 权限控制"""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.api.auth import require_admin
from src.models.health import AIConversation, HealthRecord
from src.models.question import LearningResource, WrongQuestion
from src.models.upload import UploadedFile
from src.models.user import User
from src.storage.database.mysql_db import get_db

router = APIRouter()


@router.get("/stats")
def admin_stats(
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return {
        "success": True,
        "data": {
            "users": db.query(func.count(User.id)).scalar() or 0,
            "wrong_questions": db.query(func.count(WrongQuestion.id)).scalar() or 0,
            "resources": db.query(func.count(LearningResource.id)).scalar() or 0,
            "uploads": db.query(func.count(UploadedFile.id)).scalar() or 0,
            "conversations": db.query(func.count(AIConversation.id)).scalar() or 0,
            "health_records": db.query(func.count(HealthRecord.id)).scalar() or 0,
        },
    }


@router.get("/users")
def admin_users(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    query = db.query(User).order_by(User.id.asc())
    total = query.count()
    users = query.offset((page - 1) * limit).limit(limit).all()
    return {
        "success": True,
        "data": {
            "users": [u.to_dict() for u in users],
            "total": total,
            "page": page,
            "limit": limit,
        },
    }
