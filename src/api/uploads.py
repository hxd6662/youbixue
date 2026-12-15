"""图片上传：UUID 重命名落盘 + 类型/大小校验 + 缩略图"""

import io
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from src.api.auth import get_current_user
from src.models.upload import UploadedFile
from src.models.user import User
from src.storage.database.mysql_db import get_db

router = APIRouter()

PROJECT_ROOT = Path(__file__).resolve().parents[2]
UPLOAD_ROOT = PROJECT_ROOT / "uploads"
IMAGE_DIR = UPLOAD_ROOT / "images"
THUMB_DIR = UPLOAD_ROOT / "thumbs"
for _dir in (IMAGE_DIR, THUMB_DIR):
    _dir.mkdir(parents=True, exist_ok=True)

MAX_IMAGE_BYTES = 8 * 1024 * 1024  # 8MB
ALLOWED_FORMATS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp", "GIF": ".gif"}
THUMB_SIZE = (480, 480)


def _make_thumbnail(data: bytes, thumb_name: str) -> None:
    """生成统一白底 JPEG 缩略图，兼容 PNG 透明通道"""
    with Image.open(io.BytesIO(data)) as img:
        frame = img.convert("RGBA")
        background = Image.new("RGB", frame.size, (255, 255, 255))
        background.paste(frame, mask=frame.split()[-1])
        background.thumbnail(THUMB_SIZE)
        background.save(THUMB_DIR / thumb_name, "JPEG", quality=85, optimize=True)


@router.post("/image", status_code=status.HTTP_201_CREATED)
async def upload_image(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="文件为空")
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="图片过大，请压缩到 8MB 以内")

    # 不信任前端 Content-Type，用 Pillow 实际解码判断真实格式
    try:
        with Image.open(io.BytesIO(data)) as probe:
            detected = (probe.format or "").upper()
            probe.verify()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="不是有效的图片文件")

    if detected not in ALLOWED_FORMATS:
        raise HTTPException(status_code=400, detail="只支持 JPG / PNG / WebP / GIF 格式")

    ext = ALLOWED_FORMATS[detected]
    stored_name = f"{uuid.uuid4().hex}{ext}"
    (IMAGE_DIR / stored_name).write_bytes(data)

    width = height = None
    thumbnail_name = None
    try:
        with Image.open(io.BytesIO(data)) as img:
            img = ImageOps.exif_transpose(img)
            width, height = img.size
        thumbnail_name = f"{uuid.uuid4().hex}_thumb.jpg"
        _make_thumbnail(data, thumbnail_name)
    except Exception:
        # 缩略图失败不影响原图上传
        thumbnail_name = None

    record = UploadedFile(
        user_id=current_user.id,
        original_name=(file.filename or "image")[:255],
        stored_name=stored_name,
        url=f"/uploads/images/{stored_name}",
        thumbnail_url=f"/uploads/thumbs/{thumbnail_name}" if thumbnail_name else None,
        mime_type=file.content_type or f"image/{detected.lower()}",
        size_bytes=len(data),
        width=width,
        height=height,
    )
    db.add(record)
    db.commit()
    db.refresh(record)

    return {"success": True, "data": record.to_dict()}


@router.get("/images")
def list_my_images(
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=12, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(UploadedFile).filter(UploadedFile.user_id == current_user.id)
    total = query.count()
    records = (
        query.order_by(UploadedFile.created_at.desc())
        .offset((page - 1) * limit)
        .limit(limit)
        .all()
    )
    return {
        "success": True,
        "data": {
            "images": [r.to_dict() for r in records],
            "total": total,
            "page": page,
            "limit": limit,
        },
    }


@router.delete("/images/{image_id}", status_code=204)
def delete_image(
    image_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    record = db.query(UploadedFile).filter(UploadedFile.id == image_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="文件不存在")
    if record.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="无权删除他人的文件")

    for path in (IMAGE_DIR / record.stored_name,):
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass
    if record.thumbnail_url:
        thumb_path = THUMB_DIR / Path(record.thumbnail_url).name
        try:
            thumb_path.unlink(missing_ok=True)
        except OSError:
            pass

    db.delete(record)
    db.commit()
    return None


@router.get("/images/{image_id}/download")
def download_image(
    image_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """下载个人上传的原图，仅本人可下载"""
    record = db.query(UploadedFile).filter(UploadedFile.id == image_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="文件不存在")
    if record.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="无权下载他人的文件")

    path = IMAGE_DIR / record.stored_name
    if not path.exists():
        raise HTTPException(status_code=404, detail="文件已丢失")

    return FileResponse(
        path,
        media_type=record.mime_type or "application/octet-stream",
        filename=record.original_name or record.stored_name,
    )
