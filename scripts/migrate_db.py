"""数据库迁移统一入口（幂等）：为旧库补齐模型新增的列、索引与历史数据。

用法：
    python scripts/migrate_db.py

支持 MySQL 8 与 SQLite，可重复执行。
等价于依次运行旧的 migrate_resource_attachment.py 与 migrate_review_columns.py，
新环境无需手动区分迁移脚本。
"""
import sys
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import inspect, text

project_root = Path(__file__).resolve().parent.parent
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from database import get_engine  # noqa: E402

# (表名, 列名, 列定义 DDL)
COLUMN_MIGRATIONS = [
    ("learning_resources", "attachment_url", "VARCHAR(500) NULL"),
    ("wrong_questions", "mastery_level", "INT NOT NULL DEFAULT 0"),
    ("wrong_questions", "next_review_date", "DATETIME NULL"),
    ("wrong_questions", "last_review_date", "DATETIME NULL"),
    ("wrong_questions", "review_history", "JSON NULL"),
]

# (表名, 索引名, 列名)
INDEX_MIGRATIONS = [
    ("wrong_questions", "ix_wrong_questions_next_review_date", "next_review_date"),
]


def _has_column_index(inspector, table: str, column: str) -> bool:
    for index in inspector.get_indexes(table):
        cols = index.get("column_names") or []
        if list(cols) == [column]:
            return True
    return False


def migrate() -> None:
    from models import PhotoSearchRecord

    engine = get_engine()
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    if not existing_tables:
        print("未检测到任何数据表，请先运行 python scripts/init_db.py")
        return

    print("0) 检查并补齐新增的表")
    if "photo_search_records" in existing_tables:
        print("  [ok] 表 photo_search_records 已存在")
    elif {"users", "wrong_questions"} <= existing_tables:
        PhotoSearchRecord.__table__.create(engine, checkfirst=True)
        existing_tables.add("photo_search_records")
        print("  [create] 表 photo_search_records")
    else:
        print("  [skip] 基础表 users / wrong_questions 不存在，跳过创建 photo_search_records")

    print("1) 检查并补齐列")
    for table, column, ddl in COLUMN_MIGRATIONS:
        if table not in existing_tables:
            print(f"  [skip] 表 {table} 不存在")
            continue
        columns = {col["name"] for col in inspector.get_columns(table)}
        if column in columns:
            print(f"  [ok] {table}.{column} 已存在")
            continue
        with engine.begin() as conn:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))
        print(f"  [add] {table}.{column} {ddl}")

    print("2) 检查并补齐索引")
    inspector = inspect(engine)
    for table, index_name, column in INDEX_MIGRATIONS:
        if table not in existing_tables:
            continue
        index_names = {idx.get("name") for idx in inspector.get_indexes(table)}
        if index_name in index_names or _has_column_index(inspector, table, column):
            print(f"  [ok] {table}({column}) 索引已存在")
            continue
        with engine.begin() as conn:
            conn.execute(text(f"CREATE INDEX {index_name} ON {table} ({column})"))
        print(f"  [add] 索引 {index_name} ON {table}({column})")

    print("3) 回填历史数据")
    with engine.begin() as conn:
        next_date = (datetime.utcnow() + timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
        result = conn.execute(
            text(
                "UPDATE wrong_questions SET next_review_date = :next_date "
                "WHERE next_review_date IS NULL AND is_mastered = 0"
            ),
            {"next_date": next_date},
        )
        print(f"  [backfill] 为 {result.rowcount} 条未掌握错题设置默认复习时间")
        result = conn.execute(
            text("UPDATE wrong_questions SET review_history = '[]' WHERE review_history IS NULL")
        )
        print(f"  [backfill] 为 {result.rowcount} 条错题初始化复习历史")

    print("迁移完成！")


if __name__ == "__main__":
    migrate()
