#!/usr/bin/env python3
"""向 EasySpeak 后端批量导入每日学习内容。

用法（在服务器上跑最稳）：
    python3 import-content.py --base http://127.0.0.1:8000/api/v1 --key $ADMIN_API_KEY

按日期 upsert，重复执行安全。内容维护在下方 CONTENT 列表里，按需增改后再跑。
"""
import argparse
import json
import sys
import urllib.request


def P(phrase, meaning, explanation, ex_en, ex_cn, source):
    return {
        "phrase": phrase,
        "meaning": meaning,
        "explanation": explanation,
        "examples": [{"en": ex_en, "cn": ex_cn}],
        "source": source,
    }


def W(word, phonetic, pos, meaning, example, usage, ctx, ctx_meaning):
    return {
        "word": word,
        "phonetic": phonetic,
        "part_of_speech": pos,
        "meaning": meaning,
        "example": example,
        "usage_note": usage,
        "context_meanings": [{"context": ctx, "meaning": ctx_meaning}],
    }


CONTENT = [
    {
        "date": "2026-10-21", "theme_zh": "餐厅用餐", "theme_en": "Dining Out",
        "category": "life", "category_zh": "生活场景",
        "introduction": "从等位、点单到结账，把一顿饭吃明白的完整表达。",
        "practice_tips": "熟度从 rare 到 well-done 五档，先记住自己常吃的那档怎么说。",
        "phrases": [
            P("Could we get a table for two, please?", "我们能要一张两人桌吗？",
              "到店第一句，get a table 指「安排座位」，人数随口换。",
              "Could we get a table for two, please?", "我们能要一张两人桌吗？", "餐厅开场"),
            P("I'll have the steak, medium rare, please.", "我要一份牛排，三分熟。",
              "I'll have + 菜品是最地道的点单句式，比 I want 礼貌得多。",
              "I'll have the salmon, please.", "我要一份三文鱼，谢谢。", "点单句式"),
            P("Could we get the check, please?", "麻烦给我们账单。",
              "美式说 the check，英式说 the bill，结账必用。",
              "Could we get the check, please?", "麻烦给我们账单，谢谢。", "结账"),
        ],
        "words": [
            W("appetizer", "/ˈæpɪtaɪzər/", "n.", "开胃菜", "A few appetizers to share would be nice.",
              "与 main course（主菜）、dessert（甜点）构成完整三道式。", "餐厅", "前菜/头盘"),
            W("refill", "/ˈriːfɪl/", "n./v.", "续杯", "Can I get a refill on my soda?",
              "美国快餐店常免费续杯，可以问一句 Is refill free?", "快餐", "免费续杯"),
            W("portion", "/ˈpɔːrʃn/", "n.", "（食物的）一份", "The portions here are huge.",
              "复数 portions 常用来评价餐厅分量大小。", "点评", "分量"),
            W("tip", "/tɪp/", "n./v.", "小费；给小费", "Leave a 15-20% tip in the US.",
              "美国用餐小费约为税前账单的 15-20%。", "结账", "小费"),
        ],
    },
    {
        "date": "2026-10-22", "theme_zh": "购物退换", "theme_en": "Returns and Exchanges",
        "category": "shopping", "category_zh": "购物消费",
        "introduction": "买到不合适的别将就，退货换货的表达一次学会。",
        "practice_tips": "退换三件套：receipt（小票）、refund（退款）、exchange（换货），进场前默念一遍。",
        "phrases": [
            P("I'd like to return this, please.", "我想退掉这个。",
              "return 表示退货，店员大概率回问 Do you have the receipt?",
              "I'd like to return this jacket.", "我想退掉这件夹克。", "退货开场"),
            P("It doesn't fit quite right.", "它不太合身。",
              "fit 专指尺寸合身，big/small/smaller size 都能接在这句后面。",
              "It doesn't fit quite right. Do you have a smaller one?", "它不太合身，有小一号的吗？", "说明原因"),
            P("Could I exchange it for a larger size?", "能换一个大一号的吗？",
              "exchange A for B 换货句式，比 return 更常用于尺码问题。",
              "Could I exchange it for a larger size?", "能帮我换一个大一号的吗？", "换货"),
        ],
        "words": [
            W("receipt", "/rɪˈsiːt/", "n.", "收据，小票", "Keep the receipt in case you want to return it.",
              "注意 p 不发音。", "消费", "凭证"),
            W("refund", "/ˈriːfʌnd/", "n./v.", "退款", "I'd like a full refund, please.",
              "常见搭配 get/issue a refund。", "售后", "全额退款"),
            W("browse", "/braʊz/", "v.", "随便看看", "I'm just browsing, thanks.",
              "店员上前搭话时的万能回应，意思是先自己看看。", "逛街", "婉拒导购"),
            W("defect", "/ˈdiːfekt/", "n.", "瑕疵，缺陷", "It has a small defect on the sleeve.",
              "商品质量问题的正式说法，退换货理由更充分。", "售后", "质量问题"),
        ],
    },
    {
        "date": "2026-10-23", "theme_zh": "问路指路", "theme_en": "Asking for Directions",
        "category": "travel", "category_zh": "旅行出行",
        "introduction": "在国外不迷路的底气：问得出口，也听得懂回答。",
        "practice_tips": "听懂回答比提问更难，重点抓 left/right、blocks、traffic light 这几个词。",
        "phrases": [
            P("Excuse me, how do I get to the train station?", "打扰一下，去火车站怎么走？",
              "how do I get to + 地点，问路万能句。",
              "Excuse me, how do I get to the museum?", "打扰一下，去博物馆怎么走？", "问路开场"),
            P("Is it within walking distance?", "走路能到吗？",
              "within walking distance 表示步行可达，判断要不要打车。",
              "Is the hotel within walking distance?", "酒店走路能到吗？", "确认距离"),
            P("Turn left at the second traffic light.", "在第二个红绿灯左转。",
              "turn left/right at + 地标，指路回答的标准结构。",
              "Turn left at the second traffic light.", "在第二个红绿灯左转。", "指路回答"),
        ],
        "words": [
            W("intersection", "/ˌɪntərˈsekʃn/", "n.", "十字路口", "Turn right at the next intersection.",
              "美式常用，英式多说 crossroads。", "交通", "路口"),
            W("block", "/blɑːk/", "n.", "街区", "It's two blocks down the street.",
              "美式问路高频：go straight for two blocks 直走两个街区。", "问路", "街区距离"),
            W("landmark", "/ˈlændmɑːrk/", "n.", "地标", "The hotel is next to a famous landmark.",
              "靠地标定位最直观，听回答时留意。", "导航", "参照物"),
            W("commute", "/kəˈmjuːt/", "n./v.", "通勤", "My daily commute takes about 40 minutes.",
              "本地人聊日常的高频词。", "城市生活", "上下班"),
        ],
    },
    {
        "date": "2026-10-24", "theme_zh": "健身房", "theme_en": "At the Gym",
        "category": "health", "category_zh": "医疗健康",
        "introduction": "从问器械用法到约保护，健身房社交与训练的表达。",
        "practice_tips": "sets（组）× reps（次）是训练计划的通用语言，听懂教练安排全靠它。",
        "phrases": [
            P("How does this machine work?", "这台器械怎么用？",
              "请教器械用法最直接的一句，配手势指一下即可。",
              "Excuse me, how does this machine work?", "打扰一下，这台器械怎么用？", "请教用法"),
            P("Could you spot me for a second?", "能帮我保护一下吗？",
              "spot 是健身黑话，特指大重量卧推时站在旁边保护。",
              "Could you spot me for a second?", "能帮我保护一下吗？", "请求保护"),
            P("I'm warming up before my workout.", "我在训练前热身。",
              "warm up 热身，cool down 放松整理，一对反义短语。",
              "I'm warming up before my workout.", "我在训练前热身。", "训练流程"),
        ],
        "words": [
            W("treadmill", "/ˈtredmɪl/", "n.", "跑步机", "There's always a queue for the treadmills.",
              "gym 常驻器械，跑步机上还叫 run on the treadmill。", "器械", "有氧区"),
            W("rep", "/rep/", "n.", "次数（repetition 缩写）", "Do three sets of ten reps.",
              "三组十次 = three sets of ten reps。", "训练计划", "组次数"),
            W("sore", "/sɔːr/", "adj.", "（肌肉）酸痛", "My legs are still sore from squats.",
              "练完第二天酸 = sore，不是 pain（疼痛）。", "身体感受", "训练反应"),
            W("endurance", "/ɪnˈdʊrəns/", "n.", "耐力", "Running builds endurance.",
              "与 strength（力量）相对的另一半训练目标。", "训练目标", "有氧能力"),
        ],
    },
    {
        "date": "2026-10-25", "theme_zh": "咖啡点单", "theme_en": "Ordering at a Café",
        "category": "life", "category_zh": "生活场景",
        "introduction": "从选杯型、换奶到加糖打包，一次说清点单全流程。",
        "practice_tips": "for here or to go（堂食还是带走）几乎是必问题，提前想好答案。",
        "phrases": [
            P("I'd like a latte, please.", "我想要一杯拿铁。",
              "最基础点单句式，would like 后直接接饮品。",
              "I'd like a latte, please.", "我想要一杯拿铁，谢谢。", "点单基础"),
            P("Could I get it with oat milk?", "可以换成燕麦奶吗？",
              "get it with + 原料，替换配方（奶/糖浆）的万能结构。",
              "Could I get it with oat milk?", "可以帮我换成燕麦奶吗？", "换配方"),
            P("That'll be all, thanks.", "就这些，谢谢。",
              "点单收尾句，表示不再加点，店员就会开始结账。",
              "That'll be all, thanks.", "就这些，谢谢。", "收尾"),
        ],
        "words": [
            W("barista", "/bəˈriːstə/", "n.", "咖啡师", "The barista drew a leaf on my latte.",
              "源自意大利语，比 coffee maker 专业。", "咖啡馆", "咖啡师"),
            W("espresso", "/eˈspresoʊ/", "n.", "浓缩咖啡", "One espresso, please.",
              "拿铁、美式、澳白共用的基底，单点也很常见。", "咖啡", "基底"),
            W("blend", "/blend/", "n./v.", "拼配；混合", "Their house blend is excellent.",
              "house blend 指店里招牌拼配豆。", "咖啡豆", "拼配"),
            W("decaf", "/ˈdiːkæf/", "n.", "无咖啡因咖啡", "Make it a decaf, please.",
              "decaffeinated 的口语缩写，下午晚些点单常用。", "点单", "去因"),
        ],
    },
    {
        "date": "2026-10-26", "theme_zh": "机场值机", "theme_en": "Airport Check-in",
        "category": "travel", "category_zh": "旅行出行",
        "introduction": "值机选座、问航班状态、找登机口，赶飞机的全套表达。",
        "practice_tips": "先想清楚自己是 window 派还是 aisle 派，被问选座时不卡壳。",
        "phrases": [
            P("I'd like a window seat, please.", "我想要一个靠窗的座位。",
              "值机选座：window seat 靠窗 / aisle seat 靠过道。",
              "I'd like a window seat, please.", "我想要一个靠窗的座位，谢谢。", "选座"),
            P("Is there any delay for flight CA123?", "CA123 航班有延误吗？",
              "问航班状态的标准句式，报航班号即可。",
              "Is there any delay for flight CA123?", "CA123 航班有延误吗？", "航班状态"),
            P("Where is the boarding gate?", "登机口在哪里？",
              "boarding gate 登机口，boarding pass 登机牌，一对必背词。",
              "Where is the boarding gate?", "请问登机口在哪里？", "找登机口"),
        ],
        "words": [
            W("aisle", "/aɪl/", "n.", "过道；靠过道座位", "I prefer an aisle seat.",
              "注意 s 不发音，与 I'll 同音。", "选座", "过道位"),
            W("layover", "/ˈleɪoʊvər/", "n.", "中转停留", "We have a four-hour layover in Tokyo.",
              "美式说法，英式常用 stopover。", "转机", "中转时间"),
            W("customs", "/ˈkʌstəmz/", "n.", "海关", "Nothing to declare at customs.",
              "go through customs 过海关，declare 申报。", "入境", "海关"),
            W("departures", "/dɪˈpɑːrtʃərz/", "n.", "出发（航班/区域）", "Check the departures board.",
              "机场大屏叫 departures board，与 arrivals 相对。", "机场", "出发层"),
        ],
    },
    {
        "date": "2026-10-27", "theme_zh": "酒店入住", "theme_en": "Hotel Check-in",
        "category": "travel", "category_zh": "旅行出行",
        "introduction": "报预订、提前入住、延迟退房，前台对话不再慌。",
        "practice_tips": "把「预订名 + 日期 + 房型」三要素连成一句话，前台一步到位帮你办好。",
        "phrases": [
            P("I have a reservation under Zhang.", "我用 Zhang 的名字订了房。",
              "under + 姓氏，报预订信息的标准说法。",
              "I have a reservation under Zhang.", "我用 Zhang 的名字订了房。", "报预订"),
            P("Is early check-in possible?", "可以提前入住吗？",
              "标准入住时间多为 15:00，想提前到店就这么问。",
              "Is early check-in possible?", "可以提前入住吗？", "提前入住"),
            P("Could I get a late checkout, please?", "可以延迟退房吗？",
              "退房时间多为 11:00-12:00，延迟常需加收或会员权益。",
              "Could I get a late checkout, please?", "可以帮我安排延迟退房吗？", "延迟退房"),
        ],
        "words": [
            W("amenity", "/əˈmenəti/", "n.", "便利设施", "The gym is a free amenity for guests.",
              "酒店介绍高频词，常以复数 amenities 出现。", "酒店", "设施服务"),
            W("vacancy", "/ˈveɪkənsi/", "n.", "空房", "Do you have any vacancies for tonight?",
              "问空房用复数 vacancies。", "前台", "有空房"),
            W("deposit", "/dɪˈpɑːzɪt/", "n.", "押金", "We need a deposit of 200 yuan.",
              "put down a deposit 交押金，退房退还。", "入住", "押金"),
            W("concierge", "/ˌkɑːnsiˈerʒ/", "n.", "礼宾部", "Ask the concierge to book a taxi.",
              "源自法语，订餐厅/叫车/寄存行李都找他们。", "酒店服务", "礼宾"),
        ],
    },
    {
        "date": "2026-10-28", "theme_zh": "看医生", "theme_en": "Seeing a Doctor",
        "category": "health", "category_zh": "医疗健康",
        "introduction": "描述症状、问用药方法，就医最关键的三句话。",
        "practice_tips": "症状 + 起始时间是最小信息单元：I've had a ... since ...，医生最爱听。",
        "phrases": [
            P("I've had a headache since yesterday.", "我从昨天开始头疼。",
              "现在完成时 + since 描述症状起始时间，信息最完整。",
              "I've had a sore throat since Monday.", "我从周一开始嗓子疼。", "描述症状"),
            P("Is it something serious?", "严重吗？",
              "表达担忧的委婉问法，比 Is it serious? 语气更软。",
              "Is it something serious?", "这个严重吗？", "表达担忧"),
            P("How should I take this medicine?", "这个药怎么吃？",
              "take medicine 服药，答案会围绕频率（twice a day）和饭前饭后。",
              "How should I take this medicine?", "这个药我该怎么服用？", "问用药"),
        ],
        "words": [
            W("symptom", "/ˈsɪmptəm/", "n.", "症状", "What are your symptoms?",
              "描述病情的第一步：认识并会拼这个词。", "问诊", "症状"),
            W("prescription", "/prɪˈskrɪpʃn/", "n.", "处方", "I need to renew my prescription.",
              "refill a prescription 续方取药。", "药房", "处方"),
            W("dosage", "/ˈdoʊsɪdʒ/", "n.", "剂量", "Check the dosage on the label.",
              "与 dose（一剂）同源，说明书高频词。", "用药", "剂量"),
            W("appointment", "/əˈpɔɪntmənt/", "n.", "预约", "I'd like to make an appointment.",
              "make/cancel an appointment 约/取消预约。", "挂号", "预约"),
        ],
    },
    {
        "date": "2026-10-29", "theme_zh": "电话客服", "theme_en": "Calling Customer Service",
        "category": "communication", "category_zh": "电话邮件",
        "introduction": "打电话报问题、请对方说慢点、约定回电，电话场景三板斧。",
        "practice_tips": "听不清就大方说 Could you speak up a little? 硬猜更容易误事。",
        "phrases": [
            P("I'm calling about my order.", "我打来是想问我的订单。",
              "开场说明来意，客服最省事的第一句。",
              "Hi, I'm calling about my order.", "你好，我打来是想问我的订单。", "来电开场"),
            P("Could you speak up a little?", "能大点声吗？",
              "speak up 提高音量；再说慢点用 speak more slowly。",
              "Sorry, could you speak up a little?", "抱歉，能大点声吗？", "请求重复"),
            P("Let me check and call you back.", "我确认一下再回电给你。",
              "电话场景的标准缓冲句，给自己留出查证时间。",
              "Let me check and call you back in ten minutes.", "我确认一下，十分钟后回电给你。", "约定回电"),
        ],
        "words": [
            W("hotline", "/ˈhɑːtlaɪn/", "n.", "热线", "Call the customer service hotline.",
              "客服热线的通用说法。", "客服", "服务热线"),
            W("representative", "/ˌreprɪˈzentətɪv/", "n.", "客服代表", "A representative will be with you shortly.",
              "电话排队必听词，口语简称 rep。", "排队", "人工客服"),
            W("inquiry", "/ˈɪnkwəri/", "n.", "咨询，询问", "Thank you for your inquiry.",
              "邮件和客服的高频结尾用语。", "沟通", "来函咨询"),
            W("escalate", "/ˈeskəleɪt/", "v.", "（问题）升级上报", "Can you escalate this issue?",
              "一线解决不了时要求升级处理。", "投诉", "升级处理"),
        ],
    },
    {
        "date": "2026-10-30", "theme_zh": "职场开会", "theme_en": "Work Meetings",
        "category": "work", "category_zh": "职场商务",
        "introduction": "开场、过方案、约后续，把一场英文会开得体面。",
        "practice_tips": "circle back 和 follow-up 是会后的灵魂：当场没定的事都靠这两个词接住。",
        "phrases": [
            P("Let's get started, shall we?", "我们开始吧？",
              "会议开场常用提议，shall we 让语气更柔和。",
              "Alright, let's get started, shall we?", "好，我们开始吧？", "会议开场"),
            P("Could you walk us through the plan?", "能带我们过一遍方案吗？",
              "walk through 逐步讲解，会议高频短语。",
              "Could you walk us through the plan?", "能带我们过一遍这个方案吗？", "讲解方案"),
            P("Let's circle back to this later.", "这个我们稍后再讨论。",
              "circle back 稍后回头再谈，避免会议跑题的地道表达。",
              "Good point—let's circle back to this later.", "好问题——这个我们稍后再讨论。", "控制节奏"),
        ],
        "words": [
            W("agenda", "/əˈdʒendə/", "n.", "议程", "What's on the agenda today?",
              "会议第一句常问这个；off the agenda 表示不讨论。", "会议", "议程"),
            W("takeaway", "/ˈteɪkəweɪ/", "n.", "关键结论", "The main takeaway is simple.",
              "会议总结时的核心词：大家记住的一件事。", "总结", "核心要点"),
            W("deadline", "/ˈdedlaɪn/", "n.", "截止日期", "The deadline is next Friday.",
              "meet/miss a deadline 按时/错过截止。", "任务", "截止时间"),
            W("follow-up", "/ˈfɑːloʊ ʌp/", "n./adj.", "后续跟进", "Let's schedule a follow-up meeting.",
              "复合词，也可作形容词：follow-up email。", "会后", "后续动作"),
        ],
    },
    {
        "date": "2026-10-31", "theme_zh": "快递取件", "theme_en": "Picking Up Packages",
        "category": "life", "category_zh": "生活场景",
        "introduction": "取件、问运单号、指定放件位置，网购时代的日常表达。",
        "practice_tips": "pick up 取件 / drop off 寄件是一对反义短语，先分清方向再开口。",
        "phrases": [
            P("I'm here to pick up a package.", "我来取个快递。",
              "pick up 取件，drop off 寄件，一对反义短语。",
              "Hi, I'm here to pick up a package.", "你好，我来取个快递。", "取件开场"),
            P("Do I need to show my tracking number?", "需要出示运单号吗？",
              "tracking number 追踪号，取件码概念的国际通用说法。",
              "Do I need to show my tracking number?", "需要我出示运单号吗？", "取件凭证"),
            P("Could you leave it at the front desk?", "能放在前台吗？",
              "指定放件位置的标准说法，leave it at/with + 地点。",
              "Could you leave it at the front desk?", "能帮我放在前台吗？", "指定放件"),
        ],
        "words": [
            W("courier", "/ˈkʊriər/", "n.", "快递员", "The courier will arrive before noon.",
              "国际通用说法，英国尤为常见。", "配送", "快递员"),
            W("parcel", "/ˈpɑːrsl/", "n.", "包裹", "Your parcel has arrived.",
              "英式常用，美式多说 package。", "取件", "包裹"),
            W("dispatch", "/dɪˈspætʃ/", "v./n.", "派送，发出", "Your order was dispatched this morning.",
              "电商物流高频词：已发货。", "物流", "已发出"),
            W("signature", "/ˈsɪɡnətʃər/", "n.", "签名", "A signature is required on delivery.",
              "签收 = sign for the package。", "签收", "需本人签"),
        ],
    },
    {
        "date": "2026-11-01", "theme_zh": "周末邀约", "theme_en": "Weekend Invitations",
        "category": "social", "category_zh": "社交关系",
        "introduction": "约人、答应、婉拒，社交邀约的完整表达闭环。",
        "practice_tips": "婉拒不伤人是门艺术：rain check + 一个具体理由，下次照样约得起来。",
        "phrases": [
            P("Are you free this weekend?", "你这周末有空吗？",
              "邀约开场第一句，free 换成 available 更正式。",
              "Are you free this weekend?", "你这周末有空吗？", "邀约开场"),
            P("Do you want to grab dinner sometime?", "哪天一起吃个饭？",
              "grab + 餐食，轻松随意的口语邀约，不指定具体时间。",
              "Do you want to grab dinner sometime?", "哪天一起吃个饭？", "随意邀约"),
            P("I'll take a rain check.", "这次先不了，改天再约。",
              "婉拒邀约的地道习语，重点是表明「下次一定」。",
              "Thanks, but I'll take a rain check.", "谢谢，不过这次先不了，改天再约。", "婉拒"),
        ],
        "words": [
            W("gathering", "/ˈɡæðərɪŋ/", "n.", "聚会", "We're having a small gathering on Saturday.",
              "比 party 更随意的小型聚会。", "社交", "小聚"),
            W("RSVP", "/ˌɑːr es viː ˈpiː/", "abbr.", "请回复（法语缩写）", "Please RSVP by Friday.",
              "邀请函末尾常见，回复赴约与否。", "邀请", "请答复"),
            W("available", "/əˈveɪləbl/", "adj.", "有空的", "Are you available on Sunday evening?",
              "问档期的礼貌说法，比 free 稍正式。", "约时间", "有空"),
            W("casual", "/ˈkæʒuəl/", "adj.", "随意的，非正式的", "It's a casual get-together, no need to dress up.",
              "描述着装或场合氛围的高频词。", "着装", "休闲即可"),
        ],
    },
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True, help="API base, e.g. http://127.0.0.1:8000/api/v1")
    ap.add_argument("--key", required=True, help="ADMIN_API_KEY")
    args = ap.parse_args()

    req = urllib.request.Request(
        f"{args.base}/admin/content/import-batch",
        data=json.dumps({"batch_id": "manual-content", "items": CONTENT}).encode(),
        headers={"Content-Type": "application/json", "X-API-Key": args.key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        result = json.loads(resp.read())
    ok = result.get("success", 0)
    fail = result.get("failed", 0)
    print(f"导入完成：成功 {ok} 天，失败 {fail} 天（共 {len(CONTENT)} 天）")
    if fail:
        for it in result.get("items", []):
            if it.get("status") not in (None, "ok", "success"):
                print("  失败:", it)
        sys.exit(1)


if __name__ == "__main__":
    main()
