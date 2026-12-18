import asyncio
import json
import os
from typing import AsyncGenerator, List, Optional
from dotenv import load_dotenv

try:
    from openai import AsyncOpenAI, OpenAIError
    HAS_OPENAI = True
except ImportError:
    HAS_OPENAI = False
    AsyncOpenAI = None
    OpenAIError = Exception

load_dotenv()

ANIMATION_SYSTEM_PROMPT = """你是一位教学动画设计师。请围绕「{{topic}}」生成一段可以直接播放的网页教学动画。

要求：
1. 像一段完整播放的短视频：自动开始、自动推进，不需要任何点击或交互按钮。
2. 使用 html + css + js + svg 实现，全部内联，禁止引用任何外部 CDN、字体、图片或视频链接。
3. 页面宽度 100%，高度 500px，浅色配色，视觉精致、有设计感。
4. 知识点必须准确，用分步动画把过程讲清楚，并配中英双语旁白字幕。
5. 保证元素布局正确，不穿模、不遮挡字幕、不越界。
6. 只输出完整 HTML 代码，不要 Markdown 代码围栏，不要任何解释文字。"""


class AnimationService:
    """根据知识点文本生成可播放的教学动画（HTML）。

    默认使用 DeepSeek（与项目其他 LLM 能力一致），
    若未配置 DEEPSEEK_API_KEY_ANIMATION，则回退到 DashScope。
    """

    def __init__(self):
        deepseek_key = os.getenv("DEEPSEEK_API_KEY_ANIMATION")
        self.is_deepseek = bool(deepseek_key)
        # 动画任务输出很长，关闭思考链可避免 token 被推理过程耗尽
        self.reasoning_effort = os.getenv("ANIMATION_REASONING_EFFORT", "none")

        if deepseek_key:
            default_base = "https://api.deepseek.com"
            default_model = os.getenv("DEEPSEEK_MODEL", "deepseek-flash")
        else:
            deepseek_key = os.getenv("DASHSCOPE_API_KEY") or os.getenv("QWEN_API_KEY")
            default_base = os.getenv("DASHSCOPE_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1")
            default_model = "qwen-plus"

        self.api_key = deepseek_key
        self.base_url = os.getenv("ANIMATION_BASE_URL", default_base)
        self.model = os.getenv("ANIMATION_MODEL", default_model)
        self.client = None

        if HAS_OPENAI and self.api_key:
            self.client = AsyncOpenAI(
                api_key=self.api_key,
                base_url=self.base_url,
                timeout=180.0,
                max_retries=1
            )

    def is_available(self):
        return self.client is not None

    def _reasoning_kwargs(self) -> dict:
        if self.is_deepseek and self.reasoning_effort:
            return {"reasoning_effort": self.reasoning_effort}
        return {}

    def _build_messages(self, topic: str, history: Optional[List[dict]] = None) -> list:
        return [
            {"role": "system", "content": ANIMATION_SYSTEM_PROMPT.replace("{{topic}}", topic)},
            *(history or []),
            {"role": "user", "content": topic},
        ]

    async def generate_animation_stream(
        self,
        topic: str,
        history: Optional[List[dict]] = None
    ) -> AsyncGenerator[str, None]:
        if not self.is_available():
            yield json.dumps({"error": "Animation service is not available"}, ensure_ascii=False)
            return

        try:
            response = await self.client.chat.completions.create(
                model=self.model,
                messages=self._build_messages(topic, history),
                stream=True,
                temperature=0.7,
                max_tokens=8192,
                **self._reasoning_kwargs()
            )

            async for chunk in response:
                if not chunk.choices:
                    continue
                token = chunk.choices[0].delta.content or ""
                if token:
                    yield json.dumps({"token": token}, ensure_ascii=False)
                    await asyncio.sleep(0)

            yield json.dumps({"event": "[DONE]"}, ensure_ascii=False)

        except OpenAIError as e:
            yield json.dumps({"error": str(e)}, ensure_ascii=False)

    async def generate_animation(
        self,
        topic: str,
        history: Optional[List[dict]] = None
    ) -> str:
        if not self.is_available():
            return "抱歉，动画生成服务不可用"

        try:
            response = await self.client.chat.completions.create(
                model=self.model,
                messages=self._build_messages(topic, history),
                stream=False,
                temperature=0.7,
                max_tokens=8192,
                **self._reasoning_kwargs()
            )
            return response.choices[0].message.content or ""
        except OpenAIError as e:
            return f"抱歉，发生了一些问题：{str(e)}"


_animation_service = None


def get_animation_service() -> AnimationService:
    global _animation_service
    if _animation_service is None:
        _animation_service = AnimationService()
    return _animation_service
