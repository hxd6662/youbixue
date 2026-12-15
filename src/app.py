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
    410: 41000,
    413: 41300,
    422: 42200,
    429: 42900,
    500: 50000,
}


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
    errors = exc.errors()
    first = errors[0] if errors else {}
    location = ".".join(str(part) for part in first.get("loc", []) if part not in ("body", "query", "path"))
    message = first.get("msg", "参数校验失败")
    return JSONResponse(
        status_code=422,
        content={
            "success": False,
            "code": 42200,
            "message": f"{location}: {message}" if location else message,
            "errors": jsonable_encoder(errors),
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
from src.api import auth, learning, questions, health, assistant, resources, ocr, ai_teachers, uploads, admin, admin_api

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
# 静态文件服务（前端页面）- 必须放在最后！
# ========================================
# 用户上传图片（UUID 重命名后的落盘文件）
_upload_dir = Path("uploads")
(_upload_dir / "images").mkdir(parents=True, exist_ok=True)
(_upload_dir / "thumbs").mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(_upload_dir)), name="uploads")

# Bootstrap 5 版前端（FastAPI + Bootstrap 验收版）
app.mount("/bootstrap", StaticFiles(directory="web-bootstrap", html=True), name="bootstrap")

# WebGL 营销首屏（WebGL + Bootstrap 5）
app.mount("/v3", StaticFiles(directory="web-v3", html=True), name="webv3")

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
