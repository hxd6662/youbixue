from datetime import datetime, timedelta, date
from sqlalchemy import and_, or_
from models.learning import LearningStat
from models.question import WrongQuestion
from database import get_session
from utils.time_utils import local_day_bounds_utc, local_day_bounds_utc_for, local_day_key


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
    def get_review_queue(user_id):
        _, end_of_today = local_day_bounds_utc()
        with get_session() as session:
            questions = session.query(WrongQuestion).filter(
                WrongQuestion.user_id == user_id,
                WrongQuestion.is_mastered == 0,
                or_(WrongQuestion.next_review_date.is_not(None), WrongQuestion.mastery_level == 0),
            ).all()

            due_today = []
            upcoming = []
            for question in questions:
                if question.next_review_date is None or question.next_review_date < end_of_today:
                    due_today.append(question)
                else:
                    upcoming.append(question)

            due_today.sort(key=lambda question: (question.mastery_level, question.next_review_date or datetime.min))
            upcoming.sort(key=lambda question: (question.next_review_date, question.id))
            return {
                "questions": [question.to_dict() for question in due_today],
                "count": len(due_today),
                "upcoming": [
                    {
                        "id": question.id,
                        "question_text": question.question_text,
                        "next_review_date": question.next_review_date.isoformat(),
                    }
                    for question in upcoming
                ],
            }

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

            history = list(question.review_history or [])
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

            # 真实学习行为入库：错题复习自动计入当天学习统计（做题数 +1，评分 >= 2 记为答对）
            today = date.today()
            stat = session.query(LearningStat).filter(
                and_(LearningStat.user_id == user_id, LearningStat.study_date == today)
            ).first()
            correct_increment = 1 if quality >= 2 else 0
            if stat:
                stat.questions_attempted = (stat.questions_attempted or 0) + 1
                stat.questions_correct = (stat.questions_correct or 0) + correct_increment
            else:
                session.add(LearningStat(
                    user_id=user_id,
                    study_date=today,
                    study_minutes=0,
                    questions_attempted=1,
                    questions_correct=correct_increment,
                ))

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
