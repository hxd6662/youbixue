"""SQLAdmin 管理后台：用户、学习资源、错题本三个模型。

入口：/sqladmin
登录复用 users 表中的管理员账号（role == 'admin'），与前台 JWT 登录相互独立。
"""
import os

from sqladmin import Admin, ModelView
from sqladmin.authentication import AuthenticationBackend
from sqladmin.editors import QuillField
from starlette.requests import Request

from src.api.auth import verify_password
from src.models.question import LearningResource, WrongQuestion
from src.models.user import User
from src.storage.database.mysql_db import get_engine, get_session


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


class UserAdmin(ModelView, model=User):
    name = "用户"
    name_plural = "用户"
    icon = "fa-solid fa-user"
    category = "用户与权限"

    column_list = [User.id, User.username, User.email, User.role, User.nickname, User.created_at]
    column_searchable_list = [User.username, User.email, User.nickname]
    column_sortable_list = [User.id, User.username, User.role, User.created_at]
    column_details_exclude_list = [User.password_hash]

    form_columns = [User.username, User.email, User.role, User.nickname, User.bio, User.avatar]
    can_create = False
    can_delete = False
    can_export = True


class ResourceAdmin(ModelView, model=LearningResource):
    name = "学习资源"
    name_plural = "学习资源"
    icon = "fa-solid fa-book-open"
    category = "学习资源"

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
    form_overrides = {"content": QuillField}
    form_args = {"content": {"min_height": 320}}


class WrongQuestionAdmin(ModelView, model=WrongQuestion):
    name = "错题"
    name_plural = "错题本"
    icon = "fa-solid fa-triangle-exclamation"
    category = "错题本"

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
    column_details_exclude_list = [WrongQuestion.review_history]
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
    form_overrides = {"analysis": QuillField}
    form_args = {"analysis": {"min_height": 280}}


def setup_sqladmin(app) -> Admin:
    admin = Admin(
        app,
        get_engine(),
        authentication_backend=SqlAdminAuth(
            secret_key=os.getenv("SECRET_KEY", "youbixue-sqladmin-secret")
        ),
        title="优必学管理后台",
        base_url="/sqladmin",
    )
    admin.add_view(UserAdmin)
    admin.add_view(ResourceAdmin)
    admin.add_view(WrongQuestionAdmin)
    return admin
