"""日期 → 主题轮转表（镜像自 deploy/content/library.py，改内容库时两处同步）。"""

from datetime import date

EPOCH = date(2026, 10, 27)  # Day 1

# (大主题, 小主题zh, 小主题en, category, category_zh)，下标 = (day-1) % 30
ROTATION = [
    ("生活场景", "咖啡馆与寒暄", "Coffee & Small Talk", "life", "生活场景"),
    ("旅行出行", "机场值机", "Airport Check-in", "travel", "旅行出行"),
    ("职场商务", "开会推进", "Running Meetings", "work", "职场商务"),
    ("社交关系", "聚会邀约", "Parties & Invitations", "social", "社交关系"),
    ("购物消费", "讨价还价", "Shopping & Bargains", "shopping", "购物消费"),
    ("健康身体", "看医生", "Seeing a Doctor", "health", "医疗健康"),
    ("沟通表达", "争论反驳", "Making Your Point", "communication", "交流表达"),
    ("教育学习", "课堂讨论", "Class Discussions", "education", "学习教育"),
    ("娱乐文化", "影视讨论", "Movies & TV Shows", "entertainment", "文化娱乐"),
    ("紧急应对", "丢失物品", "Lost & Found", "emergency", "紧急情况"),
    ("生活场景", "餐厅用餐", "Dining Out", "life", "生活场景"),
    ("旅行出行", "酒店入住", "Hotel Check-in", "travel", "旅行出行"),
    ("职场商务", "面试谈薪", "Interviews & Salary", "work", "职场商务"),
    ("社交关系", "约会表达", "Dating & Romance", "social", "社交关系"),
    ("购物消费", "退换货", "Returns & Exchanges", "shopping", "购物消费"),
    ("健康身体", "药房买药", "At the Pharmacy", "health", "医疗健康"),
    ("沟通表达", "电话客服", "Calling Customer Service", "communication", "交流表达"),
    ("教育学习", "图书馆", "At the Library", "education", "学习教育"),
    ("娱乐文化", "音乐演出", "Concerts & Gigs", "entertainment", "文化娱乐"),
    ("紧急应对", "报警求助", "Calling for Help", "emergency", "紧急情况"),
    ("生活场景", "超市采购", "Grocery Shopping", "life", "生活场景"),
    ("旅行出行", "问路与交通", "Directions & Transit", "travel", "旅行出行"),
    ("职场商务", "汇报演示", "Presentations", "work", "职场商务"),
    ("社交关系", "安慰朋友", "Comforting a Friend", "social", "社交关系"),
    ("购物消费", "网购与评价", "Online Shopping", "shopping", "购物消费"),
    ("健康身体", "心理压力", "Stress & Mind", "health", "医疗健康"),
    ("沟通表达", "请求与拒绝", "Asking & Saying No", "communication", "交流表达"),
    ("教育学习", "考试冲刺", "Exam Crunch", "education", "学习教育"),
    ("娱乐文化", "节日习俗", "Holidays & Traditions", "entertainment", "文化娱乐"),
    ("紧急应对", "走散与没电", "Lost Contact & Low Battery", "emergency", "紧急情况"),
]


def rotation_for(day_index: int) -> tuple[int, tuple[str, str, str, str, str]]:
    """day_index（1 起）→ (loop 第几轮, (大主题, 小主题zh, 小主题en, cat, cat_zh))。"""
    if day_index < 1:
        raise ValueError(f"day_index 必须 >= 1，得到 {day_index}")
    day_n = (day_index - 1) % len(ROTATION)
    loop = (day_index - 1) // len(ROTATION)
    return loop, ROTATION[day_n]
