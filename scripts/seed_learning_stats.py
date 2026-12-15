"""为演示生成近 7 天学习统计（学习时长 / 做题数 / 答对数）

用法：
    python scripts/seed_learning_stats.py            # 为所有用户生成
    python scripts/seed_learning_stats.py testuser   # 只为指定用户名生成

脚本幂等：同一天已有记录的日期会跳过，不会重复累加。
"""

import os
import random
import sys
from datetime import date, timedelta

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src.models.learning import LearningStat
from src.models.user import User
from src.storage.database.mysql_db import get_session

# 近 7 天每天的学习时长区间（分钟）与做题量区间
MINUTE_RANGE = (30, 120)
ATTEMPT_RANGE = (8, 30)
ACCURACY_RANGE = (0.65, 0.95)


def seed_for_user(session, user):
    today = date.today()
    existing = {
        item.study_date
        for item in session.query(LearningStat)
        .filter(LearningStat.user_id == user.id)
        .all()
    }

    created = 0
    for offset in range(6, -1, -1):
        day = today - timedelta(days=offset)
        if day in existing:
            continue
        # 偶尔留一天休息日，曲线更真实
        if offset not in (0, 6) and random.random() < 0.15:
            continue

        minutes = random.randint(*MINUTE_RANGE)
        attempted = random.randint(*ATTEMPT_RANGE)
        correct = int(round(attempted * random.uniform(*ACCURACY_RANGE)))

        session.add(LearningStat(
            user_id=user.id,
            study_date=day,
            study_minutes=minutes,
            questions_attempted=attempted,
            questions_correct=min(correct, attempted),
        ))
        created += 1

    return created


def main():
    username = sys.argv[1] if len(sys.argv) > 1 else None
    session = get_session()
    try:
        query = session.query(User)
        if username:
            query = query.filter(User.username == username)
        users = query.all()
        if not users:
            print("没有找到用户，请先注册账号再执行本脚本")
            return

        for user in users:
            count = seed_for_user(session, user)
            print(f"{user.username}: 新增 {count} 天学习记录")
        session.commit()
        print("完成！打开「学习统计」即可看到图表与每日明细")
    finally:
        session.close()


if __name__ == "__main__":
    main()
