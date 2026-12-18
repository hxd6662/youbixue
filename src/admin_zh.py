"""SQLAdmin 0.34 未内置简体中文，在应用侧注册中文翻译。"""
from gettext import NullTranslations

from sqladmin import i18n


MESSAGES = {
    "Please correct the errors below.": "请修正下方错误。",
    "Validation error": "校验失败", "List": "列表", "Details": "详情",
    "Create": "新建", "Edit": "编辑", "Delete": "删除", "Export": "导出",
    "Import": "导入", "Access": "访问", "Page": "页面", "Permissions": "权限",
    "You are not allowed to grant: %(permissions)s": "无权授予以下权限：%(permissions)s",
    "New %(name)s": "新增%(name)s", "Cancel": "取消", "Save": "保存",
    "Save and continue editing": "保存并继续编辑", "Save and add another": "保存并继续新增",
    "Column": "字段", "Value": "内容", "Go Back": "返回", "Edit %(name)s": "编辑%(name)s",
    "Save as new": "另存为新记录", "Logout": "退出登录", "Language": "语言",
    "Import CSV": "导入 CSV", "You are not authorized to view these records.": "无权查看这些记录。",
    "Actions": "批量操作", "Delete selected items": "删除选中记录", "Search": "搜索",
    "Select all": "全选", "Select item": "选择记录", "View": "查看",
    "Showing %(start)s to %(end)s of %(count)s items": "第 %(start)s 至 %(end)s 条，共 %(count)s 条",
    "prev": "上一页", "next": "下一页", "Show": "每页显示", "%(size)s / Page": "%(size)s 条",
    "Filters": "筛选", "Login to %(title)s": "登录%(title)s", "Username": "用户名",
    "Enter username": "请输入用户名", "Password": "密码", "Login": "登录",
    "Close": "关闭", "Done": "完成", "Clear filter": "清除筛选", "Apply Filter": "应用筛选",
    "Please confirm": "请确认", "This will permanently delete %(name)s %(pk)s?": "确定永久删除%(name)s %(pk)s 吗？",
    "The request failed": "请求失败", "Yes": "确定", "Choose CSV file": "选择 CSV 文件",
    "No file selected": "未选择文件", "Skip invalid rows and continue import": "跳过无效行并继续导入",
    "Import progress": "导入进度", "%(processed)s/%(total)s rows processed": "已处理 %(processed)s/%(total)s 行",
    "Import result": "导入结果", "Missed rows": "未导入的行", "Download CSV": "下载 CSV",
    "Download TXT": "下载 TXT", "Refresh list": "刷新列表",
}


class ChineseTranslations(NullTranslations):
    def gettext(self, message):
        return MESSAGES.get(message, message)


def chinese_config():
    """返回中文 i18n 配置；环境缺少 babel 时返回 None，SQLAdmin 降级为英文界面但不影响启动。"""
    I18nConfig = getattr(i18n, "I18nConfig", None)
    translations = getattr(i18n, "translations", None)
    if I18nConfig is None or not isinstance(translations, dict):
        return None
    try:
        translations["zh_CN"] = ChineseTranslations()
        return I18nConfig(
            default_locale="zh_CN",
            language_header_name=None,
            language_cookie_name=None,
        )
    except Exception:
        return None
