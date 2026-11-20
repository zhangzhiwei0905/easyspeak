"""Canonical major theme categories shared by learning and practice features."""

CATEGORY_LABELS = {
    "life": "生活场景",
    "travel": "旅行出行",
    "work": "职场商务",
    "social": "社交关系",
    "shopping": "购物消费",
    "health": "医疗健康",
    "education": "学习教育",
    "communication": "电话邮件",
    "emergency": "紧急情况",
    "entertainment": "文化娱乐",
}

SPEAKING_CATEGORY_DESCRIPTIONS = {
    "life": "租房、家务、日程和日常沟通",
    "travel": "机场、酒店、问路和交通出行",
    "work": "同事沟通、会议、请假和工作安排",
    "social": "邀约、寒暄、道歉和关系沟通",
    "shopping": "询价、退换、付款和购物需求",
    "health": "挂号、症状、用药和就医沟通",
    "education": "课堂、作业、考试和校园沟通",
    "communication": "电话、邮件、留言和线上沟通",
    "emergency": "求助、报警、丢失物品和突发情况",
    "entertainment": "电影、音乐、活动、兴趣和休闲",
}

CATEGORY_ORDER = {key: index for index, key in enumerate(CATEGORY_LABELS)}
