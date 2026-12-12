import sys
import os
from datetime import datetime, timedelta

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import text
from src.storage.database.mysql_db import get_session, get_engine

def migrate():
    engine = get_engine()
    
    with engine.connect() as conn:
        columns_to_add = [
            ("mastery_level", "INT NOT NULL DEFAULT 0"),
            ("next_review_date", "DATETIME NULL"),
            ("last_review_date", "DATETIME NULL"),
            ("review_history", "JSON NULL"),
        ]
        
        for col_name, col_def in columns_to_add:
            try:
                conn.execute(text(
                    f"ALTER TABLE wrong_questions ADD COLUMN {col_name} {col_def}"
                ))
                print(f"  added column: {col_name}")
            except Exception as e:
                if "Duplicate column" in str(e) or "already exists" in str(e).lower():
                    print(f"  column already exists: {col_name}")
                else:
                    print(f"  error adding {col_name}: {e}")
        
        try:
            conn.execute(text(
                "CREATE INDEX idx_next_review_date ON wrong_questions (next_review_date)"
            ))
            print("  added index: idx_next_review_date")
        except Exception as e:
            if "Duplicate" in str(e) or "already exists" in str(e).lower():
                print("  index already exists: idx_next_review_date")
            else:
                print(f"  error adding index: {e}")
        
        conn.commit()
    
    with engine.connect() as conn:
        now = datetime.utcnow()
        next_date = (now + timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
        result = conn.execute(text(
            "UPDATE wrong_questions SET next_review_date = :next_date, mastery_level = 0, review_history = '[]' WHERE next_review_date IS NULL AND is_mastered = 0"
        ), {"next_date": next_date})
        conn.commit()
        print(f"\ninitialized {result.rowcount} existing questions with review schedule")

if __name__ == "__main__":
    print("=" * 50)
    print("adding ebbinghaus review columns to wrong_questions")
    print("=" * 50)
    migrate()
    print("\nmigration complete!")
