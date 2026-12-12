import json
import logging
import re
import uuid
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.storage.database.mysql_db import get_db, get_session
from src.models.animation import AnimationRecord
from src.models.health import AIConversation
from src.models.user import User
from src.api.auth import get_current_user
from src.services import get_deepseek_service
from src.services.animation_service import get_animation_service

router = APIRouter()
logger = logging.getLogger(__name__)

MAX_HISTORY_ROUNDS = 20


class ChatMessage(BaseModel):
    message: str
    session_id: Optional[str] = None


class SuggestionsRequest(BaseModel):
    message: str
    response: str


def _load_conversation_history(db: Session, user_id: int, session_id: str, max_rounds: int = MAX_HISTORY_ROUNDS) -> list:
    recent = db.query(AIConversation).filter(
        AIConversation.user_id == user_id,
        AIConversation.session_id == session_id,
        AIConversation.message_type == "text",
        AIConversation.response.isnot(None)
    ).order_by(AIConversation.created_at.desc()).limit(max_rounds).all()

    history = []
    for conv in reversed(recent):
        history.append({"role": "user", "content": conv.message})
        history.append({"role": "assistant", "content": conv.response})
    return history


@router.get("/history")
def get_chat_history(
    session_id: Optional[str] = None,
    limit: int = 50,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    query = db.query(AIConversation).filter(
        AIConversation.user_id == current_user.id,
        AIConversation.message_type == "text"
    )
    if session_id:
        query = query.filter(AIConversation.session_id == session_id)

    conversations = query.order_by(AIConversation.created_at.desc()).limit(limit).all()
    return {"success": True, "data": [c.to_dict() for c in reversed(conversations)]}


@router.post("/chat", status_code=201)
def chat_with_assistant(
    chat: ChatMessage,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    session_id = chat.session_id or str(uuid.uuid4())

    ai_service = get_deepseek_service()

    conversation_history = _load_conversation_history(db, current_user.id, session_id)

    ai_response = ai_service.chat(chat.message, conversation_history)

    new_conversation = AIConversation(
        user_id=current_user.id,
        session_id=session_id,
        message=chat.message,
        response=ai_response,
        message_type="text"
    )
    db.add(new_conversation)
    db.commit()
    db.refresh(new_conversation)

    return {
        "success": True,
        "data": {
            "message": ai_response,
            "session_id": session_id,
            "conversation_id": new_conversation.id
        }
    }


@router.post("/chat-with-suggestions", status_code=201)
def chat_with_assistant_and_suggestions(
    chat: ChatMessage,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    session_id = chat.session_id or str(uuid.uuid4())

    ai_service = get_deepseek_service()

    conversation_history = _load_conversation_history(db, current_user.id, session_id)

    ai_response = ai_service.chat(chat.message, conversation_history)

    new_conversation = AIConversation(
        user_id=current_user.id,
        session_id=session_id,
        message=chat.message,
        response=ai_response,
        message_type="text"
    )
    db.add(new_conversation)
    db.commit()
    db.refresh(new_conversation)

    suggestions = _generate_suggestions(ai_service, chat.message, ai_response)

    return {
        "success": True,
        "data": {
            "message": ai_response,
            "session_id": session_id,
            "conversation_id": new_conversation.id,
            "suggestions": suggestions[:3]
        }
    }


@router.post("/suggestions")
def get_suggestions(
    req: SuggestionsRequest,
    current_user: User = Depends(get_current_user)
):
    ai_service = get_deepseek_service()
    suggestions = _generate_suggestions(ai_service, req.message, req.response)
    return {"success": True, "data": {"suggestions": suggestions[:3]}}


def _generate_suggestions(ai_service, user_message: str, ai_response: str) -> list:
    prompt = f"""基于我们刚才的对话：
用户问：{user_message}
我回答：{ai_response}

请给出3个相关的后续问题推荐，帮助用户继续深入学习。
请只返回JSON数组格式，不要有其他文字，例如：
["问题1", "问题2", "问题3"]"""

    try:
        resp = ai_service.chat(prompt, [])
        suggestions = json.loads(resp)
        if isinstance(suggestions, list):
            return suggestions
    except Exception:
        pass
    return []


@router.post("/chat/stream")
def chat_with_assistant_stream(
    chat: ChatMessage,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    session_id = chat.session_id or str(uuid.uuid4())

    ai_service = get_deepseek_service()

    conversation_history = _load_conversation_history(db, current_user.id, session_id)

    full_response = []

    def generate():
        nonlocal full_response
        try:
            for chunk in ai_service.chat_stream(chat.message, conversation_history):
                full_response.append(chunk)
                yield f"data: {json.dumps({'content': chunk}, ensure_ascii=False)}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)}, ensure_ascii=False)}\n\n"
            return

        complete_message = ''.join(full_response)

        new_conversation = AIConversation(
            user_id=current_user.id,
            session_id=session_id,
            message=chat.message,
            response=complete_message,
            message_type="text"
        )
        db.add(new_conversation)
        db.commit()

        yield f"data: {json.dumps({'done': True, 'session_id': session_id}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )


@router.get("/sessions")
def get_chat_sessions(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    sessions = db.query(
        AIConversation.session_id,
        func.max(AIConversation.created_at).label('last_message_time'),
        func.count(AIConversation.id).label('message_count')
    ).filter(
        AIConversation.user_id == current_user.id,
        AIConversation.message_type == "text",
        AIConversation.session_id.isnot(None)
    ).group_by(
        AIConversation.session_id
    ).order_by(
        func.max(AIConversation.created_at).desc()
    ).all()

    session_list = []
    for session in sessions:
        session_list.append({
            "session_id": session.session_id,
            "last_message_time": session.last_message_time.isoformat() if session.last_message_time else None,
            "message_count": session.message_count
        })

    return {"success": True, "data": session_list}


# -----------------------------------------------------------------------
# 动画生成相关 API
# -----------------------------------------------------------------------
class AnimationRequest(BaseModel):
    topic: str
    history: Optional[list] = None


def _clean_animation_html(raw: str) -> str:
    """去掉模型可能返回的 Markdown 围栏和多余说明，只保留 HTML。"""
    text = (raw or "").strip()
    fence = re.search(r"```(?:html)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    start = re.search(r"<!DOCTYPE html|<html[\s>]", text, re.IGNORECASE)
    if start and start.start() > 0:
        text = text[start.start():]
    end = text.lower().rfind("</html>")
    if end != -1:
        text = text[:end + 7]
    return text


def _save_animation(user_id: int, topic: str, html: str) -> None:
    """缓存生成结果，失败不影响本次响应。"""
    db = get_session()
    try:
        db.add(AnimationRecord(user_id=user_id, topic=(topic or "")[:120], html_content=html))
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.warning("保存知识动画失败：%s", exc)
    finally:
        db.close()


@router.get("/animations")
def list_animations(
    limit: int = 10,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    limit = max(1, min(limit, 30))
    rows = (
        db.query(AnimationRecord)
        .filter(AnimationRecord.user_id == current_user.id)
        .order_by(AnimationRecord.created_at.desc())
        .limit(limit)
        .all()
    )
    return {"success": True, "data": [row.to_dict(include_html=False) for row in rows]}


@router.get("/animations/{record_id}")
def get_animation(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    row = (
        db.query(AnimationRecord)
        .filter(AnimationRecord.id == record_id, AnimationRecord.user_id == current_user.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="动画记录不存在")
    return {"success": True, "data": row.to_dict()}


@router.delete("/animations/{record_id}", status_code=204)
def delete_animation(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    row = (
        db.query(AnimationRecord)
        .filter(AnimationRecord.id == record_id, AnimationRecord.user_id == current_user.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="动画记录不存在")
    db.delete(row)
    db.commit()


@router.post("/animation/generate")
async def generate_animation(
    request: AnimationRequest,
    current_user: User = Depends(get_current_user)
):
    animation_service = get_animation_service()
    if not animation_service.is_available():
        raise HTTPException(status_code=500, detail="Animation service is not available")

    result = await animation_service.generate_animation(request.topic, request.history)
    html = _clean_animation_html(result)
    if html:
        _save_animation(current_user.id, request.topic, html)
    return {"success": True, "data": {"html": html}}


@router.post("/animation/generate/stream")
async def generate_animation_stream(
    request: AnimationRequest,
    http_request: Request,
    current_user: User = Depends(get_current_user)
):
    animation_service = get_animation_service()
    if not animation_service.is_available():
        raise HTTPException(status_code=500, detail="Animation service is not available")

    user_id = current_user.id

    async def event_generator():
        html_parts = []
        disconnected = False
        try:
            async for chunk in animation_service.generate_animation_stream(request.topic, request.history):
                if await http_request.is_disconnected():
                    disconnected = True
                    break
                try:
                    payload = json.loads(chunk)
                    if payload.get("token"):
                        html_parts.append(payload["token"])
                except Exception:
                    pass
                yield f"data: {chunk}\n\n"

            if not disconnected:
                html = _clean_animation_html("".join(html_parts))
                if html:
                    _save_animation(user_id, request.topic, html)
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    headers = {
        "Cache-Control": "no-store",
        "Content-Type": "text/event-stream; charset=utf-8",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(event_generator(), headers=headers)
