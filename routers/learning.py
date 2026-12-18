from datetime import datetime, date, timedelta
from typing import Annotated, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator
from sqlalchemy import func, and_
from sqlalchemy.orm import Session

from database import get_db
from models.learning import LearningStat, LearningGoal
from models.question import WrongQuestion
from models.user import User
from routers.auth import get_current_user
from services import get_deepseek_service
from utils.time_utils import local_day_bounds_utc_for

router = APIRouter()

GoalTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


def _clean_description(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    value = value.strip()
    return value or None


def _calc_streak(db: Session, user_id: int, today: date) -> int:
    """连续学习天数：今天没学就从昨天往前算，避免一整天归零"""
    def has_day(day):
        return db.query(LearningStat.id).filter(
            and_(LearningStat.user_id == user_id, LearningStat.study_date == day)
        ).first() is not None

    cursor = today if has_day(today) else today - timedelta(days=1)
    days = 0
    while days < 3650 and has_day(cursor):
        days += 1
        cursor -= timedelta(days=1)
    return days

class LearningStatCreate(BaseModel):
    study_minutes: int = Field(ge=0, le=1440, description="学习分钟数，0-1440")
    questions_attempted: int = Field(default=0, ge=0, le=2000)
    questions_correct: int = Field(default=0, ge=0, le=2000)

    @model_validator(mode="after")
    def check_answer_counts(self):
        if self.questions_correct > self.questions_attempted:
            raise ValueError("答对数不能大于做题数")
        return self


class LearningGoalCreate(BaseModel):
    title: GoalTitle
    description: Optional[str] = Field(default=None, max_length=2000)
    target_date: Optional[date] = None

    @field_validator("description")
    @classmethod
    def clean_description(cls, value):
        return _clean_description(value)


class LearningGoalUpdate(BaseModel):
    title: Optional[GoalTitle] = None
    description: Optional[str] = Field(default=None, max_length=2000)
    target_date: Optional[date] = None
    is_completed: Optional[bool] = None
    progress: Optional[int] = Field(default=None, ge=0, le=100)

    @field_validator("description")
    @classmethod
    def clean_description(cls, value):
        return _clean_description(value)

    @model_validator(mode="after")
    def reject_null_required_fields(self):
        # 非空列的字段被显式传 null 时直接 422，避免数据库约束报错变成 500
        labels = {"title": "目标标题", "is_completed": "完成状态", "progress": "完成进度"}
        for field in ("title", "is_completed", "progress"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{labels[field]}不能为空")
        return self

@router.get("/stats/daily")
async def get_daily_stats(
    days: int = Query(default=7, ge=1, le=30),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """近 N 天学习时长/题量，用于前端图表"""
    today = date.today()
    start_day = today - timedelta(days=days - 1)

    rows = db.query(LearningStat).filter(
        and_(
            LearningStat.user_id == current_user.id,
            LearningStat.study_date >= start_day,
            LearningStat.study_date <= today
        )
    ).all()
    by_day = {row.study_date: row for row in rows}

    series = []
    for offset in range(days):
        day = start_day + timedelta(days=offset)
        stat = by_day.get(day)
        series.append({
            "date": day.strftime("%Y-%m-%d"),
            "label": day.strftime("%m-%d"),
            "study_minutes": stat.study_minutes if stat else 0,
            "questions": stat.questions_attempted if stat else 0,
        })

    return {
        "success": True,
        "data": {
            "days": series,
            "total_minutes": sum(item["study_minutes"] for item in series),
            "total_questions": sum(item["questions"] for item in series),
        }
    }


@router.get("/stats/{user_id}")
async def get_learning_stats(
    user_id: int,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.id != user_id:
        raise HTTPException(status_code=403, detail="Not authorized")
    
    query = db.query(LearningStat).filter(LearningStat.user_id == user_id)
    if start_date:
        query = query.filter(LearningStat.study_date >= start_date)
    if end_date:
        query = query.filter(LearningStat.study_date <= end_date)
    
    stats = query.order_by(LearningStat.study_date.desc()).all()
    
    total_minutes = sum(s.study_minutes for s in stats)
    total_questions = sum(s.questions_attempted for s in stats)
    total_correct = sum(s.questions_correct for s in stats)
    
    first_date = db.query(func.min(LearningStat.study_date)).filter(
        LearningStat.user_id == user_id
    ).scalar()
    
    consecutive_days = _calc_streak(db, user_id, date.today())
    
    return {
        "success": True,
        "data": {
            "stats": [s.to_dict() for s in stats],
            "totalStudyMinutes": total_minutes,
            "totalQuestions": total_questions,
            "consecutiveDays": consecutive_days,
            "accuracy": round(total_correct / total_questions * 100, 1) if total_questions > 0 else 0
        }
    }

@router.post("/stats")
async def create_learning_stat(
    stat: LearningStatCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    today = date.today()
    existing_stat = db.query(LearningStat).filter(
        and_(
            LearningStat.user_id == current_user.id,
            LearningStat.study_date == today
        )
    ).first()
    
    if existing_stat:
        existing_stat.study_minutes += stat.study_minutes
        existing_stat.questions_attempted += stat.questions_attempted
        existing_stat.questions_correct += stat.questions_correct
    else:
        new_stat = LearningStat(
            user_id=current_user.id,
            study_date=today,
            study_minutes=stat.study_minutes,
            questions_attempted=stat.questions_attempted,
            questions_correct=stat.questions_correct
        )
        db.add(new_stat)
    
    db.commit()
    return {"success": True, "message": "Learning stat recorded"}

@router.get("/goals")
async def get_learning_goals(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    goals = db.query(LearningGoal).filter(
        LearningGoal.user_id == current_user.id
    ).order_by(LearningGoal.created_at.desc()).all()
    return {"success": True, "data": [g.to_dict() for g in goals]}

@router.post("/goals", status_code=201)
async def create_learning_goal(
    goal: LearningGoalCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    new_goal = LearningGoal(
        user_id=current_user.id,
        title=goal.title,
        description=goal.description,
        target_date=goal.target_date
    )
    db.add(new_goal)
    db.commit()
    db.refresh(new_goal)
    return {"success": True, "data": new_goal.to_dict()}

@router.put("/goals/{goal_id}")
async def update_learning_goal(
    goal_id: int,
    goal_update: LearningGoalUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    goal = db.query(LearningGoal).filter(
        and_(LearningGoal.id == goal_id, LearningGoal.user_id == current_user.id)
    ).first()
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")
    
    update_data = goal_update.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(goal, field, value)
    
    db.commit()
    db.refresh(goal)
    return {"success": True, "data": goal.to_dict()}

@router.delete("/goals/{goal_id}", status_code=204)
async def delete_learning_goal(
    goal_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    goal = db.query(LearningGoal).filter(
        and_(LearningGoal.id == goal_id, LearningGoal.user_id == current_user.id)
    ).first()
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")
    
    db.delete(goal)
    db.commit()
    return None

@router.get("/stats")
async def get_dashboard_stats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    current_user_id = current_user.id
    today = date.today()

    today_stat = db.query(LearningStat).filter(
        and_(
            LearningStat.user_id == current_user_id,
            LearningStat.study_date == today
        )
    ).first()

    study_time = today_stat.study_minutes if today_stat else 0
    completed_questions = today_stat.questions_attempted if today_stat else 0
    streak_days = _calc_streak(db, current_user_id, today)

    from models.question import WrongQuestion
    wrong_count = db.query(func.count(WrongQuestion.id)).filter(
        WrongQuestion.user_id == current_user_id
    ).scalar() or 0

    goal_count = db.query(func.count(LearningGoal.id)).filter(
        LearningGoal.user_id == current_user_id
    ).scalar() or 0

    accuracy = 0
    if today_stat and today_stat.questions_attempted:
        accuracy = round(today_stat.questions_correct / today_stat.questions_attempted * 100, 1)

    return {
        "success": True,
        # 首页/统计页使用的字段
        "data": {
            "totalStudyMinutes": study_time,
            "totalQuestions": completed_questions,
            "consecutiveDays": streak_days,
            "accuracy": accuracy,
            "wrongQuestions": wrong_count,
            "goals": goal_count
        },
        # 兼容旧字段
        "study_time": study_time,
        "completed_questions": completed_questions,
        "streak_days": streak_days,
        "wrong_questions": wrong_count,
        "goals": goal_count
    }


class GoalPlanRequest(BaseModel):
    goal_title: GoalTitle
    goal_description: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("goal_description")
    @classmethod
    def clean_goal_description(cls, value):
        return _clean_description(value)


@router.post("/goals/plan")
async def plan_learning_goal(
    request: GoalPlanRequest,
    current_user: User = Depends(get_current_user)
):
    """
    基于学习目标标题，由AI帮忙规划学习目标
    """
    ai_service = get_deepseek_service()
    
    prompt = f"""请帮助用户规划一个学习目标。

目标标题：{request.goal_title}
{request.goal_description and f'目标描述：{request.goal_description}' or ''}

请为这个学习目标提供一个清晰、可执行的规划建议，包括：
1. 目标的合理分解（将大目标拆解成小步骤）
2. 建议的完成时间安排
3. 关键的注意事项和学习方法
4. 如何检查和衡量学习效果

请用简洁、友好、实用的语言回答，适合中小学生使用。
格式使用Markdown，便于阅读。"""
    
    ai_response = ai_service.chat(prompt)
    
    return {
        "success": True,
        "data": {
            "plan": ai_response
        }
    }


def _build_learning_report_data(db: Session, user_id: int, days: int = 7) -> dict:
    """基于学习统计、错题本与学习目标聚合生成真实学习周报数据。"""
    today = date.today()
    start_day = today - timedelta(days=days - 1)

    rows = db.query(LearningStat).filter(
        and_(
            LearningStat.user_id == user_id,
            LearningStat.study_date >= start_day,
            LearningStat.study_date <= today,
        )
    ).all()
    by_day = {row.study_date: row for row in rows}

    series = []
    for offset in range(days):
        day = start_day + timedelta(days=offset)
        stat = by_day.get(day)
        attempted = stat.questions_attempted if stat else 0
        correct = stat.questions_correct if stat else 0
        series.append({
            "date": day.isoformat(),
            "label": day.strftime("%m-%d"),
            "study_minutes": stat.study_minutes if stat else 0,
            "questions": attempted,
            "correct": correct,
            "accuracy": round(correct / attempted * 100, 1) if attempted else 0,
        })

    total_minutes = sum(item["study_minutes"] for item in series)
    total_questions = sum(item["questions"] for item in series)
    total_correct = sum(item["correct"] for item in series)
    accuracy = round(total_correct / total_questions * 100, 1) if total_questions else 0
    study_days = sum(1 for item in series if item["study_minutes"] > 0 or item["questions"] > 0)
    streak = _calc_streak(db, user_id, today)

    goals = (
        db.query(LearningGoal)
        .filter(LearningGoal.user_id == user_id)
        .order_by(LearningGoal.created_at.desc())
        .all()
    )
    goal_items = [
        {
            "id": goal.id,
            "title": goal.title,
            "progress": goal.progress,
            "is_completed": bool(goal.is_completed),
            "target_date": goal.target_date.isoformat() if goal.target_date else None,
        }
        for goal in goals
    ]
    avg_progress = round(sum(goal.progress for goal in goals) / len(goals)) if goals else 0

    wrong_total = db.query(func.count(WrongQuestion.id)).filter(
        WrongQuestion.user_id == user_id
    ).scalar() or 0
    wrong_mastered = db.query(func.count(WrongQuestion.id)).filter(
        and_(WrongQuestion.user_id == user_id, WrongQuestion.is_mastered == 1)
    ).scalar() or 0
    mastery_distribution = {
        str(level): db.query(func.count(WrongQuestion.id)).filter(
            and_(WrongQuestion.user_id == user_id, WrongQuestion.mastery_level == level)
        ).scalar() or 0
        for level in range(5)
    }

    weak_rows = (
        db.query(WrongQuestion.subject, func.count(WrongQuestion.id))
        .filter(
            and_(
                WrongQuestion.user_id == user_id,
                WrongQuestion.is_mastered == 0,
                WrongQuestion.subject.isnot(None),
                WrongQuestion.subject != "",
            )
        )
        .group_by(WrongQuestion.subject)
        .order_by(func.count(WrongQuestion.id).desc())
        .limit(3)
        .all()
    )
    weak_subjects = [{"subject": row[0], "count": row[1]} for row in weak_rows]

    period_start_utc, _ = local_day_bounds_utc_for(-(days - 1))
    reviewed_in_period = db.query(func.count(WrongQuestion.id)).filter(
        and_(
            WrongQuestion.user_id == user_id,
            WrongQuestion.last_review_date.isnot(None),
            WrongQuestion.last_review_date >= period_start_utc,
        )
    ).scalar() or 0

    suggestions = []
    if total_minutes == 0 and total_questions == 0:
        suggestions.append("本周还没有学习记录，先在「学习统计」记录今天的学习，或完成一次错题复习吧。")
    else:
        if study_days >= max(1, days - 2):
            suggestions.append(f"近 {days} 天中有 {study_days} 天保持学习，节奏稳定，继续保持。")
        else:
            suggestions.append(f"近 {days} 天中有 {study_days} 天学习记录，可以适当提高学习频率。")
        if total_questions > 0:
            if accuracy >= 85:
                suggestions.append(f"本周做题正确率 {accuracy}%，掌握情况良好。")
            elif accuracy >= 60:
                suggestions.append(f"本周做题正确率 {accuracy}%，建议回顾错题解析巩固薄弱点。")
            else:
                suggestions.append(f"本周做题正确率 {accuracy}%，建议先回到错题本完成今日复习。")
    if weak_subjects:
        names = "、".join(item["subject"] for item in weak_subjects)
        suggestions.append(f"未掌握错题集中在 {names}，建议优先安排复习。")
    if goals:
        unfinished = [goal for goal in goals if not goal.is_completed]
        if unfinished:
            suggestions.append(f"还有 {len(unfinished)} 个学习目标未完成，可在「学习目标」中更新进度。")
        else:
            suggestions.append("所有学习目标均已完成，可以设定新的学习目标。")
    elif wrong_total == 0:
        suggestions.append("错题本还是空的，可以在做题后手动录题或拍照搜题收录错题。")

    return {
        "period": {
            "days": days,
            "start_date": start_day.isoformat(),
            "end_date": today.isoformat(),
        },
        "summary": {
            "total_minutes": total_minutes,
            "total_questions": total_questions,
            "total_correct": total_correct,
            "accuracy": accuracy,
            "consecutive_days": streak,
            "study_days": study_days,
            "reviewed_questions": reviewed_in_period,
        },
        "days": series,
        "goals": {
            "total": len(goals),
            "completed": sum(1 for goal in goals if goal.is_completed),
            "average_progress": avg_progress,
            "items": goal_items,
        },
        "wrong_questions": {
            "total": wrong_total,
            "mastered": wrong_mastered,
            "mastered_rate": round(wrong_mastered / wrong_total * 100, 1) if wrong_total else 0,
            "mastery_distribution": mastery_distribution,
        },
        "weak_subjects": weak_subjects,
        "suggestions": suggestions,
        "generated_at": datetime.utcnow().isoformat(),
    }


def _template_learning_report(data: dict) -> str:
    """AI 不可用时的结构化兜底报告，全部数据来自真实聚合结果。"""
    summary = data["summary"]
    period = data["period"]
    lines = [
        f"# 学情分析报告（{period['start_date']} ~ {period['end_date']}）",
        "",
        "## 学习概况",
        f"- 学习总时长：{summary['total_minutes']} 分钟，共 {summary['study_days']} 天有学习记录",
        f"- 完成题目：{summary['total_questions']} 道，答对 {summary['total_correct']} 道，正确率 {summary['accuracy']}%",
        f"- 连续学习：{summary['consecutive_days']} 天；期间完成错题复习 {summary['reviewed_questions']} 道",
        f"- 错题本：共 {data['wrong_questions']['total']} 道，已掌握 {data['wrong_questions']['mastered']} 道（{data['wrong_questions']['mastered_rate']}%）",
        "",
        "## 学习建议",
    ]
    lines.extend(f"- {item}" for item in data["suggestions"])
    lines.extend(["", "## 目标进度"])
    if data["goals"]["items"]:
        for goal in data["goals"]["items"]:
            status = "已完成" if goal["is_completed"] else f"进度 {goal['progress']}%"
            lines.append(f"- {goal['title']}：{status}")
    else:
        lines.append("- 暂无学习目标")
    return "\n".join(lines)


@router.get("/weekly-report")
async def get_weekly_report(
    days: int = Query(default=7, ge=1, le=30),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """学习周报：近 N 天真实学习数据聚合（统计、目标、错题、建议）"""
    data = _build_learning_report_data(db, current_user.id, days)
    return {"success": True, "data": data}


@router.post("/report/generate")
async def generate_learning_report(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    生成学情报告：使用数据库中的真实学习数据，AI 不可用时降级为模板化报告
    """
    data = _build_learning_report_data(db, current_user.id, 7)
    summary = data["summary"]
    weak_text = "、".join(
        f"{item['subject']}（{item['count']} 道）" for item in data["weak_subjects"]
    ) or "暂无"
    goal_text = "；".join(
        f"{goal['title']}（{'已完成' if goal['is_completed'] else str(goal['progress']) + '%'}）"
        for goal in data["goals"]["items"]
    ) or "暂无"

    prompt = f"""请为学生生成一份基于真实学习数据的学情分析报告。

近 {data['period']['days']} 天学习数据：
- 学习总时长：{summary['total_minutes']} 分钟（有记录天数 {summary['study_days']} 天）
- 完成题目数：{summary['total_questions']} 道，答对 {summary['total_correct']} 道，正确率 {summary['accuracy']}%
- 连续学习天数：{summary['consecutive_days']} 天
- 期间完成错题复习：{summary['reviewed_questions']} 道
- 错题本情况：共 {data['wrong_questions']['total']} 道，已掌握 {data['wrong_questions']['mastered']} 道（掌握率 {data['wrong_questions']['mastered_rate']}%）
- 薄弱学科（未掌握错题较多）：{weak_text}
- 学习目标：{goal_text}

请生成一份结构清晰、内容详实的学情报告，包含以下部分：
1. 学习概况总结
2. 优势分析
3. 不足与改进建议
4. 具体学习计划
5. 鼓励与期望

请用Markdown格式输出，语言要积极、鼓励性，适合中小学生阅读；不要编造上述数据中没有的学习时长、题目数量或学科；整体控制在 500 字以内。"""

    try:
        ai_response = (get_deepseek_service().chat(prompt) or "").strip()
    except Exception:
        ai_response = ""
    # AI 返回空内容（如推理模型 token 用尽）同样降级为真实数据模板报告
    source = "ai" if ai_response else "template"
    if not ai_response:
        ai_response = _template_learning_report(data)

    return {
        "success": True,
        "data": {
            "report": ai_response,
            "source": source,
            "summary": summary,
            "generated_at": datetime.utcnow().isoformat()
        }
    }
