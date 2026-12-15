"""为旧数据库补充 learning_resources.attachment_url 列。"""
import sys
from pathlib import Path

from sqlalchemy import inspect, text

project_root = Path(__file__).resolve().parent.parent
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from src.storage.database.mysql_db import get_engine


def main() -> None:
    engine = get_engine()
    columns = [col["name"] for col in inspect(engine).get_columns("learning_resources")]
    if "attachment_url" in columns:
        print("attachment_url already exists")
        return

    with engine.begin() as conn:
        conn.execute(
            text("ALTER TABLE learning_resources ADD COLUMN attachment_url VARCHAR(500) NULL")
        )
    print("attachment_url added")


if __name__ == "__main__":
    main()
