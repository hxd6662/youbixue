import sys
import os
import random
from datetime import datetime, timedelta

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src.storage.database.mysql_db import get_session
from src.models.question import WrongQuestion
from src.models.user import User

subjects = ["语文", "数学", "英语", "物理", "化学", "生物", "历史", "地理", "政治"]
difficulties = ["easy", "medium", "hard"]

question_data = {
    "语文": [
        {
            "question": "下列词语中，加点字读音完全正确的一项是？",
            "correct": "A. 匀称（chèn） 推崇（chóng） 惟妙惟肖（xiào）",
            "user_answer": "B. 匀称（chèng） 推崇（cóng） 惟妙惟肖（xiāo）",
            "knowledge_point": "拼音",
            "analysis": "这道题考查多音字的正确读音。\"称\"在表示均匀时读 chèn，\"崇\"只有 chóng 一个读音，\"肖\"在表示相似时读 xiào。"
        },
        {
            "question": "阅读下面这首诗，回答问题。《静夜思》床前明月光，疑是地上霜。举头望明月，低头思故乡。这首诗表达了诗人怎样的情感？",
            "correct": "表达了诗人对故乡的思念之情。",
            "user_answer": "表达了诗人对月亮的喜爱之情。",
            "knowledge_point": "古诗鉴赏",
            "analysis": "从\"思故乡\"可以看出诗人在异乡思念家乡的情感，这是李白的经典思乡诗。"
        },
        {
            "question": "修改病句：通过这次活动，使我深受教育。",
            "correct": "应改为：通过这次活动，我深受教育。 或：这次活动使我深受教育。",
            "user_answer": "应改为：通过这次活动，让我深受教育。",
            "knowledge_point": "病句修改",
            "analysis": "原句缺少主语，\"通过\"和\"使\"同时使用造成主语残缺，需要删掉其中一个。"
        }
    ],
    "数学": [
        {
            "question": "解方程：2x + 3 = 7",
            "correct": "x = 2",
            "user_answer": "x = 5",
            "knowledge_point": "一元一次方程",
            "analysis": "解题步骤：2x = 7 - 3 → 2x = 4 → x = 2。要注意移项时符号要改变。"
        },
        {
            "question": "一个长方形的周长是24厘米，长是8厘米，宽是多少厘米？",
            "correct": "4厘米",
            "user_answer": "8厘米",
            "knowledge_point": "周长计算",
            "analysis": "周长公式：周长 = 2×(长 + 宽)，所以宽 = 周长÷2 - 长 = 24÷2 - 8 = 4厘米。"
        },
        {
            "question": "计算：(-3) × 4 + (-24) ÷ 6",
            "correct": "-16",
            "user_answer": "0",
            "knowledge_point": "有理数运算",
            "analysis": "按照运算顺序，先乘除后加减：(-3)×4=-12，(-24)÷6=-4，最后-12+(-4)=-16。"
        }
    ],
    "英语": [
        {
            "question": "选择填空：I ___ to school every day.",
            "correct": "A. go",
            "user_answer": "B. goes",
            "knowledge_point": "一般现在时",
            "analysis": "主语I是第一人称单数，在一般现在时中动词用原形，所以选go。"
        },
        {
            "question": "改错：She can sings very well.",
            "correct": "She can sing very well.",
            "user_answer": "She cans sing very well.",
            "knowledge_point": "情态动词",
            "analysis": "情态动词can后面要接动词原形，所以sings要改为sing。"
        },
        {
            "question": "翻译：这本书很有趣。",
            "correct": "This book is very interesting.",
            "user_answer": "This book is very interested.",
            "knowledge_point": "形容词辨析",
            "analysis": "interesting表示\"有趣的\"，用来形容事物；interested表示\"感兴趣的\"，用来形容人。"
        }
    ],
    "物理": [
        {
            "question": "一个物体在10秒内移动了50米，它的平均速度是多少？",
            "correct": "5 m/s",
            "user_answer": "10 m/s",
            "knowledge_point": "速度计算",
            "analysis": "平均速度 = 总路程 ÷ 总时间 = 50m ÷ 10s = 5 m/s。"
        },
        {
            "question": "下列关于力的说法正确的是？",
            "correct": "力是物体对物体的作用",
            "user_answer": "只有相互接触的物体才会产生力",
            "knowledge_point": "力的概念",
            "analysis": "力是物体间的相互作用，不接触的物体也能产生力，比如磁铁之间的吸引力。"
        },
        {
            "question": "一质量为2kg的物体，重力是多少？(g=10N/kg)",
            "correct": "20N",
            "user_answer": "2N",
            "knowledge_point": "重力计算",
            "analysis": "重力公式：G = mg = 2kg × 10N/kg = 20N。"
        }
    ],
    "化学": [
        {
            "question": "水的化学式是？",
            "correct": "H₂O",
            "user_answer": "HO₂",
            "knowledge_point": "化学式",
            "analysis": "水由2个氢原子和1个氧原子组成，所以化学式是H₂O。"
        },
        {
            "question": "下列变化属于化学变化的是？",
            "correct": "纸张燃烧",
            "user_answer": "冰块融化",
            "knowledge_point": "物质变化",
            "analysis": "化学变化会产生新物质，燃烧会产生新物质，属于化学变化；融化只是状态变化，没有新物质生成。"
        },
        {
            "question": "氧气的化学式是？",
            "correct": "O₂",
            "user_answer": "O",
            "knowledge_point": "化学式",
            "analysis": "氧气是双原子分子，化学式为O₂。"
        }
    ],
    "生物": [
        {
            "question": "细胞的控制中心是？",
            "correct": "细胞核",
            "user_answer": "细胞质",
            "knowledge_point": "细胞结构",
            "analysis": "细胞核含有遗传物质，是细胞生命活动的控制中心。"
        },
        {
            "question": "植物进行光合作用的主要器官是？",
            "correct": "叶",
            "user_answer": "根",
            "knowledge_point": "光合作用",
            "analysis": "叶片含有叶绿体，是进行光合作用的主要场所。"
        },
        {
            "question": "下列哪个是生态系统中的生产者？",
            "correct": "绿色植物",
            "user_answer": "动物",
            "knowledge_point": "生态系统",
            "analysis": "生产者主要是绿色植物，能通过光合作用制造有机物。"
        }
    ],
    "历史": [
        {
            "question": "中国第一个统一的封建王朝是？",
            "correct": "秦朝",
            "user_answer": "汉朝",
            "knowledge_point": "中国古代史",
            "analysis": "公元前221年，秦始皇统一六国，建立了中国历史上第一个统一的多民族封建国家。"
        },
        {
            "question": "唐朝的开国皇帝是？",
            "correct": "李渊",
            "user_answer": "李世民",
            "knowledge_point": "中国古代史",
            "analysis": "618年，李渊建立唐朝，定都长安，是为唐高祖。"
        },
        {
            "question": "鸦片战争发生在哪一年？",
            "correct": "1840年",
            "user_answer": "1894年",
            "knowledge_point": "中国近代史",
            "analysis": "1840年，英国发动鸦片战争，是中国近代史的开端。"
        }
    ],
    "地理": [
        {
            "question": "世界上最大的洋是？",
            "correct": "太平洋",
            "user_answer": "大西洋",
            "knowledge_point": "世界地理",
            "analysis": "太平洋是世界上面积最大的大洋。"
        },
        {
            "question": "中国的首都是？",
            "correct": "北京",
            "user_answer": "上海",
            "knowledge_point": "中国地理",
            "analysis": "北京是中华人民共和国的首都。"
        },
        {
            "question": "地球自转的方向是？",
            "correct": "自西向东",
            "user_answer": "自东向西",
            "knowledge_point": "地球运动",
            "analysis": "地球自转方向是自西向东，这导致了昼夜交替现象。"
        }
    ],
    "政治": [
        {
            "question": "我国的根本政治制度是？",
            "correct": "人民代表大会制度",
            "user_answer": "民族区域自治制度",
            "knowledge_point": "政治制度",
            "analysis": "人民代表大会制度是我国的根本政治制度，是人民当家作主的重要途径和最高实现形式。"
        },
        {
            "question": "社会主义核心价值观中，属于国家层面的价值目标是？",
            "correct": "富强、民主、文明、和谐",
            "user_answer": "自由、平等、公正、法治",
            "knowledge_point": "核心价值观",
            "analysis": "社会主义核心价值观国家层面是富强、民主、文明、和谐；社会层面是自由、平等、公正、法治；个人层面是爱国、敬业、诚信、友善。"
        },
        {
            "question": "我国的国家性质是？",
            "correct": "人民民主专政的社会主义国家",
            "user_answer": "资本主义国家",
            "knowledge_point": "国家性质",
            "analysis": "我国宪法规定，中华人民共和国是工人阶级领导的、以工农联盟为基础的人民民主专政的社会主义国家。"
        }
    ]
}

def get_or_create_test_user():
    session = get_session()
    user = session.query(User).filter(User.username == "testuser").first()
    if not user:
        user = User(
            username="testuser",
            email="test@example.com",
            hashed_password="fakehash123"
        )
        session.add(user)
        session.commit()
        session.refresh(user)
    session.close()
    return user

def generate_wrong_questions(user_id):
    session = get_session()
    
    # 幂等：已存在的题目直接跳过，不再清空整张表，避免误删真实数据
    existing_texts = {
        text for (text,) in session.query(WrongQuestion.question_text).filter(
            WrongQuestion.user_id == user_id
        ).all()
    }
    
    questions = []
    
    for subject, subject_questions in question_data.items():
        for q_data in subject_questions:
            if q_data["question"] in existing_texts:
                continue
            difficulty = random.choice(difficulties)
            review_count = random.randint(0, 3)
            is_mastered = 1 if review_count >= 3 and random.random() > 0.3 else 0
            
            created_at = datetime.utcnow() - timedelta(days=random.randint(1, 30))
            reviewed_at = created_at + timedelta(days=random.randint(1, 10)) if review_count > 0 else None
            
            question = WrongQuestion(
                user_id=user_id,
                question_text=q_data["question"],
                correct_answer=q_data["correct"],
                user_answer=q_data["user_answer"],
                knowledge_point=q_data["knowledge_point"],
                subject=subject,
                difficulty=difficulty,
                analysis=q_data["analysis"],
                tags=[subject, q_data["knowledge_point"]],
                review_count=review_count,
                is_mastered=is_mastered,
                created_at=created_at,
                reviewed_at=reviewed_at
            )
            
            questions.append(question)
            session.add(question)
    
    session.commit()
    print(f"新增 {len(questions)} 道错题（已存在 {len(existing_texts)} 道，已跳过）")
    
    print("\n本次各学科错题数量统计：")
    for subject in subjects:
        count = sum(1 for q in questions if q.subject == subject)
        print(f"  {subject}: {count} 道")
    
    session.close()
    return questions

if __name__ == "__main__":
    print("开始生成错题虚拟数据...")
    user = get_or_create_test_user()
    generate_wrong_questions(user.id)
    print("\n完成！")