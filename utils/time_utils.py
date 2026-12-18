"""时间工具：数据库统一存 UTC，业务上的“今天”按北京时间（UTC+8）计算"""
from datetime import datetime, timedelta, timezone

LOCAL_TZ = timezone(timedelta(hours=8))


def local_day_bounds_utc(base: datetime = None):
    """返回本地当天 00:00 与次日 00:00 对应的 UTC naive 时间，用于区间查询"""
    ref = base or datetime.utcnow()
    local = ref.replace(tzinfo=timezone.utc).astimezone(LOCAL_TZ)
    start_local = local.replace(hour=0, minute=0, second=0, microsecond=0)
    end_local = start_local + timedelta(days=1)
    return (
        start_local.astimezone(timezone.utc).replace(tzinfo=None),
        end_local.astimezone(timezone.utc).replace(tzinfo=None),
    )


def local_day_bounds_utc_for(day_offset: int, base: datetime = None):
    """以本地今天为基准，偏移 N 天的 UTC 区间"""
    start, end = local_day_bounds_utc(base)
    return start + timedelta(days=day_offset), end + timedelta(days=day_offset)


def local_day_key(dt_utc: datetime) -> str:
    """UTC 时间转成本地日期字符串 YYYY-MM-DD"""
    if dt_utc is None:
        return ""
    return dt_utc.replace(tzinfo=timezone.utc).astimezone(LOCAL_TZ).strftime("%Y-%m-%d")


def to_local_str(dt_utc: datetime, fmt: str = "%H:%M") -> str:
    if dt_utc is None:
        return ""
    return dt_utc.replace(tzinfo=timezone.utc).astimezone(LOCAL_TZ).strftime(fmt)
