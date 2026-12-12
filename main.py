"""根目录入口：满足作业对 main.py 的要求。

两种启动方式都可以：
    python main.py
    uvicorn main:app --host 0.0.0.0 --port 8001
"""
import os

from src.app import app


def run():
    import uvicorn

    uvicorn.run(
        "main:app",
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", "8001")),
        reload=True,
    )


if __name__ == "__main__":
    run()
