from datetime import datetime, timedelta
from typing import Annotated, Literal, Optional, List
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from database import get_db
from models.question import WrongQuestion, LearningResource, PhotoSearchRecord
from models.user import User
from routers.auth import get_current_user
from services.ai_service import get_photo_search_service
from services.review_service import get_review_service

router = APIRouter()

Difficulty = Literal["easy", "medium", "hard"]
QuestionText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
LongText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=20000)]
AnswerText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)]
TagList = Annotated[List[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]], Field(max_length=20)]


def _empty_to_none(value):
    if value is None:
        return None
    value = value.strip()
    return value or None


class WrongQuestionCreate(BaseModel):
    question_text: QuestionText
    question_image: Optional[str] = Field(default=None, max_length=500)
    correct_answer: Optional[AnswerText] = None
    user_answer: Optional[AnswerText] = None
    knowledge_point: Optional[ShortText] = None
    subject: Optional[ShortText] = None
    difficulty: Difficulty = "medium"
    analysis: Optional[LongText] = None
    tags: Optional[TagList] = None

    @field_validator("question_image", "correct_answer", "user_answer", "knowledge_point", "subject", "analysis", mode="before")
    @classmethod
    def normalize_optional_text(cls, value):
        return _empty_to_none(value)


class WrongQuestionUpdate(BaseModel):
    question_text: Optional[QuestionText] = None
    correct_answer: Optional[AnswerText] = None
    user_answer: Optional[AnswerText] = None
    knowledge_point: Optional[ShortText] = None
    subject: Optional[ShortText] = None
    difficulty: Optional[Difficulty] = None
    analysis: Optional[LongText] = None
    tags: Optional[TagList] = None
    is_mastered: Optional[bool] = None

    @field_validator("correct_answer", "user_answer", "knowledge_point", "subject", "analysis", mode="before")
    @classmethod
    def normalize_optional_text(cls, value):
        return _empty_to_none(value)

    @model_validator(mode="after")
    def reject_null_required_fields(self):
        for field, label in (("question_text", "题目内容"), ("difficulty", "难度")):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{label}不能为空")
        return self


class AISolveRequest(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
    subject: Optional[ShortText] = None

@router.get("/wrong")
def get_wrong_questions(
    subject: Optional[str] = Query(default=None, max_length=50),
    knowledge_point: Optional[str] = Query(default=None, max_length=200),
    is_mastered: Optional[bool] = None,
    mastery_level: Optional[int] = Query(default=None, ge=0, le=4),
    sort_by: str = Query(default="created_at"),
    order: str = Query(default="desc", pattern="^(asc|desc)$"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    query = db.query(WrongQuestion).filter(WrongQuestion.user_id == current_user.id)
    
    if subject:
        query = query.filter(WrongQuestion.subject == subject)
    if knowledge_point:
        query = query.filter(WrongQuestion.knowledge_point == knowledge_point)
    if is_mastered is not None:
        query = query.filter(WrongQuestion.is_mastered == (1 if is_mastered else 0))
    if mastery_level is not None:
        query = query.filter(WrongQuestion.mastery_level == mastery_level)

    sort_map = {
        "created_at": WrongQuestion.created_at,
        "next_review_date": WrongQuestion.next_review_date,
        "mastery_level": WrongQuestion.mastery_level,
        "review_count": WrongQuestion.review_count,
        "id": WrongQuestion.id,
    }
    sort_column = sort_map.get(sort_by, WrongQuestion.created_at)
    query = query.order_by(sort_column.asc() if order == "asc" else sort_column.desc())
    
    total = query.count()
    questions = query.offset((page - 1) * limit).limit(limit).all()
    
    return {
        "success": True,
        "data": {
            "questions": [q.to_dict() for q in questions],
            "total": total,
            "page": page,
            "limit": limit
        }
    }

@router.get("/wrong/{question_id}")
def get_wrong_question(
    question_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    question = db.query(WrongQuestion).filter(
        and_(WrongQuestion.id == question_id, WrongQuestion.user_id == current_user.id)
    ).first()
    if not question:
        raise HTTPException(status_code=404, detail="Question not found")
    return {"success": True, "data": question.to_dict()}

@router.post("/wrong", status_code=201)
def create_wrong_question(
    question: WrongQuestionCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    # 防止重复收录：检查是否已存在相同题目
    existing_question = db.query(WrongQuestion).filter(
        and_(
            WrongQuestion.user_id == current_user.id,
            WrongQuestion.question_text == question.question_text
        )
    ).first()
    
    if existing_question:
        # 已存在时返回 200，避免重复提交被当成"新建成功"
        return JSONResponse(
            status_code=200,
            content={"success": True, "data": existing_question.to_dict(), "message": "该题目已在错题本中"},
        )

    new_question = WrongQuestion(
        user_id=current_user.id,
        question_text=question.question_text,
        question_image=question.question_image,
        correct_answer=question.correct_answer,
        user_answer=question.user_answer,
        knowledge_point=question.knowledge_point,
        subject=question.subject,
        difficulty=question.difficulty,
        analysis=question.analysis,
        tags=question.tags,
        next_review_date=datetime.utcnow() + timedelta(days=1),
        mastery_level=0
    )
    db.add(new_question)
    db.commit()
    db.refresh(new_question)
    return {"success": True, "data": new_question.to_dict()}

@router.put("/wrong/{question_id}")
def update_wrong_question(
    question_id: int,
    question_update: WrongQuestionUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    question = db.query(WrongQuestion).filter(
        and_(WrongQuestion.id == question_id, WrongQuestion.user_id == current_user.id)
    ).first()
    if not question:
        raise HTTPException(status_code=404, detail="Question not found")
    
    update_data = question_update.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        if field == "is_mastered":
            setattr(question, field, 1 if value else 0)
        else:
            setattr(question, field, value)
    
    db.commit()
    db.refresh(question)
    return {"success": True, "data": question.to_dict()}

@router.post("/wrong/{question_id}/review")
def review_wrong_question(
    question_id: int,
    quality: int = Query(default=2, ge=0, le=4, description="掌握度评分: 0=完全不会 1=勉强理解 2=基本掌握 3=熟练掌握 4=已精通"),
    current_user: User = Depends(get_current_user)
):
    review_service = get_review_service()
    result = review_service.submit_review(current_user.id, question_id, quality)
    if not result:
        raise HTTPException(status_code=404, detail="Question not found")
    return {"success": True, "data": result}


@router.get("/review/today")
def get_today_reviews(
    current_user: User = Depends(get_current_user)
):
    review_service = get_review_service()
    return {"success": True, "data": review_service.get_review_queue(current_user.id)}


@router.get("/review/stats")
def get_review_stats(
    current_user: User = Depends(get_current_user)
):
    review_service = get_review_service()
    stats = review_service.get_review_stats(current_user.id)
    return {
        "success": True,
        "data": stats
    }


@router.get("/review/weekly-plan")
def get_weekly_review_plan(
    current_user: User = Depends(get_current_user)
):
    review_service = get_review_service()
    plan = review_service.get_weekly_review_plan(current_user.id)
    return {
        "success": True,
        "data": plan
    }


@router.post("/review/initialize")
def initialize_review_schedule(
    current_user: User = Depends(get_current_user)
):
    review_service = get_review_service()
    count = review_service.initialize_review_schedule(current_user.id)
    return {
        "success": True,
        "data": {
            "initialized": count,
            "message": f"已为 {count} 道错题设置复习计划"
        }
    }

@router.delete("/wrong/{question_id}", status_code=204)
def delete_wrong_question(
    question_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    question = db.query(WrongQuestion).filter(
        and_(WrongQuestion.id == question_id, WrongQuestion.user_id == current_user.id)
    ).first()
    if not question:
        raise HTTPException(status_code=404, detail="Question not found")
    
    db.delete(question)
    db.commit()
    return None

@router.get("/resources")
def get_learning_resources(
    subject: Optional[str] = None,
    resource_type: Optional[str] = None,
    difficulty: Optional[str] = None,
    search: Optional[str] = Query(default=None, max_length=100),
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
    
    total = query.count()
    resources = query.order_by(LearningResource.created_at.desc()).offset((page - 1) * limit).limit(limit).all()
    
    return {
        "success": True,
        "data": {
            "resources": [r.to_dict() for r in resources],
            "total": total,
            "page": page,
            "limit": limit
        }
    }

@router.post("/ai-solve")
def ai_solve_question(
    request: AISolveRequest,
    current_user: User = Depends(get_current_user)
):
    """
    AI解题功能
    """
    ai_service = get_photo_search_service()
    
    try:
        # 构建提示词
        prompt = request.question
        if request.subject:
            prompt = f"科目：{request.subject}\n\n题目：{prompt}"
        
        # 完整的提示词，明确要求Markdown格式
        full_prompt = f"""请分析以下题目，给出详细的讲解和思路引导。

{prompt}

【重要】请严格按照以下要求输出：
1. 必须使用标准的Markdown格式
2. 所有数学公式必须使用LaTeX语法，用$包裹行内公式，用$$包裹块级公式
3. 包含以下五个部分，不要省略：

## 思路
分步骤引导学生思考题目的解题方向，说明每一步的目的。

## 步骤
给出完整、详细的解题过程，包括计算、推理等。

## 公式
单独列出本题中涉及的核心数学、物理或化学公式。

## 答案
明确给出最终答案。

## 易错点
总结本题涉及的易错点和注意事项。"""
        
        # 调用AI服务解题
        solution = ai_service.chat(full_prompt)
        
        # 尝试从AI回复中提取最终答案
        correct_answer = None
        import re
        # 查找## 答案 或类似标记
        answer_match = re.search(r'##\s*答案[:：]?\s*(.*?)(?=\n##|$)', solution, re.DOTALL)
        if not answer_match:
            answer_match = re.search(r'【答案】[:：]?\s*(.*?)(?=\n|【|$)', solution)
        if answer_match:
            correct_answer = answer_match.group(1).strip()
        
        return {
            "success": True,
            "data": {
                "solution": solution,
                "correct_answer": correct_answer
            }
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI解题失败: {str(e)}")



class PhotoDraft(BaseModel):
    text: QuestionText
    analysis: LongText = ""


@router.post("/photos", status_code=201)
def save_photo(draft: PhotoDraft, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = PhotoSearchRecord(user_id=user.id, question_text=draft.text, analysis=draft.analysis)
    db.add(row)
    db.flush()
    records = db.query(PhotoSearchRecord).filter_by(user_id=user.id)
    for old in records.order_by(PhotoSearchRecord.id.desc()).offset(30).all():
        db.delete(old)
    db.commit()
    return {"id": row.id}


@router.get("/photos")
def photo_history(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(PhotoSearchRecord).filter_by(user_id=user.id).order_by(PhotoSearchRecord.id.desc()).limit(30)
    return {"data": [
        {"id": row.id, "text": row.question_text, "time": row.created_at.isoformat() + "Z",
         "questionId": row.question_id, "data": {"ocr_text": row.question_text, "ai_analysis": row.analysis}}
        for row in rows
    ]}


@router.put("/photos/{record_id}/wrong/{question_id}")
def link_photo(record_id: int, question_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = db.query(PhotoSearchRecord).filter_by(user_id=user.id, id=record_id).first()
    question = db.query(WrongQuestion).filter_by(user_id=user.id, id=question_id).first()
    if not row or not question:
        raise HTTPException(404, "未找到搜题记录或错题")
    row.question_id = question.id
    row.question_text = question.question_text
    db.commit()
    return {"success": True}
