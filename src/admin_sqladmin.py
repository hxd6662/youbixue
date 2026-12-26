"""SQLAdmin 管理后台：覆盖 11 张业务表的模型管理入口。

入口：/sqladmin
登录复用 users 表中的管理员账号（role == 'admin'），与前台 JWT 登录相互独立。
"""
import os
from pathlib import Path

from sqladmin import Admin, ModelView
from sqladmin.authentication import AuthenticationBackend
from sqladmin.editors import QuillField
from starlette.requests import Request
from wtforms import SelectField

from src.admin_zh import chinese_config
from routers.auth import verify_password
from models.animation import AnimationRecord
from models.health import AIConversation, HealthRecord, WeeklyHealthSummary
from models.learning import LearningGoal, LearningStat
from models.question import LearningResource, PhotoSearchRecord, WrongQuestion
from models.upload import UploadedFile
from models.user import User
from database import get_engine, get_session

PROJECT_TEMPLATES_DIR = Path(__file__).resolve().parent.parent / "templates"


class SqlAdminAuth(AuthenticationBackend):
    async def login(self, request: Request) -> bool:
        form = await request.form()
        username = str(form.get("username") or "").strip()
        password = str(form.get("password") or "")

        db = get_session()
        try:
            user = db.query(User).filter(User.username == username).first()
            ok = bool(
                user
                and (user.role or "user") == "admin"
                and verify_password(password, user.password_hash)
            )
        finally:
            db.close()

        if not ok:
            return False

        request.session.update({"sqladmin_user": username})
        return True

    async def logout(self, request: Request) -> bool:
        request.session.clear()
        return True

    async def authenticate(self, request: Request) -> bool:
        username = request.session.get("sqladmin_user")
        if not username:
            return False

        db = get_session()
        try:
            user = (
                db.query(User)
                .filter(User.username == username, User.role == "admin")
                .first()
            )
            return user is not None
        finally:
            db.close()


COMMON_LABELS = {
    "id": "编号", "created_at": "创建时间", "updated_at": "更新时间",
    "subject": "学科", "difficulty": "难度", "tags": "标签",
    "user_id": "用户编号", "user": "所属用户",
}
ROLES = {"admin": "管理员", "user": "普通用户"}
MASTERY = {0: "未掌握", 1: "已掌握"}
DIFFICULTIES = {"easy": "简单", "medium": "中等", "hard": "困难"}
RESOURCE_TYPES = {
    "article": "文章", "document": "文档", "video": "视频", "course": "课程",
    "exercise": "练习", "image": "图片", "link": "链接",
}


def display_choice(choices):
    def format_value(model, field):
        value = getattr(model, field)
        return choices.get(value, value)
    return format_value


class UserAdmin(ModelView, model=User):
    name = "用户"
    name_plural = "用户"
    icon = "fa-solid fa-user"
    category = "用户与权限"

    column_labels = {
        **COMMON_LABELS, "username": "用户名", "email": "邮箱", "role": "角色",
        "nickname": "昵称", "bio": "个人简介", "avatar": "头像地址",
        "password_hash": "密码哈希",
        "learning_stats": "学习统计", "learning_goals": "学习目标", "wrong_questions": "错题",
        "health_records": "坐姿记录", "weekly_health_summaries": "健康周报",
        "ai_conversations": "对话记录", "uploaded_files": "上传文件",
    }
    column_formatters = {"role": display_choice(ROLES)}
    column_formatters_detail = column_formatters

    column_list = [User.id, User.username, User.email, User.role, User.nickname, User.created_at]
    column_searchable_list = [User.username, User.email, User.nickname]
    column_sortable_list = [User.id, User.username, User.role, User.created_at]
    column_details_list = [*column_list, User.bio, User.avatar, User.updated_at]
    form_overrides = {"role": SelectField}
    form_args = {"role": {"choices": list(ROLES.items())}}

    form_columns = [User.username, User.email, User.role, User.nickname, User.bio, User.avatar]
    can_create = False
    can_delete = False
    can_export = True


class ResourceAdmin(ModelView, model=LearningResource):
    name = "学习资源"
    name_plural = "学习资源"
    icon = "fa-solid fa-book-open"
    category = "学习资源"

    column_labels = {
        **COMMON_LABELS, "title": "资源标题", "description": "资源简介", "resource_type": "资源类型",
        "content_url": "资源链接", "content": "正文", "attachment_url": "附件地址",
        "knowledge_points": "知识点", "view_count": "浏览次数",
    }
    column_formatters = {
        "difficulty": display_choice(DIFFICULTIES),
        "resource_type": display_choice(RESOURCE_TYPES),
    }
    column_formatters_detail = column_formatters

    column_list = [
        LearningResource.id,
        LearningResource.title,
        LearningResource.subject,
        LearningResource.difficulty,
        LearningResource.resource_type,
        LearningResource.view_count,
        LearningResource.created_at,
    ]
    column_searchable_list = [
        LearningResource.title,
        LearningResource.description,
        LearningResource.subject,
    ]
    column_sortable_list = [
        LearningResource.id,
        LearningResource.title,
        LearningResource.view_count,
        LearningResource.created_at,
    ]
    form_columns = [
        LearningResource.title,
        LearningResource.description,
        LearningResource.resource_type,
        LearningResource.content_url,
        LearningResource.content,
        LearningResource.attachment_url,
        LearningResource.subject,
        LearningResource.difficulty,
        LearningResource.tags,
    ]
    form_overrides = {"content": QuillField, "difficulty": SelectField, "resource_type": SelectField}
    form_args = {
        "content": {"min_height": 320},
        "difficulty": {"choices": list(DIFFICULTIES.items())},
        "resource_type": {"choices": list(RESOURCE_TYPES.items())},
    }


class WrongQuestionAdmin(ModelView, model=WrongQuestion):
    name = "错题"
    name_plural = "错题本"
    icon = "fa-solid fa-triangle-exclamation"
    category = "错题本"

    column_labels = {
        **COMMON_LABELS, "question_text": "题目内容",
        "question_image": "题目图片", "correct_answer": "正确答案", "user_answer": "学生作答",
        "knowledge_point": "知识点", "analysis": "题目解析", "review_count": "复习次数",
        "is_mastered": "掌握状态", "mastery_level": "掌握等级", "next_review_date": "下次复习时间",
        "last_review_date": "上次复习时间", "reviewed_at": "复习时间", "review_history": "复习历史",
    }
    column_formatters = {
        "difficulty": display_choice(DIFFICULTIES),
        "is_mastered": display_choice(MASTERY),
        "mastery_level": display_choice(WrongQuestion.MASTERY_LABELS),
    }
    column_formatters_detail = column_formatters

    column_list = [
        WrongQuestion.id,
        WrongQuestion.user_id,
        WrongQuestion.subject,
        WrongQuestion.difficulty,
        WrongQuestion.is_mastered,
        WrongQuestion.review_count,
        WrongQuestion.created_at,
    ]
    column_searchable_list = [
        WrongQuestion.question_text,
        WrongQuestion.knowledge_point,
        WrongQuestion.subject,
    ]
    column_sortable_list = [
        WrongQuestion.id,
        WrongQuestion.created_at,
        WrongQuestion.review_count,
    ]
    column_details_exclude_list = [WrongQuestion.review_history, WrongQuestion.user]
    form_include_pk = True
    form_columns = [
        WrongQuestion.user_id,
        WrongQuestion.question_text,
        WrongQuestion.question_image,
        WrongQuestion.correct_answer,
        WrongQuestion.user_answer,
        WrongQuestion.knowledge_point,
        WrongQuestion.subject,
        WrongQuestion.difficulty,
        WrongQuestion.analysis,
        WrongQuestion.tags,
        WrongQuestion.is_mastered,
        WrongQuestion.mastery_level,
    ]
    form_overrides = {
        "analysis": QuillField, "difficulty": SelectField,
        "is_mastered": SelectField, "mastery_level": SelectField,
    }
    form_args = {
        "analysis": {"min_height": 280},
        "difficulty": {"choices": list(DIFFICULTIES.items())},
        "is_mastered": {"choices": list(MASTERY.items()), "coerce": int},
        "mastery_level": {"choices": list(WrongQuestion.MASTERY_LABELS.items()), "coerce": int},
    }


class LearningStatAdmin(ModelView, model=LearningStat):
    name = "学习记录"
    name_plural = "学习记录"
    icon = "fa-solid fa-chart-line"
    category = "学习管理"

    column_labels = {
        **COMMON_LABELS, "study_date": "学习日期", "study_minutes": "学习时长（分钟）",
        "questions_attempted": "做题数", "questions_correct": "答对数",
    }
    column_list = [
        LearningStat.id,
        LearningStat.user_id,
        LearningStat.study_date,
        LearningStat.study_minutes,
        LearningStat.questions_attempted,
        LearningStat.questions_correct,
        LearningStat.created_at,
    ]
    column_sortable_list = [LearningStat.id, LearningStat.study_date, LearningStat.study_minutes, LearningStat.created_at]
    column_details_exclude_list = [LearningStat.user]
    form_columns = [
        LearningStat.study_date,
        LearningStat.study_minutes,
        LearningStat.questions_attempted,
        LearningStat.questions_correct,
    ]
    can_create = False


class LearningGoalAdmin(ModelView, model=LearningGoal):
    name = "学习目标"
    name_plural = "学习目标"
    icon = "fa-solid fa-bullseye"
    category = "学习管理"

    column_labels = {
        **COMMON_LABELS, "title": "目标标题", "description": "目标说明",
        "target_date": "目标日期", "is_completed": "完成状态", "progress": "进度（%）",
    }
    column_formatters = {
        "is_completed": display_choice({True: "已完成", False: "进行中", 1: "已完成", 0: "进行中"}),
    }
    column_formatters_detail = column_formatters

    column_list = [
        LearningGoal.id,
        LearningGoal.user_id,
        LearningGoal.title,
        LearningGoal.progress,
        LearningGoal.is_completed,
        LearningGoal.target_date,
        LearningGoal.created_at,
    ]
    column_searchable_list = [LearningGoal.title, LearningGoal.description]
    column_sortable_list = [LearningGoal.id, LearningGoal.progress, LearningGoal.target_date, LearningGoal.created_at]
    column_details_exclude_list = [LearningGoal.user]
    form_columns = [
        LearningGoal.title,
        LearningGoal.description,
        LearningGoal.target_date,
        LearningGoal.progress,
        LearningGoal.is_completed,
    ]
    can_create = False


class HealthRecordAdmin(ModelView, model=HealthRecord):
    name = "坐姿记录"
    name_plural = "坐姿记录"
    icon = "fa-solid fa-heart-pulse"
    category = "健康守护"

    column_labels = {
        **COMMON_LABELS, "record_time": "检测时间", "posture_score": "坐姿评分",
        "fatigue_level": "疲劳等级", "eye_strain": "用眼疲劳", "head_pose": "头部姿态", "notes": "备注",
    }
    column_list = [
        HealthRecord.id,
        HealthRecord.user_id,
        HealthRecord.record_time,
        HealthRecord.posture_score,
        HealthRecord.fatigue_level,
        HealthRecord.eye_strain,
        HealthRecord.created_at,
    ]
    column_searchable_list = [HealthRecord.head_pose, HealthRecord.notes]
    column_sortable_list = [HealthRecord.id, HealthRecord.record_time, HealthRecord.posture_score, HealthRecord.created_at]
    column_details_exclude_list = [HealthRecord.user]
    can_create = False
    can_edit = False
    can_delete = True
    can_export = True


class WeeklyHealthSummaryAdmin(ModelView, model=WeeklyHealthSummary):
    name = "健康周报"
    name_plural = "健康周报"
    icon = "fa-solid fa-file-medical"
    category = "健康守护"

    column_labels = {
        **COMMON_LABELS, "week_start_date": "周开始日期", "week_end_date": "周结束日期",
        "total_detections": "检测总次数", "good_posture_count": "良好次数",
        "warning_posture_count": "警告次数", "bad_posture_count": "不良次数",
        "average_posture_score": "平均坐姿评分", "average_head_angle": "平均头部角度",
        "average_eye_distance": "平均眼距", "study_hours": "学习时长（小时）",
        "fatigue_warnings": "疲劳警告", "distance_warnings": "距离警告",
        "ai_analysis": "AI 分析", "ai_recommendations": "AI 建议",
    }
    column_list = [
        WeeklyHealthSummary.id,
        WeeklyHealthSummary.user_id,
        WeeklyHealthSummary.week_start_date,
        WeeklyHealthSummary.week_end_date,
        WeeklyHealthSummary.total_detections,
        WeeklyHealthSummary.average_posture_score,
        WeeklyHealthSummary.created_at,
    ]
    column_sortable_list = [WeeklyHealthSummary.id, WeeklyHealthSummary.week_start_date, WeeklyHealthSummary.created_at]
    column_details_exclude_list = [WeeklyHealthSummary.user]
    can_create = False
    can_edit = False
    can_delete = True


class UploadedFileAdmin(ModelView, model=UploadedFile):
    name = "上传文件"
    name_plural = "上传文件"
    icon = "fa-solid fa-images"
    category = "文件与对话"

    column_labels = {
        **COMMON_LABELS, "original_name": "原始文件名", "stored_name": "存储文件名",
        "url": "访问地址", "thumbnail_url": "缩略图地址", "mime_type": "文件类型",
        "size_bytes": "大小（字节）", "width": "宽度", "height": "高度",
    }
    column_list = [
        UploadedFile.id,
        UploadedFile.user_id,
        UploadedFile.original_name,
        UploadedFile.mime_type,
        UploadedFile.size_bytes,
        UploadedFile.width,
        UploadedFile.height,
        UploadedFile.created_at,
    ]
    column_searchable_list = [UploadedFile.original_name]
    column_sortable_list = [UploadedFile.id, UploadedFile.size_bytes, UploadedFile.created_at]
    column_details_exclude_list = [UploadedFile.user]
    can_create = False
    can_edit = False
    can_delete = False
    can_export = True


class AIConversationAdmin(ModelView, model=AIConversation):
    name = "AI 对话"
    name_plural = "AI 对话"
    icon = "fa-solid fa-comments"
    category = "文件与对话"

    column_labels = {
        **COMMON_LABELS, "session_id": "会话 ID", "message": "用户提问",
        "response": "AI 回复", "message_type": "消息类型",
    }
    column_list = [
        AIConversation.id,
        AIConversation.user_id,
        AIConversation.session_id,
        AIConversation.message_type,
        AIConversation.created_at,
    ]
    column_searchable_list = [AIConversation.message]
    column_sortable_list = [AIConversation.id, AIConversation.created_at]
    column_details_exclude_list = [AIConversation.user]
    can_create = False
    can_edit = False
    can_delete = True


class AnimationRecordAdmin(ModelView, model=AnimationRecord):
    name = "知识动画"
    name_plural = "知识动画"
    icon = "fa-solid fa-wand-magic-sparkles"
    category = "文件与对话"

    column_labels = {
        **COMMON_LABELS, "topic": "知识点", "html_content": "动画 HTML",
    }
    column_list = [AnimationRecord.id, AnimationRecord.user_id, AnimationRecord.topic, AnimationRecord.created_at]
    column_searchable_list = [AnimationRecord.topic]
    column_sortable_list = [AnimationRecord.id, AnimationRecord.topic, AnimationRecord.created_at]
    column_details_exclude_list = [AnimationRecord.html_content]
    can_create = False
    can_edit = False
    can_delete = True


class PhotoSearchRecordAdmin(ModelView, model=PhotoSearchRecord):
    name = "拍照搜题记录"
    name_plural = "拍照搜题记录"
    icon = "fa-solid fa-camera"
    category = "文件与对话"

    column_labels = {
        **COMMON_LABELS, "question_id": "关联错题编号", "question_text": "题目内容",
        "analysis": "解析内容", "created_at": "搜题时间",
    }
    column_list = [
        PhotoSearchRecord.id,
        PhotoSearchRecord.user_id,
        PhotoSearchRecord.question_id,
        PhotoSearchRecord.question_text,
        PhotoSearchRecord.created_at,
    ]
    column_searchable_list = [PhotoSearchRecord.question_text]
    column_sortable_list = [PhotoSearchRecord.id, PhotoSearchRecord.created_at]
    can_create = False
    can_edit = False
    can_delete = True
    can_export = True


def setup_sqladmin(app) -> Admin:
    admin = Admin(
        app,
        get_engine(),
        authentication_backend=SqlAdminAuth(
            secret_key=os.getenv("SECRET_KEY", "youbixue-sqladmin-secret")
        ),
        title="优必学管理后台",
        base_url="/sqladmin",
        templates_dir=str(PROJECT_TEMPLATES_DIR),
        i18n_config=chinese_config(),
    )
    admin.add_view(UserAdmin)
    admin.add_view(ResourceAdmin)
    admin.add_view(WrongQuestionAdmin)
    admin.add_view(LearningStatAdmin)
    admin.add_view(LearningGoalAdmin)
    admin.add_view(HealthRecordAdmin)
    admin.add_view(WeeklyHealthSummaryAdmin)
    admin.add_view(UploadedFileAdmin)
    admin.add_view(AIConversationAdmin)
    admin.add_view(PhotoSearchRecordAdmin)
    admin.add_view(AnimationRecordAdmin)
    return admin
