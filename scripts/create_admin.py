"""创建或提升管理员账号

用法：
    python scripts/create_admin.py admin Admin123456
"""

import os
import sys

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from passlib.context import CryptContext

from src.models.user import User
from src.storage.database.mysql_db import get_session

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def main():
    username = sys.argv[1] if len(sys.argv) > 1 else "admin"
    password = sys.argv[2] if len(sys.argv) > 2 else "Admin123456"

    if len(password) < 6:
        print("密码至少 6 位")
        sys.exit(1)

    session = get_session()
    try:
        user = session.query(User).filter(User.username == username).first()
        if user:
            user.role = "admin"
            user.password_hash = pwd_context.hash(password)
            action = "已提升为管理员并重置密码"
        else:
            user = User(
                username=username,
                email=f"{username}@youbixue.local",
                password_hash=pwd_context.hash(password),
                nickname="管理员",
                role="admin",
            )
            session.add(user)
            action = "已创建管理员账号"
        session.commit()
        print(f"{action}：{username} / {password}")
    finally:
        session.close()


if __name__ == "__main__":
    main()
