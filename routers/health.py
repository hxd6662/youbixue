from datetime import datetime, timedelta, timezone
from typing import Annotated, Optional, Dict, Any, List
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Form
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import and_, func
from sqlalchemy.orm import Session
import random
import base64
import json

from database import get_db
from models.health import HealthRecord
from models.user import User
from routers.auth import get_current_user
from services.health_summary_service import get_health_summary_service
from utils.time_utils import local_day_bounds_utc

router = APIRouter()

monitoring_sessions: Dict[int, Dict[str, Any]] = {}
posture_history: Dict[int, List[Dict[str, Any]]] = {}

# 库里存的是 UTC，展示时转成北京时间
_CST = timezone(timedelta(hours=8))


def _to_local_time(dt: Optional[datetime]) -> str:
    if not dt:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(_CST).strftime("%H:%M")

class HealthRecordCreate(BaseModel):
    record_time: Optional[datetime] = None
    posture_score: Optional[float] = Field(default=None, ge=0, le=100)
    fatigue_level: Optional[int] = Field(default=None, ge=0, le=5)
    eye_strain: Optional[int] = Field(default=None, ge=0, le=100)
    head_pose: Optional[str] = Field(default=None, max_length=50)
    notes: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("head_pose", "notes", mode="before")
    @classmethod
    def strip_optional_text(cls, value):
        if value is None:
            return None
        value = value.strip()
        return value or None

@router.get("/records")
async def get_health_records(
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None,
    limit: int = Query(default=100, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    query = db.query(HealthRecord).filter(HealthRecord.user_id == current_user.id)
    
    if start_date:
        query = query.filter(HealthRecord.record_time >= start_date)
    if end_date:
        query = query.filter(HealthRecord.record_time <= end_date)
    
    records = query.order_by(HealthRecord.record_time.desc()).limit(limit).all()
    return {"success": True, "data": [r.to_dict() for r in records]}

@router.post("/records")
async def create_health_record(
    record: HealthRecordCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    new_record = HealthRecord(
        user_id=current_user.id,
        record_time=record.record_time or datetime.utcnow(),
        posture_score=record.posture_score,
        fatigue_level=record.fatigue_level,
        eye_strain=record.eye_strain,
        head_pose=record.head_pose,
        notes=record.notes
    )
    db.add(new_record)
    db.commit()
    db.refresh(new_record)
    return {"success": True, "data": new_record.to_dict()}

@router.get("/report")
async def get_health_report(
    days: int = 7,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    end_date = datetime.utcnow()
    start_date = end_date - timedelta(days=days)
    
    records = db.query(HealthRecord).filter(
        and_(
            HealthRecord.user_id == current_user.id,
            HealthRecord.record_time >= start_date,
            HealthRecord.record_time <= end_date
        )
    ).all()
    
    avg_posture = None
    avg_fatigue = None
    avg_eye_strain = None
    bad_posture_count = 0
    high_fatigue_count = 0
    
    if records:
        posture_scores = [r.posture_score for r in records if r.posture_score is not None]
        fatigue_levels = [r.fatigue_level for r in records if r.fatigue_level is not None]
        eye_strains = [r.eye_strain for r in records if r.eye_strain is not None]
        
        if posture_scores:
            avg_posture = sum(posture_scores) / len(posture_scores)
            bad_posture_count = len([s for s in posture_scores if s < 60])
        
        if fatigue_levels:
            avg_fatigue = sum(fatigue_levels) / len(fatigue_levels)
            high_fatigue_count = len([f for f in fatigue_levels if f >= 3])
        
        if eye_strains:
            avg_eye_strain = sum(eye_strains) / len(eye_strains)
    
    recommendations = []
    if avg_posture and avg_posture < 70:
        recommendations.append("建议注意坐姿，每30分钟休息一下")
    if avg_fatigue and avg_fatigue >= 3:
        recommendations.append("疲劳程度较高，建议增加休息时间")
    if high_fatigue_count > len(records) * 0.3:
        recommendations.append("高频疲劳状态，建议调整学习节奏")
    
    return {
        "success": True,
        "data": {
            "period_days": days,
            "total_records": len(records),
            "average_posture_score": round(avg_posture, 1) if avg_posture else None,
            "average_fatigue_level": round(avg_fatigue, 1) if avg_fatigue else None,
            "average_eye_strain": round(avg_eye_strain, 1) if avg_eye_strain else None,
            "bad_posture_count": bad_posture_count,
            "high_fatigue_count": high_fatigue_count,
            "recommendations": recommendations
        }
    }

@router.get("/stats")
async def get_health_stats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    current_user_id = current_user.id
    start_of_day, end_of_day = local_day_bounds_utc(datetime.utcnow())

    records = db.query(HealthRecord).filter(
        and_(
            HealthRecord.user_id == current_user_id,
            HealthRecord.record_time >= start_of_day,
            HealthRecord.record_time < end_of_day
        )
    ).all()
    
    good_posture_time = 0
    bad_posture_count = 0
    history = []
    
    for record in records:
        # 前端每分钟上报一条，一条记 1 分钟；0 分也是有效数据，不能用真值判断
        if record.posture_score is not None:
            if record.posture_score >= 70:
                good_posture_time += 1
            else:
                bad_posture_count += 1

        status = "good"
        desc = "坐姿良好"
        if record.posture_score is not None and record.posture_score < 60:
            status = "danger"
            desc = "需纠正"
        elif record.posture_score is not None and record.posture_score < 70:
            status = "warning"
            desc = "需注意"

        history.append({
            "time": _to_local_time(record.record_time),
            "status": status,
            "desc": desc
        })
    
    history = history[-10:]
    history.reverse()
    
    return {
        "success": True,
        "good_posture_time": good_posture_time,
        "bad_posture_count": bad_posture_count,
        "history": history
    }

@router.get("/realtime", deprecated=True)
async def get_realtime_data(
    current_user: User = Depends(get_current_user)
):
    raise HTTPException(status_code=410, detail="该接口已停用，坐姿检测已改为前端本地识别")


@router.post("/monitor/start")
async def start_monitoring(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    current_user_id = current_user.id
    monitoring_sessions[current_user_id] = {
        "is_monitoring": True,
        "start_time": datetime.utcnow()
    }
    
    return {
        "success": True,
        "message": "监测已开始"
    }

@router.post("/monitor/stop")
async def stop_monitoring(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    current_user_id = current_user.id
    session = monitoring_sessions.get(current_user_id)
    if session:
        session["is_monitoring"] = False
        session["end_time"] = datetime.utcnow()
    
    return {
        "success": True,
        "message": "监测已停止"
    }


class PostureDetectRequest(BaseModel):
    images: List[str]
    image_type: str = "base64"


class PostureDetectURLsRequest(BaseModel):
    image_urls: List[str]


class PostureRecordRequest(BaseModel):
    """前端本地 MediaPipe 算完的坐姿结果，后端只负责落库"""
    score: float = Field(ge=0, le=100)
    status: str
    head_angle: float = Field(default=0, ge=0, le=180)
    shoulder_tilt: float = Field(default=0, ge=0, le=90)
    torso_lean: float = Field(default=0, ge=0, le=180)
    eye_distance: float = Field(default=0, ge=0, le=200)
    recommendation: str = Field(default="", max_length=500)


@router.post("/posture/record")
async def record_posture(
    request: PostureRecordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    status = request.status if request.status in ("good", "warning", "danger") else "warning"
    desc_map = {"good": "坐姿良好", "warning": "需注意", "danger": "需纠正"}

    new_record = HealthRecord(
        user_id=current_user.id,
        record_time=datetime.utcnow(),
        posture_score=request.score,
        head_pose=f"head_angle:{request.head_angle}",
        notes=json.dumps({
            "head_angle": request.head_angle,
            "shoulder_tilt": request.shoulder_tilt,
            "torso_lean": request.torso_lean,
            "eye_distance": request.eye_distance,
            "recommendation": request.recommendation
        }, ensure_ascii=False)
    )
    db.add(new_record)
    db.commit()

    return {
        "success": True,
        "data": {
            "status": status,
            "desc": desc_map[status],
            "score": request.score,
            "head_angle": request.head_angle,
            "shoulder_tilt": request.shoulder_tilt,
            "torso_lean": request.torso_lean,
            "eye_distance": request.eye_distance,
            "recommendation": request.recommendation
        }
    }


@router.post("/posture/detect", deprecated=True)
async def detect_posture(
    request: PostureDetectRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    raise HTTPException(status_code=410, detail="该接口已停用，请使用前端本地识别 + /posture/record 上报")


@router.post("/posture/detect/urls", deprecated=True)
async def detect_posture_from_urls(
    request: PostureDetectURLsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    raise HTTPException(status_code=410, detail="该接口已停用，请使用前端本地识别 + /posture/record 上报")


@router.post("/posture/detect/upload", deprecated=True)
async def detect_posture_upload(
    files: List[UploadFile] = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    raise HTTPException(status_code=410, detail="该接口已停用，请使用前端本地识别 + /posture/record 上报")


@router.get("/posture/history")
async def get_posture_history(
    limit: int = 20,
    current_user: User = Depends(get_current_user)
):
    user_id = current_user.id
    history = posture_history.get(user_id, [])
    
    return {
        "success": True,
        "data": history[-limit:]
    }


@router.get("/posture/stats")
async def get_posture_stats(
    days: int = 7,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    end_date = datetime.utcnow()
    start_date = end_date - timedelta(days=days)
    
    records = db.query(HealthRecord).filter(
        and_(
            HealthRecord.user_id == current_user.id,
            HealthRecord.record_time >= start_date,
            HealthRecord.record_time <= end_date,
            HealthRecord.posture_score.isnot(None)
        )
    ).all()
    
    if not records:
        return {
            "success": True,
            "data": {
                "total_detections": 0,
                "average_score": None,
                "good_posture_count": 0,
                "warning_posture_count": 0,
                "bad_posture_count": 0,
                "improvement_trend": "stable"
            }
        }
    
    scores = [r.posture_score for r in records if r.posture_score is not None]
    
    good_count = len([s for s in scores if s >= 70])
    warning_count = len([s for s in scores if 50 <= s < 70])
    bad_count = len([s for s in scores if s < 50])
    
    avg_score = sum(scores) / len(scores) if scores else 0
    
    if len(scores) >= 2:
        recent_avg = sum(scores[-5:]) / len(scores[-5:]) if len(scores) >= 5 else sum(scores[-2:]) / 2
        older_avg = sum(scores[:5]) / len(scores[:5]) if len(scores) > 5 else scores[0]
        
        if recent_avg > older_avg + 5:
            trend = "improving"
        elif recent_avg < older_avg - 5:
            trend = "declining"
        else:
            trend = "stable"
    else:
        trend = "stable"
    
    return {
        "success": True,
        "data": {
            "total_detections": len(records),
            "average_score": round(avg_score, 1),
            "good_posture_count": good_count,
            "warning_posture_count": warning_count,
            "bad_posture_count": bad_count,
            "improvement_trend": trend,
            "period_days": days
        }
    }


@router.get("/realtime/detect", deprecated=True)
async def get_realtime_detection(
    current_user: User = Depends(get_current_user)
):
    raise HTTPException(status_code=410, detail="该接口已停用，坐姿检测已改为前端本地识别")


@router.post("/video/start", deprecated=True)
async def start_video_monitoring(
    current_user: User = Depends(get_current_user)
):
    raise HTTPException(status_code=410, detail="该接口已停用，坐姿检测已改为前端本地识别")


@router.post("/video/stop", deprecated=True)
async def stop_video_monitoring(
    current_user: User = Depends(get_current_user)
):
    raise HTTPException(status_code=410, detail="该接口已停用，坐姿检测已改为前端本地识别")


@router.post("/video/frame", deprecated=True)
async def process_video_frame(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user)
):
    raise HTTPException(status_code=410, detail="该接口已停用，坐姿检测已改为前端本地识别")


@router.get("/video/stats", deprecated=True)
async def get_video_monitoring_stats(
    current_user: User = Depends(get_current_user)
):
    raise HTTPException(status_code=410, detail="该接口已停用，坐姿检测已改为前端本地识别")


@router.get("/video/history", deprecated=True)
async def get_video_monitoring_history(
    limit: int = 50,
    current_user: User = Depends(get_current_user)
):
    raise HTTPException(status_code=410, detail="该接口已停用，坐姿检测已改为前端本地识别")


@router.get("/weekly/summary")
async def get_weekly_summary(
    target_date: Optional[str] = Query(None, description="目标日期，格式：YYYY-MM-DD，默认为今天"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    summary_service = get_health_summary_service()
    
    target_datetime = None
    if target_date:
        try:
            target_datetime = datetime.strptime(target_date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")
    
    summary = await summary_service.get_weekly_summary(current_user.id, db, target_datetime)
    
    return {
        "success": True,
        "data": summary.to_dict()
    }


@router.get("/weekly/summaries")
async def get_all_weekly_summaries(
    limit: int = Query(10, ge=1, le=50, description="返回的记录数，默认10条，最多50条"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    summary_service = get_health_summary_service()
    
    summaries = await summary_service.get_all_weekly_summaries(current_user.id, db, limit)
    
    return {
        "success": True,
        "data": [s.to_dict() for s in summaries]
    }


@router.post("/weekly/generate")
async def generate_weekly_summary(
    target_date: Optional[str] = Form(None, description="目标日期，格式：YYYY-MM-DD，默认为今天"),
    regenerate_ai: bool = Form(False, description="是否重新生成AI分析"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    summary_service = get_health_summary_service()
    
    target_datetime = None
    if target_date:
        try:
            target_datetime = datetime.strptime(target_date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")
    
    summary = await summary_service.generate_weekly_summary(current_user.id, db, target_datetime)
    
    if regenerate_ai or not summary.ai_analysis:
        await summary_service.generate_ai_analysis(summary, db)
        db.refresh(summary)
    
    return {
        "success": True,
        "data": summary.to_dict(),
        "message": "周度汇总生成成功"
    }


@router.post("/weekly/ai-analysis")
async def generate_ai_analysis_for_summary(
    summary_id: int = Form(..., description="周度汇总ID"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    from models.health import WeeklyHealthSummary
    
    summary = db.query(WeeklyHealthSummary).filter(
        WeeklyHealthSummary.id == summary_id,
        WeeklyHealthSummary.user_id == current_user.id
    ).first()
    
    if not summary:
        raise HTTPException(status_code=404, detail="Weekly summary not found")
    
    summary_service = get_health_summary_service()
    result = await summary_service.generate_ai_analysis(summary, db)
    
    db.refresh(summary)
    
    return {
        "success": True,
        "data": summary.to_dict(),
        "ai_result": result
    }
