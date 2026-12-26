"""后台管理：Jinja2 服务端渲染 + Cookie 会话 + CSRF 防护"""

import secrets
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from jose import JWTError, jwt
from sqlalchemy import func
from sqlalchemy.orm import Session

from routers.auth import ALGORITHM, SECRET_KEY, create_access_token, verify_password
from routers.uploads import IMAGE_DIR, THUMB_DIR
from models.health import AIConversation, HealthRecord
from models.question import LearningResource, WrongQuestion
from models.upload import UploadedFile
from models.user import User
from database import get_db
from utils.time_utils import local_day_bounds_utc

router = APIRouter()
PROJECT_ROOT = Path(__file__).resolve().parents[1]
templates = Jinja2Templates(directory=str(PROJECT_ROOT / "templates"))

COOKIE_NAME = "admin_token"
CSRF_COOKIE = "admin_csrf"
SESSION_HOURS = 8

SUBJECTS = ["语文", "数学", "英语", "物理", "化学", "生物", "历史", "地理", "政治"]
RESOURCE_TYPES = ["video", "article", "exercise", "document"]
DIFFICULTIES = ["easy", "medium", "hard"]


# ---------------------------------------------------------------- 认证
def _decode_admin(request: Request, db: Session) -> Optional[User]:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        return None
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username = payload.get("sub")
        role = payload.get("role")
    except JWTError:
        return None
    if not username or role != "admin":
        return None
    return db.query(User).filter(User.username == username, User.role == "admin").first()


def require_admin_page(request: Request, db: Session = Depends(get_db)) -> User:
    user = _decode_admin(request, db)
    if not user:
        if request.method not in ("GET", "HEAD"):
            raise HTTPException(status_code=401, detail="请先登录管理后台")
        raise HTTPException(status_code=307, headers={"Location": "/admin/login"})
    return user


def _verify_csrf(request: Request, csrf: str = Form("")) -> None:
    expected = request.cookies.get(CSRF_COOKIE)
    if not expected or not csrf or not secrets.compare_digest(csrf, expected):
        raise HTTPException(status_code=403, detail="CSRF 校验失败，请刷新页面重试")


def _ctx(request: Request, admin: User, active: str, **kwargs) -> dict:
    return {
        "request": request,
        "admin": admin,
        "active": active,
        "csrf": request.cookies.get(CSRF_COOKIE, ""),
        **kwargs,
    }


def _paginate(total: int, page: int, limit: int) -> dict:
    pages = max(1, (total + limit - 1) // limit)
    return {
        "page": page,
        "limit": limit,
        "total": total,
        "pages": pages,
        "has_prev": page > 1,
        "has_next": page < pages,
    }


# ---------------------------------------------------------------- 登录
@router.get("/login", response_class=HTMLResponse)
def login_page(request: Request, db: Session = Depends(get_db)):
    if _decode_admin(request, db):
        return RedirectResponse("/admin", status_code=303)
    return templates.TemplateResponse(request, "admin/login.html", {"request": request, "error": None})


@router.post("/login", response_class=HTMLResponse)
def login_submit(
    request: Request,
    username: str = Form(...),
    password: str = Form(...),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.username == username).first()
    if not user or not verify_password(password, user.password_hash) or user.role != "admin":
        return templates.TemplateResponse(
            request,
            "admin/login.html",
            {"request": request, "error": "账号或密码错误，或该账号不是管理员"},
            status_code=401,
        )

    token = create_access_token(
        data={"sub": user.username, "role": "admin"},
        expires_delta=timedelta(hours=SESSION_HOURS),
    )
    response = RedirectResponse("/admin", status_code=303)
    response.set_cookie(COOKIE_NAME, token, httponly=True, samesite="lax", max_age=SESSION_HOURS * 3600)
    response.set_cookie(CSRF_COOKIE, secrets.token_hex(16), httponly=True, samesite="lax", max_age=SESSION_HOURS * 3600)
    return response


@router.post("/logout")
def logout(request: Request, csrf: str = Form("")):
    _verify_csrf(request, csrf)
    response = RedirectResponse("/admin/login", status_code=303)
    response.delete_cookie(COOKIE_NAME)
    response.delete_cookie(CSRF_COOKIE)
    return response


# ---------------------------------------------------------------- 数据看板
@router.get("", response_class=HTMLResponse)
@router.get("/", response_class=HTMLResponse)
def dashboard(request: Request, admin: User = Depends(require_admin_page), db: Session = Depends(get_db)):
    today_start, _ = local_day_bounds_utc()
    counts = {
        "users": db.query(func.count(User.id)).scalar() or 0,
        "users_today": db.query(func.count(User.id)).filter(User.created_at >= today_start).scalar() or 0,
        "wrong": db.query(func.count(WrongQuestion.id)).scalar() or 0,
        "resources": db.query(func.count(LearningResource.id)).scalar() or 0,
        "uploads": db.query(func.count(UploadedFile.id)).scalar() or 0,
        "conversations": db.query(func.count(AIConversation.id)).scalar() or 0,
        "health": db.query(func.count(HealthRecord.id)).scalar() or 0,
    }

    # 近 7 天新增用户
    day_start, _ = local_day_bounds_utc()
    labels, values = [], []
    for offset in range(6, -1, -1):
        start = day_start - timedelta(days=offset)
        end = start + timedelta(days=1)
        labels.append(start.strftime("%m-%d"))
        values.append(
            db.query(func.count(User.id)).filter(User.created_at >= start, User.created_at < end).scalar() or 0
        )

    subject_rows = (
        db.query(WrongQuestion.subject, func.count(WrongQuestion.id))
        .filter(WrongQuestion.subject.isnot(None))
        .group_by(WrongQuestion.subject)
        .order_by(func.count(WrongQuestion.id).desc())
        .all()
    )

    recent_users = db.query(User).order_by(User.created_at.desc()).limit(6).all()

    return templates.TemplateResponse(
        request,
        "admin/dashboard.html",
        _ctx(
            request,
            admin,
            "dashboard",
            counts=counts,
            chart_labels=labels,
            chart_values=values,
            subject_labels=[row[0] for row in subject_rows],
            subject_values=[row[1] for row in subject_rows],
            recent_users=recent_users,
        ),
    )


# ---------------------------------------------------------------- 用户管理
@router.get("/users", response_class=HTMLResponse)
def users_page(
    request: Request,
    page: int = Query(1, ge=1),
    q: str = Query(""),
    sort: str = Query("id"),
    order: str = Query("desc"),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    query = db.query(User)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(User.username.ilike(like) | User.email.ilike(like) | User.nickname.ilike(like))

    sort_map = {"id": User.id, "username": User.username, "role": User.role, "created_at": User.created_at}
    column = sort_map.get(sort, User.id)
    query = query.order_by(column.asc() if order == "asc" else column.desc())

    total = query.count()
    pager = _paginate(total, page, 10)
    users = query.offset((page - 1) * 10).limit(10).all()

    rows = []
    for u in users:
        rows.append({
            "user": u,
            "wrong_count": db.query(func.count(WrongQuestion.id)).filter(WrongQuestion.user_id == u.id).scalar() or 0,
            "conv_count": db.query(func.count(AIConversation.id)).filter(AIConversation.user_id == u.id).scalar() or 0,
            "upload_count": db.query(func.count(UploadedFile.id)).filter(UploadedFile.user_id == u.id).scalar() or 0,
        })

    return templates.TemplateResponse(
        request,
        "admin/users.html",
        _ctx(request, admin, "users", rows=rows, pager=pager, q=q, sort=sort, order=order,
             query_base=urlencode({"q": q, "sort": sort, "order": order})),
    )


@router.post("/users/{user_id}/role")
def toggle_user_role(
    user_id: int,
    request: Request,
    csrf: str = Form(""),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    _verify_csrf(request, csrf)
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="不能修改自己的角色")
    user.role = "user" if user.role == "admin" else "admin"
    db.commit()
    return RedirectResponse("/admin/users", status_code=303)


@router.post("/users/{user_id}/delete")
def delete_user(
    user_id: int,
    request: Request,
    csrf: str = Form(""),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    _verify_csrf(request, csrf)
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="不能删除自己的账号")
    db.delete(user)
    db.commit()
    return RedirectResponse("/admin/users", status_code=303)


# ---------------------------------------------------------------- 资源管理
@router.get("/resources", response_class=HTMLResponse)
def resources_page(
    request: Request,
    page: int = Query(1, ge=1),
    q: str = Query(""),
    subject: str = Query(""),
    sort: str = Query("id"),
    order: str = Query("desc"),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    query = db.query(LearningResource)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(LearningResource.title.ilike(like) | LearningResource.description.ilike(like))
    if subject:
        query = query.filter(LearningResource.subject == subject)

    sort_map = {
        "id": LearningResource.id,
        "title": LearningResource.title,
        "view_count": LearningResource.view_count,
        "created_at": LearningResource.created_at,
    }
    column = sort_map.get(sort, LearningResource.id)
    query = query.order_by(column.asc() if order == "asc" else column.desc())

    total = query.count()
    pager = _paginate(total, page, 10)
    resources = query.offset((page - 1) * 10).limit(10).all()

    return templates.TemplateResponse(
        request,
        "admin/resources.html",
        _ctx(request, admin, "resources", resources=resources, pager=pager, q=q, subject=subject,
             sort=sort, order=order, subjects=SUBJECTS,
             query_base=urlencode({"q": q, "subject": subject, "sort": sort, "order": order})),
    )


@router.get("/resources/new", response_class=HTMLResponse)
def resource_new(request: Request, admin: User = Depends(require_admin_page)):
    return templates.TemplateResponse(
        request,
        "admin/resource_form.html",
        _ctx(request, admin, "resources", resource=None, subjects=SUBJECTS,
             types=RESOURCE_TYPES, difficulties=DIFFICULTIES),
    )


@router.get("/resources/{resource_id}/edit", response_class=HTMLResponse)
def resource_edit(resource_id: int, request: Request, admin: User = Depends(require_admin_page),
                  db: Session = Depends(get_db)):
    resource = db.query(LearningResource).filter(LearningResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="资源不存在")
    return templates.TemplateResponse(
        request,
        "admin/resource_form.html",
        _ctx(request, admin, "resources", resource=resource, subjects=SUBJECTS,
             types=RESOURCE_TYPES, difficulties=DIFFICULTIES),
    )


def _resource_payload(title, resource_type, subject, difficulty, description, content_url, content) -> dict:

    return {
        "title": title.strip(),
        "resource_type": resource_type,
        "subject": subject or None,
        "difficulty": difficulty,
        "description": (description or "")[:2000],
        "content_url": (content_url or "")[:500],
        "content": content or "",
    }


def _resource_error(request, admin, payload, resource_id=None):
    if not payload["title"]:
        message = "标题不能为空"
    elif len(payload["title"]) > 200:
        message = "标题不能超过 200 个字符"
    elif payload["resource_type"] not in RESOURCE_TYPES or payload["difficulty"] not in DIFFICULTIES:
        message = "请选择有效的资源类型和难度"
    else:
        return None
    return templates.TemplateResponse(
        request, "admin/resource_form.html",
        _ctx(request, admin, "resources", resource=dict(payload, id=resource_id),
             error=message, subjects=SUBJECTS, types=RESOURCE_TYPES, difficulties=DIFFICULTIES),
        status_code=400,
    )


@router.post("/resources")
def resource_create(
    request: Request,
    title: str = Form(""),
    resource_type: str = Form(""),
    subject: str = Form(""),
    difficulty: str = Form("medium"),
    description: str = Form(""),
    content_url: str = Form(""),
    content: str = Form(""),
    csrf: str = Form(""),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    _verify_csrf(request, csrf)
    payload = _resource_payload(title, resource_type, subject, difficulty, description, content_url, content)
    if error := _resource_error(request, admin, payload):
        return error
    db.add(LearningResource(**payload))
    db.commit()
    return RedirectResponse("/admin/resources", status_code=303)


@router.post("/resources/{resource_id}")
def resource_update(
    resource_id: int,
    request: Request,
    title: str = Form(""),
    resource_type: str = Form(""),
    subject: str = Form(""),
    difficulty: str = Form("medium"),
    description: str = Form(""),
    content_url: str = Form(""),
    content: str = Form(""),
    csrf: str = Form(""),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    _verify_csrf(request, csrf)
    resource = db.query(LearningResource).filter(LearningResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="资源不存在")
    payload = _resource_payload(title, resource_type, subject, difficulty, description, content_url, content)
    if error := _resource_error(request, admin, payload, resource_id):
        return error
    for key, value in payload.items():
        setattr(resource, key, value)
    db.commit()
    return RedirectResponse("/admin/resources", status_code=303)


@router.post("/resources/{resource_id}/delete")
def resource_delete(
    resource_id: int,
    request: Request,
    csrf: str = Form(""),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    _verify_csrf(request, csrf)
    resource = db.query(LearningResource).filter(LearningResource.id == resource_id).first()
    if not resource:
        raise HTTPException(status_code=404, detail="资源不存在")
    db.delete(resource)
    db.commit()
    return RedirectResponse("/admin/resources", status_code=303)


# ---------------------------------------------------------------- 上传管理
@router.get("/uploads", response_class=HTMLResponse)
def uploads_page(
    request: Request,
    page: int = Query(1, ge=1),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    query = db.query(UploadedFile).order_by(UploadedFile.created_at.desc())
    total = query.count()
    pager = _paginate(total, page, 12)
    files = query.offset((page - 1) * 12).limit(12).all()

    rows = []
    for f in files:
        owner = db.query(User).filter(User.id == f.user_id).first()
        rows.append({"file": f, "owner": owner.username if owner else "已注销"})

    return templates.TemplateResponse(
        request,
        "admin/uploads.html",
        _ctx(request, admin, "uploads", rows=rows, pager=pager, query_base=""),
    )


@router.post("/uploads/{file_id}/delete")
def upload_delete(
    file_id: int,
    request: Request,
    csrf: str = Form(""),
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
):
    _verify_csrf(request, csrf)
    record = db.query(UploadedFile).filter(UploadedFile.id == file_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="文件不存在")
    (IMAGE_DIR / record.stored_name).unlink(missing_ok=True)
    if record.thumbnail_url:
        (THUMB_DIR / Path(record.thumbnail_url).name).unlink(missing_ok=True)
    db.delete(record)
    db.commit()
    return RedirectResponse("/admin/uploads", status_code=303)
