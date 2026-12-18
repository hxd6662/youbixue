# 优必学

## Windows 本地运行

在项目根目录打开 PowerShell，首次运行使用 Python 3.13 创建虚拟环境。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe .\scripts\start_local.py
```

后续只运行最后一行。端口占用时先设置 `$env:PORT='8003'`，再启动并使用终端显示的网址。

- 展示首页 http://127.0.0.1:8001/v3/
- 学习平台 http://127.0.0.1:8001/bootstrap/
- 管理后台 http://127.0.0.1:8001/admin/login
- SQLAdmin http://127.0.0.1:8001/sqladmin/login

本地启动脚本使用 SQLite，首次创建管理员时在终端显示登录信息。仅限本机演示。各自注册测试账号。数据库、用户图片、密钥和虚拟环境不随 Git 同步。云端 AI 与识别服务需自行按 .env.example 配置 .env。

## 测试与迁移

```powershell
python -m pytest -q tests     # 白盒 + 接口契约测试（临时 SQLite，不污染 .local 数据）
python scripts/migrate_db.py  # 旧库升级：幂等补齐迁移字段/索引（MySQL 与 SQLite 通用）
```

## 目录

| 路径 | 用途 |
|---|---|
| main.py | FastAPI 入口，直接启动默认使用 MySQL 配置 |
| database.py | 数据库连接、会话与建表（SQLModel 基类） |
| models/ | SQLModel 数据模型（10 张业务表） |
| routers/ | 业务路由、后台路由 |
| services/ | AI、识别、复习等业务服务 |
| templates/admin/ | Jinja2 后台模板（模板继承） |
| templates/frontend/ | Jinja2 前台模板（base.html + bootstrap.html + v3.html 继承） |
| static/bootstrap/ | 学习平台前端静态资源 |
| static/v3/ | 展示首页静态资源 |
| src/ | 应用组装与 SQLAdmin 配置 |
| scripts/ | 本地启动、统一迁移与示例数据脚本 |
| tests/ | pytest 白盒与接口契约测试 |
| utils/ | 公共工具 |
