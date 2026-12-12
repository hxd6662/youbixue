"""一键本地启动：无需 MySQL，自动使用 SQLite、建表并创建管理员。

用法：
    python scripts/start_local.py

第一次运行会在项目下生成 .local/ 目录：
    .local/youbixue.sqlite3   本地数据库
    .local/secret-key         JWT 密钥
"""
import os
import secrets
import sys
from pathlib import Path


HOST = "127.0.0.1"
PORT = int(os.getenv("PORT", "8001"))


def main():
    project_dir = Path(__file__).resolve().parents[1]
    local_dir = project_dir / ".local"
    local_dir.mkdir(exist_ok=True)

    os.chdir(project_dir)
    sys.path.insert(0, str(project_dir))

    key_path = local_dir / "secret-key"
    if not key_path.exists():
        key_path.write_text(secrets.token_urlsafe(48), encoding="ascii")
    os.environ["SECRET_KEY"] = key_path.read_text(encoding="ascii").strip()
    os.environ["LOCAL_SQLITE_PATH"] = str(local_dir / "youbixue.sqlite3")

    import uvicorn
    from passlib.context import CryptContext

    import src.models  # noqa: F401  确保所有表注册到 Base.metadata
    from src.app import app
    from src.models.user import User
    from src.storage.database.mysql_db import get_session, init_db

    init_db()

    db = get_session()
    try:
        if not db.query(User).filter(User.username == "admin").first():
            pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")
            db.add(User(
                username="admin",
                email="admin@local",
                nickname="管理员",
                password_hash=pwd.hash("Admin123456"),
                role="admin",
            ))
            db.commit()
            print("已创建本地管理员：admin / Admin123456")
    finally:
        db.close()

    print()
    print("本地 SQLite 已就绪：", local_dir / "youbixue.sqlite3")
    print(f"展示首页  http://{HOST}:{PORT}/v3/")
    print(f"学习平台  http://{HOST}:{PORT}/bootstrap/")
    print(f"管理后台  http://{HOST}:{PORT}/admin/login")
    print()

    uvicorn.run(app, host=HOST, port=PORT)


if __name__ == "__main__":
    main()
