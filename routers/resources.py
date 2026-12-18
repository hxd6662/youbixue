from typing import Annotated, Literal, Optional, List
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, StringConstraints, field_validator
from sqlalchemy import or_, String
from sqlalchemy.orm import Session

from database import get_db
from models.question import LearningResource
from models.user import User
from routers.auth import require_admin

router = APIRouter()

ResourceType = Literal["article", "document", "video", "course", "exercise", "image", "link"]
Difficulty = Literal["easy", "medium", "hard"]
ResourceTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


def _clean_optional_url(value):
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    if not (value.startswith("http://") or value.startswith("https://") or value.startswith("/")):
        raise ValueError("链接需以 http://、https:// 或 / 开头")
    if len(value) > 500:
        raise ValueError("链接长度不能超过 500 个字符")
    return value


class LearningResourceCreate(BaseModel):
    title: ResourceTitle
    description: Optional[str] = Field(default=None, max_length=2000)
    resource_type: ResourceType
    content_url: Optional[str] = Field(default=None, max_length=500)
    attachment_url: Optional[str] = Field(default=None, max_length=500)
    content: Optional[str] = Field(default=None, max_length=50000)
    knowledge_points: Optional[List[str]] = Field(default=None, max_length=50)
    subject: Optional[str] = Field(default=None, max_length=50)
    difficulty: Difficulty = "medium"
    tags: Optional[List[str]] = Field(default=None, max_length=20)

    @field_validator("content_url", "attachment_url", mode="before")
    @classmethod
    def check_urls(cls, value):
        return _clean_optional_url(value)

@router.get("/")
async def get_resources(
    subject: Optional[str] = None,
    resource_type: Optional[str] = None,
    difficulty: Optional[str] = None,
    grade: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: str = Query(default="created_at"),
    order: str = Query(default="desc", pattern="^(asc|desc)$"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db)
):
    query = db.query(LearningResource)
    
    if subject:
        query = query.filter(LearningResource.subject == subject)
    if resource_type:
        query = query.filter(LearningResource.resource_type == resource_type)
    if difficulty:
        query = query.filter(LearningResource.difficulty == difficulty)
    if search:
        query = query.filter(
            or_(
                LearningResource.title.contains(search),
                LearningResource.description.contains(search)
            )
        )

    sort_map = {
        "created_at": LearningResource.created_at,
        "view_count": LearningResource.view_count,
        "title": LearningResource.title,
        "id": LearningResource.id,
    }
    sort_column = sort_map.get(sort_by, LearningResource.created_at)
    query = query.order_by(sort_column.asc() if order == "asc" else sort_column.desc())
    
    all_resources = query.all()
    
    if grade:
        filtered_resources = []
        for res in all_resources:
            if res.tags and grade in res.tags:
                filtered_resources.append(res)
        all_resources = filtered_resources
    
    total = len(all_resources)
    start_idx = (page - 1) * limit
    end_idx = start_idx + limit
    resources = all_resources[start_idx:end_idx]
    
    return {
        "success": True,
        "data": {
            "resources": [r.to_dict() for r in resources],
            "total": total,
            "page": page,
            "limit": limit
        }
    }

@router.get("/{resource_id}")
async def get_resource(
    resource_id: int,
    db: Session = Depends(get_db)
):
    resource = db.query(LearningResource).filter(LearningResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="Resource not found")
    
    resource.view_count += 1
    db.commit()
    db.refresh(resource)
    
    return {"success": True, "data": resource.to_dict()}

@router.post("/", status_code=201)
async def create_resource(
    resource: LearningResourceCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db)
):
    new_resource = LearningResource(
        title=resource.title,
        description=resource.description,
        resource_type=resource.resource_type,
        content_url=resource.content_url,
        content=resource.content,
        attachment_url=resource.attachment_url,
        knowledge_points=resource.knowledge_points,
        subject=resource.subject,
        difficulty=resource.difficulty,
        tags=resource.tags
    )
    db.add(new_resource)
    db.commit()
    db.refresh(new_resource)
    return {"success": True, "data": new_resource.to_dict()}
