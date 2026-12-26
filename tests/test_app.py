# -*- coding: utf-8 -*-
"""白盒 + 接口契约测试：SQLModel 模型、校验契约、权限、真实统计、周报、模板继承、后台。"""
import io
from datetime import date

import pytest
from PIL import Image
from sqlmodel import SQLModel

import models  # noqa: F401
from models.animation import AnimationRecord
from models.health import AIConversation, HealthRecord, WeeklyHealthSummary
from models.learning import LearningGoal, LearningStat
from models.question import LearningResource, WrongQuestion
from models.upload import UploadedFile
from models.user import User


# ============================================================
# 1. 白盒：模型层已迁移 SQLModel 且表结构完整
# ============================================================
def test_models_are_sqlmodel_tables():
    from models.question import PhotoSearchRecord
    expected = {
        "users", "learning_stats", "learning_goals", "wrong_questions",
        "learning_resources", "health_records", "ai_conversations",
        "weekly_health_summaries", "uploaded_files", "animation_records", "photo_search_records",
    }
    assert set(SQLModel.metadata.tables.keys()) == expected
    for model in (PhotoSearchRecord, User, LearningStat, LearningGoal, WrongQuestion, LearningResource,
                  HealthRecord, AIConversation, WeeklyHealthSummary, UploadedFile, AnimationRecord):
        assert issubclass(model, SQLModel)
        assert hasattr(model, "__tablename__")
    # 关键字段与敏感字段检查
    assert {"id", "username", "password_hash", "role"} <= set(User.__table__.columns.keys())
    assert "attachment_url" in LearningResource.__table__.columns
    assert "review_history" in WrongQuestion.__table__.columns
    assert WrongQuestion.MASTERY_LABELS[4] == "已精通"


# ============================================================
# 2. 认证与注册校验
# ============================================================
@pytest.mark.parametrize("payload, keyword", [
    ({"username": "   ", "email": None, "password": "123456"}, "用户名"),
    ({"username": "ab", "email": None, "password": "123456"}, "用户名"),
    ({"username": "abcd ef", "email": None, "password": "123456"}, "用户名"),
    ({"username": "validname1", "email": "   ", "password": "123456"}, "邮箱"),
    ({"username": "validname2", "email": "bad-email", "password": "123456"}, "邮箱"),
    ({"username": "validname3", "email": None, "password": "123"}, "密码"),
])
def test_register_validation(client, payload, keyword):
    r = client.post("/api/v1/auth/register", json=payload)
    assert r.status_code == 422, r.text
    body = r.json()
    assert body["success"] is False and body["code"] == 42200
    assert keyword in body["message"]


def test_register_login_profile_flow(client, new_user):
    headers, _ = new_user("flow")
    assert client.get("/api/v1/auth/profile", headers=headers).status_code == 200
    assert client.get("/api/v1/auth/profile").status_code == 401
    r = client.put("/api/v1/auth/profile", json={"nickname": "   "}, headers=headers)
    assert r.status_code == 422 and "昵称" in r.json()["message"]
    r = client.put("/api/v1/auth/profile", json={"bio": "  hello  "}, headers=headers)
    assert r.status_code == 200 and r.json()["bio"] == "hello"


# ============================================================
# 3. 学习统计与目标校验
# ============================================================
@pytest.mark.parametrize("payload", [
    {"study_minutes": -10, "questions_attempted": 0, "questions_correct": 0},
    {"study_minutes": 10, "questions_attempted": -1, "questions_correct": 0},
    {"study_minutes": 10, "questions_attempted": 2, "questions_correct": 5},
    {"study_minutes": 99999, "questions_attempted": 0, "questions_correct": 0},
])
def test_learning_stat_validation(client, new_user, payload):
    headers, _ = new_user("stat")
    r = client.post("/api/v1/learning/stats", json=payload, headers=headers)
    assert r.status_code == 422, r.text
    assert r.json()["success"] is False


def test_learning_stat_and_goal_flow(client, new_user):
    headers, _ = new_user("learn")
    other_headers, _ = new_user("other")

    assert client.post("/api/v1/learning/stats", json={"study_minutes": 25, "questions_attempted": 5, "questions_correct": 4}, headers=headers).status_code == 200
    assert client.post("/api/v1/learning/stats", json={"study_minutes": 15, "questions_attempted": 1, "questions_correct": 1}, headers=headers).status_code == 200
    stats = client.get("/api/v1/learning/stats", headers=headers).json()["data"]
    assert stats["totalStudyMinutes"] == 40
    assert stats["totalQuestions"] == 6
    assert stats["accuracy"] == pytest.approx(83.3, abs=0.1)
    days = client.get("/api/v1/learning/stats/daily?days=7", headers=headers).json()["data"]["days"]
    assert len(days) == 7 and days[-1]["study_minutes"] == 40
    assert client.get("/api/v1/learning/stats/daily?days=0", headers=headers).status_code == 422

    # 目标：空白标题、更新为 null/空格均应 422；越权 404
    assert client.post("/api/v1/learning/goals", json={"title": "   "}, headers=headers).status_code == 422
    r = client.post("/api/v1/learning/goals", json={"title": "  掌握一元一次方程  "}, headers=headers)
    assert r.status_code == 201
    goal = r.json()["data"]
    assert goal["title"] == "掌握一元一次方程"
    goal_id = goal["id"]
    assert client.put(f"/api/v1/learning/goals/{goal_id}", json={"title": "  "}, headers=headers).status_code == 422
    assert client.put(f"/api/v1/learning/goals/{goal_id}", json={"title": None}, headers=headers).status_code == 422
    assert client.put(f"/api/v1/learning/goals/{goal_id}", json={"progress": None}, headers=headers).status_code == 422
    r = client.put(f"/api/v1/learning/goals/{goal_id}", json={"progress": 60, "is_completed": False}, headers=headers)
    assert r.status_code == 200 and r.json()["data"]["progress"] == 60
    assert client.put(f"/api/v1/learning/goals/{goal_id}", json={"progress": 100}, headers=other_headers).status_code == 404
    assert client.delete(f"/api/v1/learning/goals/{goal_id}", headers=headers).status_code == 204


# ============================================================
# 4. 错题校验 + 复习自动计入统计
# ============================================================
@pytest.mark.parametrize("payload, keyword", [
    ({"question_text": ""}, "题目"),
    ({"question_text": "   "}, "题目"),
    ({"question_text": "合法题干", "difficulty": "super-hard"}, "难度"),
    ({"question_text": "x" * 5001}, "题目"),
])
def test_wrong_question_create_validation(client, new_user, payload, keyword):
    headers, _ = new_user("q")
    r = client.post("/api/v1/questions/wrong", json=payload, headers=headers)
    assert r.status_code == 422, r.text
    assert keyword in r.json()["message"]


def test_review_auto_updates_learning_stats(client, new_user):
    headers, _ = new_user("rev")
    other_headers, _ = new_user("rev_other")
    r = client.post("/api/v1/questions/wrong", json={
        "question_text": "  解方程 2x+3=7  ", "subject": "数学", "difficulty": "easy",
        "correct_answer": "x=2", "analysis": "移项", "tags": ["数学"],
    }, headers=headers)
    assert r.status_code == 201
    question = r.json()["data"]
    qid = question["id"]
    assert question["question_text"] == "解方程 2x+3=7"

    # 重复题目返回 200（去重）
    r = client.post("/api/v1/questions/wrong", json={"question_text": "解方程 2x+3=7"}, headers=headers)
    assert r.status_code == 200 and r.json()["data"]["id"] == qid

    assert client.put(f"/api/v1/questions/wrong/{qid}", json={"question_text": None}, headers=headers).status_code == 422
    assert client.put(f"/api/v1/questions/wrong/{qid}", json={"question_text": "   "}, headers=headers).status_code == 422
    assert client.get(f"/api/v1/questions/wrong/{qid}", headers=other_headers).status_code == 404

    before = client.get("/api/v1/learning/stats", headers=headers).json()["data"]
    assert before["totalQuestions"] == 0

    # quality=4 答对：做题数 +1、答对数 +1；掌握等级 0 → 1
    r = client.post(f"/api/v1/questions/wrong/{qid}/review?quality=4", headers=headers)
    assert r.status_code == 200
    reviewed = r.json()["data"]
    assert reviewed["mastery_level"] == 1 and reviewed["review_count"] == 1
    after = client.get("/api/v1/learning/stats", headers=headers).json()["data"]
    assert after["totalQuestions"] == 1
    assert after["accuracy"] == 100.0

    # quality=0 答错：做题数 +1、答对数不变、掌握等级回退
    r = client.post(f"/api/v1/questions/wrong/{qid}/review?quality=0", headers=headers)
    assert r.status_code == 200 and r.json()["data"]["mastery_level"] == 0
    after2 = client.get("/api/v1/learning/stats", headers=headers).json()["data"]
    assert after2["totalQuestions"] == 2
    assert after2["accuracy"] == 50.0

    # 连续高质量复习可达到已掌握（mastery_level=4 → is_mastered=True）
    for _ in range(4):
        r = client.post(f"/api/v1/questions/wrong/{qid}/review?quality=4", headers=headers)
    assert r.status_code == 200
    final_question = r.json()["data"]
    assert final_question["mastery_level"] == 4 and final_question["is_mastered"] is True

    # 今日复习响应结构
    today = client.get("/api/v1/questions/review/today", headers=headers).json()["data"]
    assert {"questions", "count", "upcoming"} <= set(today.keys())
    assert client.get("/api/v1/questions/review/stats", headers=headers).status_code == 200
    assert client.get("/api/v1/questions/wrong?page=0", headers=headers).status_code == 422
    assert client.delete(f"/api/v1/questions/wrong/{qid}", headers=headers).status_code == 204


# ============================================================
# 5. 资源校验与权限
# ============================================================
def test_resource_validation_and_permissions(client, new_user, admin_token):
    user_headers, _ = new_user("res")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    assert client.post("/api/v1/resources/", json={"title": "x", "resource_type": "article"}, headers=user_headers).status_code == 403
    assert client.post("/api/v1/resources/", json={"title": "   ", "resource_type": "article"}, headers=admin_headers).status_code == 422
    assert client.post("/api/v1/resources/", json={"title": "x", "resource_type": "unknown"}, headers=admin_headers).status_code == 422
    assert client.post("/api/v1/resources/", json={"title": "x", "resource_type": "article", "content_url": "javascript:alert(1)"}, headers=admin_headers).status_code == 422

    r = client.post("/api/v1/resources/", json={
        "title": "  pytest 资源  ", "resource_type": "article", "subject": "数学", "difficulty": "easy",
        "content": "正文", "content_url": "https://search.bilibili.com/all?keyword=math",
        "attachment_url": "/uploads/images/demo.png",
    }, headers=admin_headers)
    assert r.status_code == 201
    resource = r.json()["data"]
    assert resource["title"] == "pytest 资源"

    first = client.get(f"/api/v1/resources/{resource['id']}").json()["data"]["view_count"]
    second = client.get(f"/api/v1/resources/{resource['id']}").json()["data"]
    assert second["view_count"] == first + 1
    assert second["attachment_url"] == "/uploads/images/demo.png"
    assert client.get("/api/v1/resources/99999999").status_code == 404


# ============================================================
# 6. 上传 / 下载权限
# ============================================================
def test_upload_download_permission_and_validation(client, new_user):
    owner_headers, _ = new_user("upload")
    other_headers, _ = new_user("upload_other")

    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (10, 132, 255)).save(buf, "PNG")
    buf.seek(0)
    r = client.post("/api/v1/uploads/image", files={"file": ("pic.png", buf, "image/png")}, headers=owner_headers)
    assert r.status_code == 201
    image = r.json()["data"]

    r = client.get(f"/api/v1/uploads/images/{image['id']}/download", headers=owner_headers)
    assert r.status_code == 200 and len(r.content) > 50
    assert "attachment" in r.headers.get("content-disposition", "")

    r = client.get(f"/api/v1/uploads/images/{image['id']}/download", headers=other_headers)
    assert r.status_code == 403 and "无权" in r.json()["message"]
    assert client.get(f"/api/v1/uploads/images/{image['id']}/download").status_code == 401
    assert client.get("/api/v1/uploads/images/99999999/download", headers=owner_headers).status_code == 404

    # 非图片 400
    r = client.post("/api/v1/uploads/image", files={"file": ("a.txt", b"hello", "text/plain")}, headers=owner_headers)
    assert r.status_code == 400
    # 超过 8MB 413
    big = b"0" * (8 * 1024 * 1024 + 10)
    r = client.post("/api/v1/uploads/image", files={"file": ("big.png", big, "image/png")}, headers=owner_headers)
    assert r.status_code == 413

    assert client.delete(f"/api/v1/uploads/images/{image['id']}", headers=other_headers).status_code == 403
    assert client.delete(f"/api/v1/uploads/images/{image['id']}", headers=owner_headers).status_code == 204


# ============================================================
# 7. 健康记录校验
# ============================================================
@pytest.mark.parametrize("payload", [
    {"posture_score": -5},
    {"posture_score": 101},
    {"fatigue_level": 99},
    {"eye_strain": 200},
])
def test_health_record_validation(client, new_user, payload):
    headers, _ = new_user("health")
    r = client.post("/api/v1/health/records", json=payload, headers=headers)
    assert r.status_code == 422, r.text


def test_health_record_flow(client, new_user):
    headers, _ = new_user("health_ok")
    r = client.post("/api/v1/health/records", json={"posture_score": 85, "fatigue_level": 1, "eye_strain": 20, "head_pose": " 正常 "}, headers=headers)
    assert r.status_code == 200 and r.json()["data"]["head_pose"] == "正常"
    assert len(client.get("/api/v1/health/records?limit=5", headers=headers).json()["data"]) == 1
    assert client.post("/api/v1/health/posture/record", json={"score": 75, "status": "good", "head_angle": 8}, headers=headers).status_code == 200


# ============================================================
# 8. 学习周报聚合 + 学情报告真实数据/降级
# ============================================================
def test_weekly_report_aggregation(client, new_user):
    headers, _ = new_user("report")
    assert client.post("/api/v1/learning/stats", json={"study_minutes": 30, "questions_attempted": 4, "questions_correct": 3}, headers=headers).status_code == 200
    assert client.post("/api/v1/learning/goals", json={"title": "周报测试目标"}, headers=headers).status_code == 201
    r = client.post("/api/v1/questions/wrong", json={"question_text": "周报测试错题", "subject": "数学"}, headers=headers)
    qid = r.json()["data"]["id"]
    # 复习一次（quality=3 视为答对）→ 统计应自动变为 5 题 / 4 对
    assert client.post(f"/api/v1/questions/wrong/{qid}/review?quality=3", headers=headers).status_code == 200

    r = client.get("/api/v1/learning/weekly-report?days=7", headers=headers)
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["period"]["days"] == 7 and data["period"]["end_date"] == date.today().isoformat()
    assert len(data["days"]) == 7
    summary = data["summary"]
    assert summary["total_minutes"] == 30
    assert summary["total_questions"] == 5
    assert summary["total_correct"] == 4
    assert summary["accuracy"] == 80.0
    assert summary["reviewed_questions"] == 1
    assert data["goals"]["total"] == 1 and data["goals"]["average_progress"] == 0
    assert data["wrong_questions"]["total"] == 1
    assert data["weak_subjects"][0]["subject"] == "数学"
    assert isinstance(data["suggestions"], list) and len(data["suggestions"]) >= 1
    assert client.get("/api/v1/learning/weekly-report?days=0", headers=headers).status_code == 422


def test_report_generate_uses_real_data_and_template_fallback(client, new_user, monkeypatch):
    headers, _ = new_user("report_ai")
    assert client.post("/api/v1/learning/stats", json={"study_minutes": 45, "questions_attempted": 3, "questions_correct": 2}, headers=headers).status_code == 200

    # 1) AI 可用：prompt 使用真实聚合数据
    captured = {}

    class FakeAI:
        def chat(self, prompt):
            captured["prompt"] = prompt
            return "# AI 学情报告\n- 测试内容"

    import routers.learning as learning_router
    monkeypatch.setattr(learning_router, "get_deepseek_service", lambda: FakeAI())
    r = client.post("/api/v1/learning/report/generate", headers=headers)
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["source"] == "ai" and data["report"].startswith("# AI 学情报告")
    assert "45 分钟" in captured["prompt"] and "真实学习数据" in captured["prompt"]
    assert data["summary"]["total_minutes"] == 45

    # 2) AI 不可用：降级为基于真实数据的模板报告
    def broken_ai():
        raise RuntimeError("LLM unavailable")

    monkeypatch.setattr(learning_router, "get_deepseek_service", broken_ai)
    r = client.post("/api/v1/learning/report/generate", headers=headers)
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["source"] == "template"
    assert "45 分钟" in data["report"] and "3 道" in data["report"]

    # 3) AI 返回空内容（推理模型 token 用尽场景）：同样降级为模板报告
    class EmptyAI:
        def chat(self, prompt):
            return ""

    monkeypatch.setattr(learning_router, "get_deepseek_service", lambda: EmptyAI())
    r = client.post("/api/v1/learning/report/generate", headers=headers)
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["source"] == "template" and "45 分钟" in data["report"]


# ============================================================
# 9. Jinja2 前台模板继承
# ============================================================
def test_frontend_jinja_templates(client):
    project_root = __import__("pathlib").Path(__file__).resolve().parent.parent
    base = (project_root / "templates" / "frontend" / "base.html").read_text(encoding="utf-8")
    bootstrap_tpl = (project_root / "templates" / "frontend" / "bootstrap.html").read_text(encoding="utf-8")
    v3_tpl = (project_root / "templates" / "frontend" / "v3.html").read_text(encoding="utf-8")
    assert "{% block body %}" in base and "{% block scripts %}" in base
    assert '{% extends "frontend/base.html" %}' in bootstrap_tpl
    assert '{% extends "frontend/base.html" %}' in v3_tpl

    r = client.get("/bootstrap/")
    assert r.status_code == 200
    html = r.text
    for marker in ("authView", "appView", "appNavbar", "pageContainer", "/bootstrap/js/app.js", "/bootstrap/js/api.js", "/bootstrap/vendor/bootstrap/bootstrap.bundle.min.js"):
        assert marker in html
    assert "{%" not in html and "{{" not in html

    r = client.get("/v3/")
    assert r.status_code == 200 and "heroCanvas" in r.text and "/v3/js/hero-gl.js" in r.text
    assert client.get("/bootstrap/index.html").status_code == 200
    assert client.get("/v3/index.html").status_code == 200


# ============================================================
# 10. 自研后台 + SQLAdmin
# ============================================================
def test_admin_pages_and_csrf(client):
    client.cookies.clear()
    r = client.get("/admin", follow_redirects=False)
    assert r.status_code == 307 and r.headers["location"] == "/admin/login"
    assert client.get("/admin/login").status_code == 200
    r = client.post("/admin/login", data={"username": "admin", "password": "wrong"}, follow_redirects=False)
    assert r.status_code == 401
    r = client.post("/admin/login", data={"username": "admin", "password": "Admin123456"}, follow_redirects=False)
    assert r.status_code == 303
    for path in ("/admin", "/admin/users", "/admin/resources", "/admin/resources/new", "/admin/uploads"):
        assert client.get(path).status_code == 200
    form = dict(title="   ", resource_type="article", description="保留内容", csrf=client.cookies["admin_csrf"])
    bad = client.post("/admin/resources", data=form)
    assert bad.status_code == 400 and "标题不能为空" in bad.text and "保留内容" in bad.text
    form["title"] = "验收资源"
    assert client.post("/admin/resources", data=form, follow_redirects=False).status_code == 303
    # 缺少 CSRF 403
    assert client.post("/admin/resources", data={"title": "x", "resource_type": "article"}, follow_redirects=False).status_code == 403
    client.cookies.clear()


def test_sqladmin_all_models(client):
    client.cookies.clear()
    r = client.post("/sqladmin/login", data={"username": "admin", "password": "wrong"})
    assert "没有管理权限" in r.text
    r = client.post("/sqladmin/login", data={"username": "admin", "password": "Admin123456"}, follow_redirects=False)
    assert r.status_code == 302
    identities = [
        "user", "learning-resource", "wrong-question", "learning-stat", "learning-goal",
        "health-record", "weekly-health-summary", "uploaded-file", "ai-conversation",
        "photo-search-record", "animation-record",
    ]
    for ident in identities:
        r = client.get(f"/sqladmin/{ident}/list")
        assert r.status_code == 200, f"{ident} -> {r.status_code}"
    r = client.get("/sqladmin")
    assert r.status_code == 200 and "用户" in r.text
    r = client.get("/sqladmin/user/details/1")
    assert r.status_code == 200 and "编号" in r.text and "password_hash" not in r.text
    assert client.get("/sqladmin/learning-resource/create").status_code == 200
    assert client.get("/sqladmin/wrong-question/create").status_code == 200
    client.cookies.clear()



def test_photo_history(client, new_user):
    own, _ = new_user()
    other, _ = new_user()
    url = "/api/v1/questions/photos"
    assert client.get(url).status_code == 401
    blank = client.post(url, headers=own, json={"text": "  "})
    assert blank.status_code == 422 and "题目内容" in blank.json()["message"]
    for i in range(31):
        r = client.post(url, headers=own, json={"text": str(i), "analysis": "demo"})
        assert r.status_code == 201
    rows = client.get(url, headers=own).json()["data"]
    assert len(rows) == 30 and rows[0]["text"] == "30"
    assert not client.get(url, headers=other).json()["data"]
    q = client.post("/api/v1/questions/wrong", headers=own, json={"question_text": "corrected"}).json()["data"]
    link = f"{url}/{rows[0]['id']}/wrong/{q['id']}"
    assert client.put(link, headers=other).status_code == 404
    assert client.put(link, headers=own).status_code == 200
    assert client.get(url, headers=own).json()["data"][0]["text"] == "corrected"
