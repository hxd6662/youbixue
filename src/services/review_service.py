from datetime import datetime, timedelta
from sqlalchemy import and_
from src.models.question import WrongQuestion
from src.storage.database.mysql_db import get_session
from src.utils.time_utils import local_day_bounds_utc, local_day_bounds_utc_for, local_day_key


EBBINGHAUS_INTERVALS = [1, 2, 4, 7, 15, 30]

MASTERY_CONFIG = {
    0: {"label": "完全不会", "color": "#ef4444", "icon": "🔴"},
    1: {"label": "勉强理解", "color": "#f97316", "icon": "🟠"},
    2: {"label": "基本掌握", "color": "#eab308", "icon": "🟡"},
    3: {"label": "熟练掌握", "color": "#22c55e", "icon": "🟢"},
    4: {"label": "已精通",   "color": "#3b82f6", "icon": "⭐"},
}


class ReviewService:

    @staticmethod
    def calculate_next_review(mastery_level, review_count=0):
        """间隔随复习次数推进（1/2/4/7/15/30 天），掌握后不再安排"""
        if mastery_level >= 4:
            return None
        idx = min(max(review_count, 0), len(EBBINGHAUS_INTERVALS) - 1)
        return datetime.utcnow() + timedelta(days=EBBINGHAUS_INTERVALS[idx])

    @staticmethod
    def get_today_reviews(user_id):
        session = get_session()
        try:
            now = datetime.utcnow()
            start_of_today, end_of_today = local_day_bounds_utc(now)

            overdue = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.is_mastered == 0,
                    WrongQuestion.next_review_date != None,
                    WrongQuestion.next_review_date < now
                )
            ).all()

            due_today = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.is_mastered == 0,
                    WrongQuestion.next_review_date != None,
                    WrongQuestion.next_review_date >= start_of_today,
                    WrongQuestion.next_review_date < end_of_today
                )
            ).all()

            no_schedule = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.is_mastered == 0,
                    WrongQuestion.next_review_date == None,
                    WrongQuestion.mastery_level == 0
                )
            ).all()

            all_due = overdue + due_today + no_schedule
            seen = set()
            unique = []
            for q in all_due:
                if q.id not in seen:
                    seen.add(q.id)
                    unique.append(q)

            unique.sort(key=lambda q: (
                q.mastery_level,
                q.next_review_date or datetime.min
            ))

            return [q.to_dict() for q in unique]
        finally:
            session.close()

    @staticmethod
    def get_review_stats(user_id):
        session = get_session()
        try:
            now = datetime.utcnow()
            start_of_today, end_of_today = local_day_bounds_utc(now)

            total_wrong = session.query(WrongQuestion).filter(
                WrongQuestion.user_id == user_id
            ).count()

            mastered = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.is_mastered == 1
                )
            ).count()

            due_count = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.is_mastered == 0,
                    WrongQuestion.next_review_date != None,
                    WrongQuestion.next_review_date <= now
                )
            ).count()

            no_schedule = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.is_mastered == 0,
                    WrongQuestion.next_review_date == None,
                    WrongQuestion.mastery_level == 0
                )
            ).count()

            today_reviewed = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.last_review_date != None,
                    WrongQuestion.last_review_date >= start_of_today,
                    WrongQuestion.last_review_date < end_of_today
                )
            ).count()

            upcoming_7d = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.is_mastered == 0,
                    WrongQuestion.next_review_date != None,
                    WrongQuestion.next_review_date > now,
                    WrongQuestion.next_review_date <= now + timedelta(days=7)
                )
            ).count()

            level_dist = {}
            for level in range(5):
                filters = [
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.mastery_level == level,
                ]
                if level < 4:
                    filters.append(WrongQuestion.is_mastered == 0)
                count = session.query(WrongQuestion).filter(and_(*filters)).count()
                level_dist[level] = count

            return {
                "total_wrong": total_wrong,
                "mastered": mastered,
                "mastered_rate": round(mastered / total_wrong * 100, 1) if total_wrong > 0 else 0,
                "due_today": due_count + no_schedule,
                "today_reviewed": today_reviewed,
                "upcoming_7d": upcoming_7d,
                "mastery_distribution": {
                    str(k): v for k, v in level_dist.items()
                }
            }
        finally:
            session.close()

    @staticmethod
    def submit_review(user_id, question_id, quality):
        session = get_session()
        try:
            question = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.id == question_id,
                    WrongQuestion.user_id == user_id
                )
            ).first()

            if not question:
                return None

            quality = max(0, min(4, int(quality)))
            old_level = question.mastery_level

            if quality >= 3:
                new_level = min(4, old_level + 1)
            elif quality <= 1:
                new_level = max(0, old_level - 1)
            else:
                new_level = old_level

            history = question.review_history or []
            history.append({
                "date": datetime.utcnow().isoformat(),
                "quality": quality,
                "old_level": old_level,
                "new_level": new_level
            })

            question.mastery_level = new_level
            question.review_count = (question.review_count or 0) + 1
            question.last_review_date = datetime.utcnow()
            question.reviewed_at = datetime.utcnow()
            question.review_history = history

            if new_level >= 4:
                question.next_review_date = None
                question.is_mastered = 1
            else:
                question.next_review_date = ReviewService.calculate_next_review(
                    new_level, question.review_count
                )
                question.is_mastered = 0

            session.commit()
            result = question.to_dict()
            return result
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    @staticmethod
    def initialize_review_schedule(user_id):
        session = get_session()
        try:
            questions = session.query(WrongQuestion).filter(
                and_(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.next_review_date == None,
                    WrongQuestion.is_mastered == 0
                )
            ).all()

            now = datetime.utcnow()
            for q in questions:
                q.next_review_date = now + timedelta(days=EBBINGHAUS_INTERVALS[0])
                q.mastery_level = q.mastery_level or 0

            session.commit()
            return len(questions)
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    @staticmethod
    def get_weekly_review_plan(user_id):
        session = get_session()
        try:
            now = datetime.utcnow()
            plan = {}
            for i in range(7):
                day_start, day_end = local_day_bounds_utc_for(i, now)
                key = local_day_key((day_start + timedelta(hours=8)))

                count = session.query(WrongQuestion).filter(
                    and_(
                        WrongQuestion.user_id == user_id,
                        WrongQuestion.is_mastered == 0,
                        WrongQuestion.next_review_date != None,
                        WrongQuestion.next_review_date >= day_start,
                        WrongQuestion.next_review_date < day_end
                    )
                ).count()

                subjects = session.query(
                    WrongQuestion.subject
                ).filter(
                    and_(
                        WrongQuestion.user_id == user_id,
                        WrongQuestion.is_mastered == 0,
                        WrongQuestion.next_review_date != None,
                        WrongQuestion.next_review_date >= day_start,
                        WrongQuestion.next_review_date < day_end
                    )
                ).distinct().all()

                plan[key] = {
                    "count": count,
                    "subjects": [s[0] for s in subjects if s[0]],
                    "is_today": i == 0
                }

            return plan
        finally:
            session.close()


_review_service = None

def get_review_service():
    global _review_service
    if _review_service is None:
        _review_service = ReviewService()
    return _review_service
