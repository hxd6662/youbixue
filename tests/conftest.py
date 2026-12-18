# -*- coding: utf-8 -*-
"""pytest 公共夹具：使用临时 SQLite 数据库启动完整 FastAPI 应用。"""
import os
import sys
import tempfile
import uuid
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

_TMP_DIR = Path(tempfile.mkdtemp(prefix="youbixue_pytest_"))
os.environ["SECRET_KEY"] = "pytest-secret-key-0123456789abcdef0123456789"
os.environ["LOCAL_SQLITE_PATH"] = str(_TMP_DIR / "test.sqlite3")

import models  # noqa: E402,F401
from fastapi.testclient import TestClient  # noqa: E402
from passlib.context import CryptContext  # noqa: E402

from database import get_session, init_db  # noqa: E402
from models.user import User  # noqa: E402
from src.app import app  # noqa: E402

init_db()


def ensure_user(username: str, password: str, role: str = "user") -> None:
    db = get_session()
    try:
        if db.query(User).filter(User.username == username).first():
            return
        pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")
        db.add(User(
            username=username,
            email=f"{username}@test.local",
            nickname=username,
            password_hash=pwd.hash(password),
            role=role,
        ))
        db.commit()
    finally:
        db.close()


@pytest.fixture(scope="session")
def client():
    ensure_user("admin", "Admin123456", role="admin")
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def new_user(client):
    """创建独立普通用户并返回 (认证头, 用户名)，保证各用例互不干扰"""
    def _make(prefix: str = "user"):
        username = f"{prefix}_{uuid.uuid4().hex[:8]}"
        password = "Test123456"
        ensure_user(username, password)
        r = client.post("/api/v1/auth/login", data={"username": username, "password": password})
        assert r.status_code == 200, r.text
        token = r.json()["access_token"]
        return {"Authorization": f"Bearer {token}"}, username

    return _make


@pytest.fixture()
def admin_token(client):
    r = client.post("/api/v1/auth/login", data={"username": "admin", "password": "Admin123456"})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]
