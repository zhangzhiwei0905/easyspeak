"""Extract the selected concept's actual silhouettes and trace editable SVG paths."""
from pathlib import Path
from collections import deque
from copy import deepcopy
from html import escape
import json
import xml.etree.ElementTree as ET

import numpy as np
from PIL import Image
import vtracer

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "concept-selected"
SOURCE = Image.open(ROOT / "concept.png").convert("RGBA")
PALETTE = ["#252735", "#ffffff", "#9bf1cd", "#ffcf3a", "#ed91c5", "#ceb0f6", "#ac79f2"]
COLORS = np.array([tuple(bytes.fromhex(c[1:])) for c in PALETTE], dtype=np.int32)
NS = "http://www.w3.org/2000/svg"
ET.register_namespace("", NS)

for directory in ["svg", "png", "icons", "extracted", "verification"]:
    (OUT / directory).mkdir(parents=True, exist_ok=True)

# Measured crop regions on the 1536x1024 source. Each includes its complete white edge.
regions = {
    "learning-1": (427, 77, 664, 223),
    "learning-2": (667, 62, 903, 224),
    "learning-3": (914, 19, 1144, 224),
    "learning-4": (1155, 0, 1407, 224),
    "streak-1": (432, 251, 632, 434),
    "streak-2": (639, 243, 884, 437),
    "streak-3": (889, 230, 1123, 438),
    "streak-4": (1139, 224, 1408, 438),
    "word-1": (441, 454, 637, 638),
    "word-2": (644, 456, 876, 639),
    "word-3": (884, 438, 1117, 639),
    "word-4": (1121, 439, 1410, 640),
    "phrase-1": (391, 642, 617, 820),
    "phrase-2": (618, 636, 854, 820),
    "phrase-3": (857, 644, 1100, 820),
    "phrase-4": (1104, 637, 1340, 820),
    "quiz-1": (279, 826, 486, 1024),
    "quiz-2": (496, 819, 724, 1024),
    "quiz-3": (731, 813, 981, 1024),
    "quiz-4": (984, 816, 1242, 1024),
    "quiz-accuracy": (1281, 802, 1536, 1024),
}


def flatten_colors(crop, icon=False):
    pixels = np.asarray(crop).copy()
    rgb = pixels[:, :, :3].astype(np.int32)
    distance = ((rgb[:, :, None, :] - COLORS[None, None, :, :]) ** 2).sum(axis=3)
    nearest = distance.argmin(axis=2)
    mask = pixels[:, :, 3] >= 200
    if icon:
        # The icon's mint tile is a background; preserve only bubble, e and spark.
        mask &= nearest != 2
        allowed = COLORS[[0, 1, 3]]
        nearest_icon = ((rgb[:, :, None, :] - allowed[None, None, :, :]) ** 2).sum(axis=3).argmin(axis=2)
        pixels[:, :, :3] = allowed[nearest_icon]
    else:
        pixels[:, :, :3] = COLORS[nearest]
    # Discard crop-boundary fragments from neighboring stickers, retaining detached rays.
    visited = np.zeros_like(mask)
    height, width = mask.shape
    for start_y, start_x in zip(*np.where(mask)):
        if visited[start_y, start_x]:
            continue
        component = []
        pending = deque([(start_y, start_x)])
        visited[start_y, start_x] = True
        boundary = False
        while pending:
            y, x = pending.popleft()
            component.append((y, x))
            boundary |= y in (0, height - 1) or x in (0, width - 1)
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= ny < height and 0 <= nx < width and mask[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    pending.append((ny, nx))
        if len(component) < 35 or (boundary and len(component) < 1200):
            ys, xs = zip(*component)
            mask[ys, xs] = False
    pixels[:, :, 3] = np.where(mask, 255, 0)
    result = Image.fromarray(pixels)
    bounds = result.getbbox()
    if not bounds:
        raise ValueError("Empty asset")
    return result.crop(bounds)


def trace(image, name, icon=False):
    extract = OUT / "extracted" / f"{name}.png"
    # A transparent border prevents the tracing algorithm from clipping outer paths.
    framed = Image.new("RGBA", (image.width + 16, image.height + 16))
    framed.paste(image, (8, 8))
    framed.save(extract)
    destination = OUT / ("icons" if icon else "svg") / f"{name}.svg"
    vtracer.convert_image_to_svg_py(
        str(extract), str(destination), colormode="color", hierarchical="stacked",
        mode="spline", filter_speckle=8, color_precision=8, layer_difference=16,
        corner_threshold=70, length_threshold=3.5, max_iterations=10,
        splice_threshold=45, path_precision=2,
    )
    tree = ET.parse(destination)
    root = tree.getroot()
    paths = list(root)
    for item in paths:
        root.remove(item)
    root.set("viewBox", "0 0 240 240")
    root.set("width", "240")
    root.set("height", "240")
    root.set("role", "img")
    title = ET.SubElement(root, f"{{{NS}}}title")
    title.text = f"EasySpeak {name} / selected concept"
    extent = 198 if not icon else 182
    scale = extent / max(image.width, image.height)
    tx = (240 - image.width * scale) / 2 - 8 * scale
    ty = (240 - image.height * scale) / 2 - 8 * scale
    group = ET.SubElement(root, f"{{{NS}}}g", {"transform": f"translate({tx:.4f} {ty:.4f}) scale({scale:.6f})"})
    group.extend(paths)
    tree.write(destination, encoding="unicode")
    return destination


for name, bounds in regions.items():
    trace(flatten_colors(SOURCE.crop(bounds)), name)

mark = flatten_colors(SOURCE.crop((64, 93, 371, 391)), icon=True)
brand_path = trace(mark, "brand-mark", icon=True)
icon_tree = ET.parse(brand_path)
icon_root = icon_tree.getroot()
icon_root.insert(1, ET.Element(f"{{{NS}}}rect", {
    "width": "240", "height": "240", "fill": "#9bf1cd",
}))
icon_tree.write(OUT / "icons/app-icon.svg", encoding="unicode")

mapping = [
    ("first_learn", "翻开第一页", "累计学习 1 次", "learning-1"),
    ("learn_10", "渐入佳境", "累计学习 10 次", "learning-2"),
    ("learn_30", "知识成林", "累计学习 30 次", "learning-4"),
    ("streak_3", "小小火光", "连续学习 3 天", "streak-1"),
    ("streak_7", "温暖一周", "连续学习 7 天", "streak-2"),
    ("streak_14", "日日有光", "连续学习 14 天", "streak-3"),
    ("streak_30", "一月长明", "连续学习 30 天", "streak-4"),
    ("word_10", "拾起新词", "掌握 10 个单词", "word-1"),
    ("word_50", "词语渐丰", "掌握 50 个单词", "word-3"),
    ("word_100", "百词成诗", "掌握 100 个单词", "word-4"),
    ("phrase_10", "一句心意", "掌握 10 个短语", "phrase-1"),
    ("phrase_30", "聊得自然", "掌握 30 个短语", "phrase-2"),
    ("phrase_50", "言语生花", "掌握 50 个短语", "phrase-4"),
    ("quiz_20", "初有把握", "累计答题 20 道", "quiz-2"),
    ("quiz_100", "心中有数", "累计答题 100 道", "quiz-3"),
    ("quiz_500", "稳稳向前", "累计答题 500 道", "quiz-4"),
    ("quiz_accuracy", "认真又准确", "答题 ≥20 道 · 正确率 ≥80%", "quiz-accuracy"),
]
manifest = {
    "selected_source": "../concept.png",
    "method": "source silhouettes, alpha isolation, palette flattening, VTracer spline paths",
    "palette": PALETTE,
    "assets": [{"name": name, "svg": f"svg/{name}.svg", "source_crop": list(bounds)} for name, bounds in regions.items()],
    "achievements": [
        {"id": aid, "name": name, "description": desc, "svg": f"svg/{asset}.svg"}
        for aid, name, desc, asset in mapping
    ],
    "app_icon": "icons/app-icon.svg",
    "brand_mark": "icons/brand-mark.svg",
}
(OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")

board = ET.Element(f"{{{NS}}}svg", {"width": "1500", "height": "1870", "viewBox": "0 0 1500 1870"})
ET.SubElement(board, f"{{{NS}}}rect", {"width": "1500", "height": "1870", "fill": "#fffdf5"})


def label(x, y, value, size=20, color="#252735", weight="400", anchor="start"):
    node = ET.SubElement(board, f"{{{NS}}}text", {
        "x": str(x), "y": str(y), "font-size": str(size),
        "font-family": "PingFang SC,Arial,sans-serif", "fill": color,
        "font-weight": weight, "text-anchor": anchor,
    })
    node.text = value


def place(file, x, y, size):
    art = deepcopy(ET.parse(OUT / file).getroot())
    art.set("x", str(x))
    art.set("y", str(y))
    art.set("width", str(size))
    art.set("height", str(size))
    board.append(art)


place("icons/app-icon.svg", 64, 60, 230)
label(336, 101, "EASYSPEAK / SELECTED CONCEPT", 16, "#6434df", "700")
label(336, 164, "把每一点进步，贴进日常。", 42, weight="700")
label(338, 214, "原概念图定稿 · 成就贴纸与 App 图标", 23, "#59657c")
label(338, 264, "保留原始轮廓 / 圆润粗描边 / 白色贴纸边", 17, "#59657c")
for i, size in enumerate([64, 48, 32]):
    place("icons/app-icon.svg", 1150 + i * 100, 180 + 64 - size, size)
    label(1150 + i * 100 + size / 2, 275, f"{size}px", 14, "#59657c", anchor="middle")
groups = [
    ("learning", "学习成长", "书页、新芽与盛放"),
    ("streak", "连续打卡", "从一簇火光，到闪闪发亮"),
    ("word", "单词掌握", "一张词卡，到自己的词汇收藏"),
    ("phrase", "短语表达", "对话渐渐自然，言语慢慢生花"),
    ("quiz", "认真练习", "每一笔记录，都算数"),
]
used = {entry[3]: entry for entry in mapping}
for row, (family, title, subtitle) in enumerate(groups):
    y = 330 + row * 250
    ET.SubElement(board, f"{{{NS}}}path", {"d": f"M64 {y}H1436", "stroke": "#cdc9d6"})
    label(64, y + 59, f"0{row + 1}", 15, "#6434df", "700")
    label(64, y + 98, title, 25, weight="600")
    label(64, y + 130, subtitle, 15, "#59657c")
    for stage in range(1, 5):
        key = f"{family}-{stage}"
        x = 374 + (stage - 1) * 266
        place(f"svg/{key}.svg", x, y + 14, 196)
        entry = used.get(key)
        label(x + 98, y + 218, entry[1] if entry else "成长变体", 18, weight="600", anchor="middle")
        label(x + 98, y + 241, entry[2] if entry else "保留原稿 · 备用素材", 13, "#59657c", anchor="middle")
ET.SubElement(board, f"{{{NS}}}path", {"d": "M64 1590H1436", "stroke": "#cdc9d6"})
place("svg/quiz-accuracy.svg", 70, 1624, 196)
label(302, 1690, "认真又准确", 26, weight="600")
label(302, 1730, "累计答题 ≥20 道，且正确率 ≥80%", 17, "#59657c")
label(302, 1780, "21 枚原稿贴纸 / 17 项现有成就映射 / 独立可编辑 SVG", 16, "#59657c")
ET.ElementTree(board).write(OUT / "collection-board.svg", encoding="unicode")

cards = []
for family, title, _ in groups:
    cards.append(f"<section><h2>{title}</h2><div class='grid'>")
    for stage in range(1, 5):
        key = f"{family}-{stage}"
        entry = used.get(key)
        name, desc = (entry[1], entry[2]) if entry else ("成长变体", "保留原稿 · 备用素材")
        cards.append(f'<a class="asset" href="svg/{key}.svg" target="_blank" rel="noopener"><img src="svg/{key}.svg" alt="{escape(name)}" width="180" height="180"><strong>{name}</strong><span>{desc}</span></a>')
    cards.append("</div></section>")
cards.append('<section><h2>认真又准确</h2><div class="grid"><a class="asset" href="svg/quiz-accuracy.svg" target="_blank" rel="noopener"><img src="svg/quiz-accuracy.svg" alt="认真又准确" width="180" height="180"><strong>认真又准确</strong><span>答题 ≥20 道 · 正确率 ≥80%</span></a></div></section>')
html = """<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EasySpeak · 原概念图矢量定稿</title><style>
*{box-sizing:border-box}body{margin:0;background:#fffdf5;color:#252735;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;letter-spacing:0}
main{max-width:1200px;margin:auto;padding:40px 24px}header{display:flex;gap:32px;align-items:center;padding-bottom:32px;border-bottom:1px solid #cdc9d6}
header img{width:150px;height:150px;border-radius:30px}h1{font-size:30px;margin:12px 0}p{color:#59657c;line-height:1.7}.eyebrow{color:#6434df;font-size:13px;font-weight:700}
nav{display:flex;flex-wrap:wrap;gap:16px}a{color:#6434df;text-underline-offset:4px}h2{font-size:22px;margin:32px 0 18px}
.toolbar{display:flex;gap:24px;flex-wrap:wrap;margin:24px 0}.toolbar label{display:flex;gap:8px;align-items:center;font-size:14px}input{accent-color:#6434df}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}.asset{display:flex;align-items:center;flex-direction:column;padding:16px 8px 24px;border:2px solid #252735;border-radius:8px;box-shadow:3px 3px 0 #252735;background:#fff;text-decoration:none;color:inherit}
.asset img{width:180px;max-width:100%;height:180px;object-fit:contain}.asset strong{font-size:17px}.asset span{font-size:12px;color:#59657c;margin-top:8px;text-align:center}
:focus-visible{outline:3px solid #6434df;outline-offset:5px}.locked .asset img{filter:grayscale(1);opacity:.55}
body.dark{background:#121318;color:#f0ecf7}.dark .asset{background:#202229;border-color:#625b70}.dark p,.dark .asset span{color:#b9b2c5}.dark nav a,.dark .eyebrow{color:#c6aeff}.dark.locked .asset img{opacity:.75}
footer{margin-top:40px;color:#59657c;font-size:13px}
@media(max-width:760px){main{padding:24px 20px}header{gap:18px}header img{width:84px;height:84px;border-radius:18px}h1{font-size:23px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.asset img{width:140px;height:140px}.asset strong{font-size:15px}nav{font-size:13px}.asset span{font-size:11px}}
@media(max-width:440px){header{flex-wrap:wrap}.asset img{width:125px;height:125px}}
</style><main><header><img src="icons/app-icon-192.png" alt="EasySpeak 原概念图 App 图标"><div><p class="eyebrow">EASYSPEAK / SELECTED CONCEPT</p><h1>把每一点进步，贴进日常。</h1><p>原概念图定稿 · 成就贴纸与 App 图标</p><nav><a href="collection-board.svg" target="_blank" rel="noopener">完整矢量图板</a><a href="icons/app-icon.svg" target="_blank" rel="noopener">App 图标 SVG</a><a href="easyspeak-concept-vectors.zip" download>下载素材包</a></nav></div></header>
<div class="toolbar"><label><input id="dark" type="checkbox">深色背景</label><label><input id="locked" type="checkbox">未点亮状态</label></div>
""" + "".join(cards) + """<footer>21 枚原稿贴纸，映射现有 17 项成就。独立设计素材预览。</footer></main><script>for(const id of ['dark','locked'])document.getElementById(id).addEventListener('change',e=>document.body.classList.toggle(id,e.target.checked));</script></html>"""
(OUT / "index.html").write_text(html)
print(f"Traced {len(regions)} concept stickers and the original app mark into pure SVG.")
