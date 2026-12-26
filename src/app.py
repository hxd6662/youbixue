import os
import sys
import logging
from pathlib import Path

# 添加项目根目录到 Python 路径
project_root = Path(__file__).parent.parent
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse, RedirectResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlalchemy.exc import IntegrityError

load_dotenv()

logger = logging.getLogger("youbixue")

app = FastAPI(
    title="优必学 API",
    description="基于AI可移动设备的青少年智能学习平台后端API",
    version="1.0.0"
)

# ========================================
# 统一错误响应：{success, code, message, data}
# ========================================
ERROR_CODES = {
    400: 40000,
    401: 40100,
    403: 40300,
    404: 40400,
    409: 40900,
    410: 41000,
    413: 41300,
    422: 42200,
    429: 42900,
    500: 50000,
}

# 校验错误中的字段名 -> 中文名称，便于前端直接展示可读提示
FIELD_LABELS = {
    "username": "用户名", "email": "邮箱", "password": "密码", "nickname": "昵称",
    "bio": "个人简介", "avatar": "头像", "title": "标题", "description": "说明",
    "target_date": "目标日期", "progress": "完成进度", "is_completed": "完成状态",
    "study_minutes": "学习时长", "questions_attempted": "做题数", "questions_correct": "答对数",
    "question_text": "题目内容", "correct_answer": "正确答案", "user_answer": "学生作答",
    "knowledge_point": "知识点", "subject": "学科", "difficulty": "难度", "analysis": "解析",
    "tags": "标签", "question": "题目", "question_image": "题目图片",
    "goal_title": "目标标题", "goal_description": "目标描述",
    "resource_type": "资源类型", "content_url": "资源链接", "attachment_url": "附件地址",
    "content": "正文", "knowledge_points": "知识点", "search": "搜索词",
    "record_time": "记录时间", "posture_score": "坐姿评分", "fatigue_level": "疲劳等级",
    "eye_strain": "用眼疲劳", "head_pose": "头部姿态", "notes": "备注",
    "score": "评分", "status": "状态", "head_angle": "头部角度", "shoulder_tilt": "肩部倾斜",
    "torso_lean": "躯干倾斜", "eye_distance": "眼距", "recommendation": "建议",
    "message": "消息", "session_id": "会话 ID", "topic": "知识点", "file": "文件",
    "days": "天数", "limit": "每页条数", "page": "页码", "quality": "掌握度评分",
    "sort_by": "排序字段", "order": "排序方向", "mastery_level": "掌握等级",
    "is_mastered": "掌握状态", "image_type": "图片类型", "images": "图片列表",
    "image_urls": "图片地址列表", "summary_id": "周报编号", "target_date": "目标日期",
    "text": "题目内容", "question_id": "关联错题",
}

_CN_PREFIX = ("不能", "必须", "长度", "格式")


def _translate_validation_error(error: dict) -> str:
    """把 Pydantic 默认英文校验信息翻译为可读的中文提示"""
    err_type = error.get("type", "")
    ctx = error.get("ctx") or {}
    raw = str(error.get("msg", "参数校验失败"))
    if err_type == "missing":
        return "不能为空"
    if err_type == "string_too_short":
        return f"长度不能少于 {ctx.get('min_length', 1)} 个字符"
    if err_type in ("string_too_long", "too_long"):
        return f"长度不能超过 {ctx.get('max_length')} 个字符"
    if err_type == "string_pattern_mismatch":
        return "格式不正确"
    if err_type in ("int_parsing", "int_type"):
        return "必须是整数"
    if err_type in ("float_parsing", "float_type"):
        return "必须是数字"
    if err_type in ("bool_parsing", "bool_type"):
        return "必须是布尔值"
    if err_type == "literal_error":
        expected = ctx.get("expected")
        return f"取值不合法，可选值：{expected}" if expected else "取值不合法"
    if err_type == "greater_than_equal":
        return f"不能小于 {ctx.get('ge')}"
    if err_type == "less_than_equal":
        return f"不能大于 {ctx.get('le')}"
    if err_type == "greater_than":
        return f"必须大于 {ctx.get('gt')}"
    if err_type == "less_than":
        return f"必须小于 {ctx.get('lt')}"
    if err_type in ("date_parsing", "date_from_datetime_parsing", "datetime_parsing", "datetime_from_date_parsing"):
        return "日期/时间格式不正确"
    if err_type == "value_error":
        return raw.replace("Value error, ", "").strip()
    if err_type == "list_type":
        return "必须是列表"
    if err_type == "extra_forbidden":
        return "包含不支持的字段"
    return raw


def _format_validation_message(error: dict) -> str:
    loc = [part for part in error.get("loc", []) if part not in ("body", "query", "path")]
    field = str(loc[-1]) if loc else ""
    label = FIELD_LABELS.get(field, field)
    text = _translate_validation_error(error)
    if not label:
        return text
    return f"{label}{text}" if text.startswith(_CN_PREFIX) else f"{label}：{text}"


@app.exception_handler(StarletteHTTPException)
async def unified_http_exception(request: Request, exc: StarletteHTTPException):
    # 后台管理页面依赖 3xx 重定向（登录跳转），必须原样透传
    if 300 <= exc.status_code < 400:
        return Response(status_code=exc.status_code, headers=exc.headers or {})

    detail = exc.detail
    message = detail if isinstance(detail, str) else "请求失败"
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "code": ERROR_CODES.get(exc.status_code, exc.status_code * 100),
            "message": message,
            "data": None,
        },
        headers=exc.headers,
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    raw_errors = exc.errors()
    main_message = "；".join(_format_validation_message(item) for item in raw_errors[:3]) or "参数校验失败"
    readable_errors = []
    for item in raw_errors:
        loc = [part for part in item.get("loc", []) if part not in ("body", "query", "path")]
        field = str(loc[-1]) if loc else ""
        readable_errors.append({
            "loc": list(item.get("loc", [])),
            "field": field,
            "label": FIELD_LABELS.get(field, field),
            "type": item.get("type", ""),
            "msg": _format_validation_message(item),
        })
    return JSONResponse(
        status_code=422,
        content={
            "success": False,
            "code": 42200,
            "message": main_message,
            "errors": readable_errors,
            "data": None,
        },
    )


@app.exception_handler(IntegrityError)
async def integrity_exception_handler(request: Request, exc: IntegrityError):
    """数据库唯一/非空等约束冲突统一映射为 409，避免向用户抛出 500"""
    logger.warning("Integrity error on %s %s: %s", request.method, request.url.path, exc.orig)
    return JSONResponse(
        status_code=409,
        content={
            "success": False,
            "code": 40900,
            "message": "数据冲突：提交的内容重复或缺少必要字段",
            "data": None,
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"success": False, "code": 50000, "message": "服务器内部错误，请稍后重试", "data": None},
    )

# ========================================
# CORS 配置（前端与后端同源部署，使用 Bearer Token 而非 Cookie）
# ========================================
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
    max_age=86400,
)

# ========================================
# 健康检查端点
# ========================================
@app.get("/health")
async def health_check():
    return {"status": "ok"}

# ========================================
# API 路由
# ========================================
from routers import auth, learning, questions, health, assistant, resources, ocr, ai_teachers, uploads, admin, admin_api

app.include_router(auth.router, prefix="/api/v1/auth", tags=["认证"])
app.include_router(learning.router, prefix="/api/v1/learning", tags=["学习"])
app.include_router(questions.router, prefix="/api/v1/questions", tags=["错题本"])
app.include_router(health.router, prefix="/api/v1/health", tags=["健康监测"])
app.include_router(assistant.router, prefix="/api/v1/assistant", tags=["AI助手"])
app.include_router(resources.router, prefix="/api/v1/resources", tags=["学习资源"])
app.include_router(ocr.router, prefix="/api/v1/ocr", tags=["OCR识别"])
app.include_router(ai_teachers.router, prefix="/api/v1/ai-teachers", tags=["个性化AI教师"])
app.include_router(uploads.router, prefix="/api/v1/uploads", tags=["文件上传"])
app.include_router(admin.router, prefix="/admin", tags=["后台管理"], include_in_schema=False)
app.include_router(admin_api.router, prefix="/api/v1/admin", tags=["管理员API"])

# ========================================
# SQLAdmin 管理后台（/sqladmin）
# ========================================
from src.admin_sqladmin import setup_sqladmin

setup_sqladmin(app)

# ========================================
# 前台页面（Jinja2 模板继承：base.html → bootstrap.html / v3.html）
# 必须放在 StaticFiles 挂载之前，静态资源仍由 /bootstrap 与 /v3 提供
# ========================================
from fastapi.templating import Jinja2Templates
from fastapi.responses import HTMLResponse

frontend_templates = Jinja2Templates(directory=str(project_root / "templates"))


@app.get("/bootstrap/", response_class=HTMLResponse, include_in_schema=False)
@app.get("/bootstrap/index.html", response_class=HTMLResponse, include_in_schema=False)
async def bootstrap_page(request: Request):
    return frontend_templates.TemplateResponse(request, "frontend/bootstrap.html", {"request": request})


@app.get("/v3/", response_class=HTMLResponse, include_in_schema=False)
@app.get("/v3/index.html", response_class=HTMLResponse, include_in_schema=False)
async def v3_page(request: Request):
    return frontend_templates.TemplateResponse(request, "frontend/v3.html", {"request": request})


# ========================================
# 静态文件服务（前端资源）- 必须放在最后！
# ========================================
# 用户上传图片（UUID 重命名后的落盘文件）；与 routers/uploads.py 保持同一绝对路径，避免依赖启动目录
_upload_dir = project_root / "uploads"
(_upload_dir / "images").mkdir(parents=True, exist_ok=True)
(_upload_dir / "thumbs").mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(_upload_dir)), name="uploads")

# Bootstrap 5 版前端静态资源（页面入口由上方 Jinja2 路由渲染）
app.mount("/bootstrap", StaticFiles(directory=str(project_root / "static/bootstrap")), name="bootstrap")

# WebGL 营销首屏静态资源
app.mount("/v3", StaticFiles(directory=str(project_root / "static/v3")), name="webv3")

# 直接挂载 web 目录作为根路径
@app.get("/", include_in_schema=False)
def index():
    """根路径直接进入 Bootstrap 版前端"""
    return RedirectResponse(url="/bootstrap/")

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8001))
    host = os.getenv("HOST", "0.0.0.0")
    uvicorn.run("src.app:app", host=host, port=port, reload=True)
