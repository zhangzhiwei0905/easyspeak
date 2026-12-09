#!/usr/bin/env python3
"""Extract, normalize, and render preview boards for EasySpeak Banana 3 achievement icons."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from pathlib import Path
import html
import json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[2]
RAW_DIR = ROOT / "raw"
BADGES_DIR = ROOT / "badges"

BADGE_SIZE = 512
SILHOUETTE_TARGET = 420  # ~82% fill matching EasySpeak 198/240 convention


@dataclass(frozen=True)
class BadgeSpec:
    slug: str
    name: str
    desc: str
    category: str
    category_zh: str
    old_rel: str


SPECS: list[BadgeSpec] = [
    # 累计学习 (3)
    BadgeSpec("learning-1", "翻开第一页", "完成首次学习", "learning", "累计学习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/learning-1.png"),
    BadgeSpec("learning-10", "渐入佳境", "累计完成 10 次学习", "learning", "累计学习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/learning-2.png"),
    BadgeSpec("learning-30", "知识成林", "累计完成 30 次学习", "learning", "累计学习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/learning-4.png"),
    # 连续学习 (4)
    BadgeSpec("streak-3", "小小火光", "连续学习 3 天", "streak", "连续学习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/streak-1.png"),
    BadgeSpec("streak-7", "温暖一周", "连续学习 7 天", "streak", "连续学习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/streak-2.png"),
    BadgeSpec("streak-14", "日日有光", "连续学习 14 天", "streak", "连续学习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/streak-3.png"),
    BadgeSpec("streak-30", "一月长明", "连续学习 30 天", "streak", "连续学习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/streak-4.png"),
    # 单词掌握 (3)
    BadgeSpec("word-10", "拾起新词", "掌握 10 个单词", "word", "单词掌握",
              "design/achievement-redesign/vector-20261106/concept-selected/png/word-1.png"),
    BadgeSpec("word-50", "词语渐丰", "掌握 50 个单词", "word", "单词掌握",
              "design/achievement-redesign/vector-20261106/concept-selected/png/word-3.png"),
    BadgeSpec("word-100", "百词成诗", "掌握 100 个单词", "word", "单词掌握",
              "design/achievement-redesign/vector-20261106/concept-selected/png/word-4.png"),
    # 短语表达 (3)
    BadgeSpec("phrase-10", "一句心意", "掌握 10 个短语", "phrase", "短语表达",
              "design/achievement-redesign/vector-20261106/concept-selected/png/phrase-1.png"),
    BadgeSpec("phrase-30", "聊得自然", "掌握 30 个短语", "phrase", "短语表达",
              "design/achievement-redesign/vector-20261106/concept-selected/png/phrase-2.png"),
    BadgeSpec("phrase-50", "言语生花", "掌握 50 个短语", "phrase", "短语表达",
              "design/achievement-redesign/vector-20261106/concept-selected/png/phrase-4.png"),
    # 答题练习 (3)
    BadgeSpec("quiz-20", "初有把握", "累计答题 20 道", "quiz", "答题练习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/quiz-2.png"),
    BadgeSpec("quiz-100", "心中有数", "累计答题 100 道", "quiz", "答题练习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/quiz-3.png"),
    BadgeSpec("quiz-500", "稳稳向前", "累计答题 500 道", "quiz", "答题练习",
              "design/achievement-redesign/vector-20261106/concept-selected/png/quiz-4.png"),
    # 特别与终极成就 (2)
    BadgeSpec("quiz-accuracy", "认真又准确", "累计答题≥20题且正确率≥80%", "special", "特别与终极成就",
              "design/achievement-redesign/vector-20261106/concept-selected/png/quiz-accuracy.png"),
    BadgeSpec("ultimate", "满载星光", "解锁其余全部成就", "special", "特别与终极成就",
              "design/achievement-redesign/ultimate-20261110/ultimate-480.png"),
]


def _ensure_rgba_foreground(img: Image.Image) -> np.ndarray:
    """Return RGBA array with clean transparent exterior. Supports native alpha or #3A3F54 chroma."""
    arr = np.asarray(img.convert("RGBA")).copy()
    a = arr[:, :, 3]
    if int(a.min()) < 240:
        return arr

    # Backup chroma flood-fill from borders (#3A3F54 slate) if opaque
    bg_target = np.array([58, 63, 84], dtype=np.int16)
    rgb = arr[:, :, :3].astype(np.int16)
    dist = np.abs(rgb - bg_target).max(axis=2)
    bg_candidate = dist <= 32
    h, w = bg_candidate.shape
    visited = np.zeros_like(bg_candidate)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        for y in (0, h - 1):
            if bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if bg_candidate[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and bg_candidate[ny, nx] and not visited[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))
    arr[visited, 3] = 0
    return arr


@dataclass
class Component:
    area: int
    minx: int
    miny: int
    maxx: int
    maxy: int
    cx: float
    cy: float
    pixels: tuple[np.ndarray, np.ndarray]  # (ys, xs)


def _find_components(mask: np.ndarray) -> list[Component]:
    h, w = mask.shape
    visited = np.zeros_like(mask, dtype=bool)
    comps: list[Component] = []
    for sy, sx in zip(*np.where(mask)):
        if visited[sy, sx]:
            continue
        q = deque([(int(sy), int(sx))])
        visited[sy, sx] = True
        ys_list: list[int] = []
        xs_list: list[int] = []
        while q:
            y, x = q.popleft()
            ys_list.append(y)
            xs_list.append(x)
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
        ys_arr = np.array(ys_list, dtype=np.int32)
        xs_arr = np.array(xs_list, dtype=np.int32)
        comps.append(Component(
            area=len(ys_list),
            minx=int(xs_arr.min()),
            miny=int(ys_arr.min()),
            maxx=int(xs_arr.max()),
            maxy=int(ys_arr.max()),
            cx=float(xs_arr.mean()),
            cy=float(ys_arr.mean()),
            pixels=(ys_arr, xs_arr),
        ))
    comps.sort(key=lambda c: c.area, reverse=True)
    return comps


def _extract_groups(arr: np.ndarray, expected: int, layout: str) -> list[np.ndarray]:
    """Extract `expected` RGBA cropped stickers, preserving nearby detached sparkles."""
    h, w, _ = arr.shape
    fg_mask = arr[:, :, 3] > 20
    comps = _find_components(fg_mask)
    if len(comps) < expected:
        raise RuntimeError(f"Expected at least {expected} components, found {len(comps)}")

    anchors = comps[:expected]
    # Assign non-noise minor components to nearest anchor so floating sparkles stay intact.
    groups: list[list[Component]] = [[a] for a in anchors]
    max_anchor_dim = max(max(a.maxx - a.minx, a.maxy - a.miny) for a in anchors)
    for minor in comps[expected:]:
        if minor.area < 8:
            continue
        dists = [
            ((minor.cx - a.cx) ** 2 + (minor.cy - a.cy) ** 2) ** 0.5
            for a in anchors
        ]
        idx = int(np.argmin(dists))
        if dists[idx] <= max_anchor_dim * 0.85:
            groups[idx].append(minor)

    # Sort groups into canonical order
    paired = []
    for grp in groups:
        xs = [c.cx * c.area for c in grp]
        ys = [c.cy * c.area for c in grp]
        tot = sum(c.area for c in grp)
        paired.append((sum(xs) / tot, sum(ys) / tot, grp))

    if layout == "1x3":
        paired.sort(key=lambda item: item[0])
    elif layout == "2x2":
        paired.sort(key=lambda item: item[1])  # top 2, bottom 2
        top = sorted(paired[:2], key=lambda item: item[0])
        bottom = sorted(paired[2:], key=lambda item: item[0])
        paired = top + bottom
    elif layout == "1x1":
        pass
    else:
        raise ValueError(f"Unknown layout: {layout}")

    results: list[np.ndarray] = []
    for _, _, grp in paired:
        cluster_mask = np.zeros((h, w), dtype=np.uint8)
        for comp in grp:
            ys, xs = comp.pixels
            cluster_mask[ys, xs] = 255
        # Dilate 3px so smooth anti-aliased edge pixels remain untouched while exterior noise drops to 0.
        dilated = np.asarray(Image.fromarray(cluster_mask).filter(ImageFilter.MaxFilter(7))) > 0
        out = arr.copy()
        out[~dilated, 3] = 0
        results.append(out)
    return results


def _normalize_badge(arr: np.ndarray, out_path: Path) -> None:
    alpha = arr[:, :, 3]
    ys, xs = np.where(alpha > 2)
    if len(ys) == 0:
        raise RuntimeError(f"Empty badge for {out_path}")
    minx, maxx = int(xs.min()), int(xs.max())
    miny, maxy = int(ys.min()), int(ys.max())
    crop = Image.fromarray(arr[miny:maxy + 1, minx:maxx + 1], mode="RGBA")
    scale = SILHOUETTE_TARGET / max(crop.width, crop.height)
    new_w = max(1, round(crop.width * scale))
    new_h = max(1, round(crop.height * scale))
    resized = crop.resize((new_w, new_h), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (BADGE_SIZE, BADGE_SIZE), (0, 0, 0, 0))
    ox = (BADGE_SIZE - new_w) // 2
    oy = (BADGE_SIZE - new_h) // 2
    canvas.paste(resized, (ox, oy), resized)
    canvas.save(out_path, format="PNG")


def extract_all_badges() -> dict[str, Path]:
    BADGES_DIR.mkdir(parents=True, exist_ok=True)
    jobs = [
        ("learning-family.png", "1x3", ["learning-1", "learning-10", "learning-30"]),
        ("streak-family.png", "2x2", ["streak-3", "streak-7", "streak-14", "streak-30"]),
        ("word-family.png", "1x3", ["word-10", "word-50", "word-100"]),
        ("phrase-family.png", "1x3", ["phrase-10", "phrase-30", "phrase-50"]),
        ("quiz-family.png", "1x3", ["quiz-20", "quiz-100", "quiz-500"]),
        ("quiz-accuracy.png", "1x1", ["quiz-accuracy"]),
        ("ultimate.png", "1x1", ["ultimate"]),
    ]
    out_map: dict[str, Path] = {}
    for filename, layout, slugs in jobs:
        raw_path = RAW_DIR / filename
        arr = _ensure_rgba_foreground(Image.open(raw_path))
        clusters = _extract_groups(arr, expected=len(slugs), layout=layout)
        for slug, cluster_arr in zip(slugs, clusters):
            out_path = BADGES_DIR / f"{slug}.png"
            _normalize_badge(cluster_arr, out_path)
            check = Image.open(out_path)
            assert check.size == (BADGE_SIZE, BADGE_SIZE) and check.mode == "RGBA"
            ca = np.asarray(check)[:, :, 3]
            assert ca[0, 0] == 0 and ca[0, -1] == 0 and ca[-1, 0] == 0 and ca[-1, -1] == 0
            assert int(ca.max()) == 255
            out_map[slug] = out_path
    assert len(out_map) == 18
    return out_map


def _load_font(size: int, kind: str = "sans") -> ImageFont.FreeTypeFont:
    if kind == "display":
        path = str(REPO / "web/public/fonts/playful/host-grotesk.ttf")
    elif kind == "cjk_bold":
        path = "/System/Library/Fonts/STHeiti Medium.ttc"
    else:
        path = "/System/Library/Fonts/Hiragino Sans GB.ttc"
    return ImageFont.truetype(path, size)


def _draw_hard_card(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    fill: str,
    outline: str = "#252B3A",
    shadow: str = "#252B3A",
    radius: int = 12,
    border_w: int = 2,
    shadow_offset: int = 4,
) -> None:
    x0, y0, x1, y1 = box
    draw.rounded_rectangle(
        (x0 + shadow_offset, y0 + shadow_offset, x1 + shadow_offset, y1 + shadow_offset),
        radius=radius,
        fill=shadow,
    )
    draw.rounded_rectangle(
        (x0, y0, x1, y1),
        radius=radius,
        fill=fill,
        outline=outline,
        width=border_w,
    )


def _paste_badge(canvas: Image.Image, path: Path, cx: int, cy: int, size: int, locked: bool = False) -> None:
    badge = Image.open(path).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
    if locked:
        # Mirror AchievementTierVisuals.css: grayscale(1) + opacity 0.55
        gray = ImageOps.grayscale(badge)
        alpha = badge.getchannel("A").point(lambda v: int(round(v * 0.55)))
        badge = Image.merge("RGBA", (gray, gray, gray, alpha))
    canvas.paste(badge, (cx - size // 2, cy - size // 2), badge)


def render_collection_board(badges: dict[str, Path]) -> Path:
    W = 1680
    PAD = 56
    COLS = 4
    GAP = 22
    CARD_W = (W - 2 * PAD - (COLS - 1) * GAP) // COLS  # 375
    CARD_H = 250

    sections: list[tuple[str, str, list[BadgeSpec]]] = []
    seen_cats: list[str] = []
    for sp in SPECS:
        if sp.category_zh not in seen_cats:
            seen_cats.append(sp.category_zh)
    for cat_zh in seen_cats:
        items = [s for s in SPECS if s.category_zh == cat_zh]
        sections.append((cat_zh, f"{len(items)} 枚", items))

    HEADER_H = 164
    SEC_HEAD_H = 44
    SEC_GAP = 26
    BOTTOM_H = 436
    total_h = HEADER_H + len(sections) * (SEC_HEAD_H + CARD_H + SEC_GAP) + BOTTOM_H + 56

    img = Image.new("RGBA", (W, total_h), "#FFFDF5")
    draw = ImageDraw.Draw(img)

    f_title = _load_font(34, "cjk_bold")
    f_sub = _load_font(18, "sans")
    f_sec = _load_font(22, "cjk_bold")
    f_badge_name = _load_font(19, "cjk_bold")
    f_badge_desc = _load_font(14, "sans")
    f_pill = _load_font(14, "display")
    f_mono = _load_font(14, "display")

    # Header card
    _draw_hard_card(draw, (PAD, 36, W - PAD, 148), fill="#F1EBFF", radius=14, shadow_offset=5)
    app_icon = Image.open(REPO / "web/public/icons/app-20261106-180.png").convert("RGBA").resize((72, 72), Image.Resampling.LANCZOS)
    mask = Image.new("L", (72, 72), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 71, 71), radius=16, fill=255)
    draw.rounded_rectangle((PAD + 24, 56, PAD + 96, 128), radius=16, outline="#252B3A", width=3)
    img.paste(app_icon, (PAD + 24, 56), mask)

    draw.text((PAD + 114, 56), "EasySpeak · Nano Banana 3 成就图标重绘预览", fill="#253044", font=f_title)
    draw.text((PAD + 114, 100), "Playful Geometric 贴纸风 · 全套 18 枚正式成就 · 仅预览未替换线上资源", fill="#59657C", font=f_sub)

    # Palette chips on header right
    swatches = [("#6434DF", "Violet"), ("#9BF1CD", "Mint"), ("#FFD05B", "Amber"), ("#FF78C5", "Pink"), ("#252B3A", "Ink")]
    sx = W - PAD - 24
    for color, label in reversed(swatches):
        tw = int(draw.textlength(label, font=f_pill))
        pw = tw + 34
        sx -= pw
        draw.rounded_rectangle((sx, 78, sx + pw, 108), radius=8, fill="#FFFFFF", outline="#252B3A", width=2)
        draw.ellipse((sx + 10, 86, sx + 24, 100), fill=color, outline="#252B3A", width=1)
        draw.text((sx + 30, 84), label, fill="#253044", font=f_pill)
        sx -= 10

    y = HEADER_H + 10
    for sec_title, sec_count, items in sections:
        draw.text((PAD, y), sec_title, fill="#253044", font=f_sec)
        cw = int(draw.textlength(sec_count, font=f_sub))
        draw.text((W - PAD - cw, y + 4), sec_count, fill="#59657C", font=f_sub)
        y += SEC_HEAD_H

        # Expand 2 cards in the final row slightly wider for a balanced composition
        n = len(items)
        card_w = (W - 2 * PAD - GAP) // 2 if n == 2 else CARD_W
        for idx, sp in enumerate(items):
            x0 = PAD + idx * (card_w + GAP)
            x1 = x0 + card_w
            _draw_hard_card(draw, (x0, y, x1, y + CARD_H), fill="#E9FFF5", radius=12, shadow_offset=3)
            cx = (x0 + x1) // 2
            _paste_badge(img, badges[sp.slug], cx, y + 96, 152)
            nw = int(draw.textlength(sp.name, font=f_badge_name))
            draw.text((cx - nw // 2, y + 184), sp.name, fill="#253044", font=f_badge_name)
            dw = int(draw.textlength(sp.desc, font=f_badge_desc))
            draw.text((cx - dw // 2, y + 212), sp.desc, fill="#59657C", font=f_badge_desc)

        y += CARD_H + SEC_GAP

    # Bottom verification strip: Dark mode + 64px / grayscale check
    half_w = (W - 2 * PAD - GAP) // 2
    # Left: Dark mode preview
    _draw_hard_card(draw, (PAD, y, PAD + half_w, y + BOTTOM_H), fill="#121318", outline="#514A5F", shadow="#07080B", radius=14, shadow_offset=4)
    draw.text((PAD + 24, y + 22), "深色模式贴纸白边检验（Dark Mode · #121318 / #183029）", fill="#F0ECF7", font=f_sec)
    dark_samples = [
        ("learning-30", "知识成林"),
        ("streak-30", "一月长明"),
        ("word-100", "百词成诗"),
        ("phrase-50", "言语生花"),
        ("quiz-500", "稳稳向前"),
        ("ultimate", "满载星光"),
    ]
    sub_w = (half_w - 48 - 2 * 14) // 3
    sub_h = 152
    for i, (slug, label) in enumerate(dark_samples):
        r, c = divmod(i, 3)
        bx0 = PAD + 24 + c * (sub_w + 14)
        by0 = y + 66 + r * (sub_h + 14)
        _draw_hard_card(draw, (bx0, by0, bx0 + sub_w, by0 + sub_h), fill="#183029", outline="#514A5F", shadow="#07080B", radius=10, shadow_offset=2)
        cx = bx0 + sub_w // 2
        _paste_badge(img, badges[slug], cx, by0 + 62, 102)
        lw = int(draw.textlength(label, font=f_badge_desc))
        draw.text((cx - lw // 2, by0 + 122), label, fill="#F0ECF7", font=f_badge_desc)

    # Right: 64px small size & grayscale locked preview
    rx0 = PAD + half_w + GAP
    _draw_hard_card(draw, (rx0, y, rx0 + half_w, y + BOTTOM_H), fill="#FFFFFF", radius=14, shadow_offset=4)
    draw.text((rx0 + 24, y + 22), "64px 列表缩略尺寸 & 待点亮置灰检验（Locked Grayscale）", fill="#253044", font=f_sec)
    for i, (slug, label) in enumerate(dark_samples):
        r, c = divmod(i, 3)
        bx0 = rx0 + 24 + c * (sub_w + 14)
        by0 = y + 66 + r * (sub_h + 14)
        _draw_hard_card(draw, (bx0, by0, bx0 + sub_w, by0 + sub_h), fill="#F7F5FC", radius=10, shadow_offset=2)
        cx = bx0 + sub_w // 2
        # Unlocked 64px on left, Locked grayscale 64px on right
        _paste_badge(img, badges[slug], cx - 42, by0 + 62, 64, locked=False)
        _paste_badge(img, badges[slug], cx + 42, by0 + 62, 64, locked=True)
        cap = f"{label}  (亮 / 灰)"
        cw = int(draw.textlength(cap, font=f_badge_desc))
        draw.text((cx - cw // 2, by0 + 122), cap, fill="#59657C", font=f_badge_desc)
    draw.text((rx0 + 24, y + BOTTOM_H - 32), "Actual 64x64px pixel render · Locked: grayscale(1) opacity(0.55)", fill="#6D7080", font=f_mono)

    out_path = ROOT / "collection-board.png"
    img.convert("RGB").save(out_path, format="PNG")
    return out_path


def render_comparison_board(badges: dict[str, Path]) -> Path:
    W = 1680
    PAD = 52
    COLS = 3
    GAP = 22
    CARD_W = (W - 2 * PAD - (COLS - 1) * GAP) // COLS  # 510
    CARD_H = 236
    ROWS = (len(SPECS) + COLS - 1) // COLS
    HEADER_H = 140
    total_h = HEADER_H + ROWS * (CARD_H + GAP) + 32

    img = Image.new("RGBA", (W, total_h), "#FFFDF5")
    draw = ImageDraw.Draw(img)

    f_title = _load_font(32, "cjk_bold")
    f_sub = _load_font(17, "sans")
    f_name = _load_font(19, "cjk_bold")
    f_desc = _load_font(13, "sans")
    f_tag = _load_font(13, "cjk_bold")

    _draw_hard_card(draw, (PAD, 32, W - PAD, 118), fill="#F1EBFF", radius=14, shadow_offset=5)
    draw.text((PAD + 26, 46), "EasySpeak · 18 枚成就新旧视觉对比（旧版 vs Nano Banana 3）", fill="#253044", font=f_title)
    draw.text((PAD + 26, 86), "左侧为当前线上概念向量版（concept-20261106 / ultimate），右侧为 Banana 3 重绘预览版", fill="#59657C", font=f_sub)

    y0 = HEADER_H + 6
    for idx, sp in enumerate(SPECS):
        r, c = divmod(idx, COLS)
        x0 = PAD + c * (CARD_W + GAP)
        y = y0 + r * (CARD_H + GAP)
        _draw_hard_card(draw, (x0, y, x0 + CARD_W, y + CARD_H), fill="#FFFFFF", radius=12, shadow_offset=3)

        # Header inside card
        draw.text((x0 + 18, y + 14), sp.name, fill="#253044", font=f_name)
        tag = f"{sp.category_zh} · {sp.desc}"
        tw = int(draw.textlength(tag, font=f_desc))
        draw.text((x0 + CARD_W - 18 - tw, y + 18), tag, fill="#59657C", font=f_desc)

        slot_w = 200
        slot_h = 160
        sy = y + 54
        lx0 = x0 + 22
        rx0 = x0 + CARD_W - 22 - slot_w

        # Old slot
        draw.rounded_rectangle((lx0, sy, lx0 + slot_w, sy + slot_h), radius=10, fill="#F7F5FC", outline="#CDC9D6", width=1)
        old_path = REPO / sp.old_rel
        _paste_badge(img, old_path, lx0 + slot_w // 2, sy + 74, 122)
        ow = int(draw.textlength("旧版", font=f_tag))
        draw.text((lx0 + slot_w // 2 - ow // 2, sy + 136), "旧版", fill="#6D7080", font=f_tag)

        # Arrow
        ax = (lx0 + slot_w + rx0) // 2
        ay = sy + slot_h // 2
        draw.line((ax - 12, ay, ax + 10, ay), fill="#6434DF", width=3)
        draw.polygon([(ax + 14, ay), (ax + 4, ay - 7), (ax + 4, ay + 7)], fill="#6434DF")

        # New slot
        draw.rounded_rectangle((rx0, sy, rx0 + slot_w, sy + slot_h), radius=10, fill="#E9FFF5", outline="#252B3A", width=2)
        _paste_badge(img, badges[sp.slug], rx0 + slot_w // 2, sy + 74, 128)
        nw = int(draw.textlength("Banana 3", font=f_tag))
        draw.text((rx0 + slot_w // 2 - nw // 2, sy + 136), "Banana 3", fill="#226747", font=f_tag)

    out_path = ROOT / "comparison-board.png"
    img.convert("RGB").save(out_path, format="PNG")
    return out_path


def write_preview_html() -> Path:
    items_json = json.dumps([
        {
            "slug": sp.slug,
            "name": sp.name,
            "desc": sp.desc,
            "category_zh": sp.category_zh,
            "newImg": f"./badges/{sp.slug}.png",
            "oldImg": f"../../../{sp.old_rel}",
        }
        for sp in SPECS
    ], ensure_ascii=False)

    html_content = f"""<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>EasySpeak · Nano Banana 3 成就图标预览</title>
  <style>
    :root {{
      color-scheme: light;
      --color-primary: #6434df;
      --color-bg: #fffdf5;
      --color-surface: #ffffff;
      --color-card: #f7f5fc;
      --color-hero: #f1ebff;
      --color-text-primary: #253044;
      --color-text-secondary: #59657c;
      --color-text-hint: #6d7080;
      --color-border: #cdc9d6;
      --color-outline: #252b3a;
      --color-mint: #9bf1cd;
      --color-shadow: #252b3a;
      --tint-success: #e9fff5;
      --shadow-offset: 3px 3px 0 var(--color-shadow);
      --font-sans: 'Host Grotesk', -apple-system, BlinkMacSystemFont, 'Hiragino Sans GB', 'PingFang SC', sans-serif;
    }}
    html[data-theme='dark'] {{
      color-scheme: dark;
      --color-primary: #c6aeff;
      --color-bg: #121318;
      --color-surface: #1b1d23;
      --color-card: #202229;
      --color-hero: #242431;
      --color-text-primary: #f0ecf7;
      --color-text-secondary: #b9b2c5;
      --color-text-hint: #918a9e;
      --color-border: #343640;
      --color-outline: #514a5f;
      --color-shadow: #07080b;
      --tint-success: #183029;
      --shadow-offset: 2px 2px 0 var(--color-shadow);
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 28px 20px 64px;
      background: var(--color-bg);
      color: var(--color-text-primary);
      font-family: var(--font-sans);
      line-height: 1.5;
    }}
    .wrap {{ max-width: 960px; margin: 0 auto; }}
    .hero {{
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px;
      padding: 20px 22px; margin-bottom: 24px;
      background: var(--color-hero);
      border: 2px solid var(--color-outline);
      border-radius: 10px;
      box-shadow: var(--shadow-offset);
    }}
    .hero-brand {{ display: flex; align-items: center; gap: 14px; }}
    .hero-brand img {{ width: 52px; height: 52px; border-radius: 12px; border: 2px solid var(--color-outline); }}
    .hero h1 {{ margin: 0; font-size: 20px; }}
    .hero p {{ margin: 4px 0 0; font-size: 13px; color: var(--color-text-secondary); }}
    .controls {{ display: flex; flex-wrap: wrap; gap: 8px; }}
    .btn {{
      padding: 8px 14px; border-radius: 8px;
      border: 2px solid var(--color-outline);
      background: var(--color-surface); color: var(--color-text-primary);
      font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
      box-shadow: 2px 2px 0 var(--color-shadow);
    }}
    .btn.is-active {{ background: var(--color-primary); color: #fff; }}
    html[data-theme='dark'] .btn.is-active {{ color: #211530; }}
    .group {{ margin-bottom: 26px; }}
    .group-head {{ display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 12px; }}
    .group-head h2 {{ margin: 0; font-size: 17px; }}
    .group-head span {{ font-size: 13px; color: var(--color-text-secondary); }}
    .grid {{
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 14px;
    }}
    .grid.compare {{ grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); }}
    .tile {{
      display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px;
      padding: 18px 12px 15px;
      border: 2px solid var(--color-outline);
      border-radius: 8px;
      background: var(--tint-success);
      box-shadow: 2px 2px 0 var(--color-shadow);
      cursor: pointer;
      transition: transform 0.14s ease;
    }}
    .tile:hover {{ transform: translateY(-2px); }}
    .tile.is-locked {{ background: var(--color-surface); }}
    .tile img.badge {{ width: 92px; height: 92px; object-fit: contain; }}
    .tile.is-locked img.badge {{ filter: grayscale(1); opacity: 0.55; }}
    .pair {{ display: flex; align-items: center; gap: 12px; }}
    .pair img {{ width: 92px; height: 92px; object-fit: contain; }}
    .pair span {{ font-size: 11px; color: var(--color-text-secondary); display: block; }}
    .tile h3 {{ margin: 0; font-size: 14px; font-weight: 600; }}
    .tile p {{ margin: 0; font-size: 12px; color: var(--color-text-secondary); }}
    dialog {{
      border: 2px solid var(--color-outline);
      border-radius: 10px;
      background: var(--color-surface);
      color: var(--color-text-primary);
      box-shadow: 5px 5px 0 var(--color-shadow);
      padding: 24px 28px;
      width: min(380px, calc(100% - 32px));
      text-align: center;
    }}
    dialog::backdrop {{ background: rgba(18, 19, 24, 0.55); }}
    dialog img {{ width: 164px; height: 164px; object-fit: contain; }}
    dialog.is-locked img {{ filter: grayscale(1); opacity: 0.55; }}
    dialog h2 {{ margin: 10px 0 6px; font-size: 24px; }}
    dialog p {{ margin: 0 0 18px; color: var(--color-text-secondary); font-size: 14px; }}
  </style>
</head>
<body>
  <div class="wrap">
    <header class="hero">
      <div class="hero-brand">
        <img src="../../../web/public/icons/app-20261106-180.png" alt="EasySpeak" />
        <div>
          <h1>EasySpeak · Nano Banana 3 成就图标预览</h1>
          <p>Playful Geometric 贴纸风 · 全套 18 枚 · 点击任意徽章可放大查看 164px 弹窗效果</p>
        </div>
      </div>
      <div class="controls">
        <button class="btn" id="btn-theme" type="button">切换深色 / 浅色</button>
        <button class="btn" id="btn-lock" type="button">切换已点亮 / 置灰</button>
        <button class="btn is-active" data-view="new" type="button">Banana 3 新版</button>
        <button class="btn" data-view="compare" type="button">新旧并排对比</button>
        <button class="btn" data-view="old" type="button">仅看旧版</button>
      </div>
    </header>
    <main id="root"></main>
  </div>
  <dialog id="modal">
    <img id="m-img" alt="" />
    <h2 id="m-title"></h2>
    <p id="m-desc"></p>
    <button class="btn is-active" id="m-close" type="button">关闭预览</button>
  </dialog>
  <script>
    const ITEMS = {items_json};
    let locked = false;
    let view = 'new';
    const root = document.getElementById('root');
    const modal = document.getElementById('modal');

    function render() {{
      const groups = [];
      const byCat = new Map();
      for (const item of ITEMS) {{
        if (!byCat.has(item.category_zh)) {{
          const arr = [];
          byCat.set(item.category_zh, arr);
          groups.push([item.category_zh, arr]);
        }}
        byCat.get(item.category_zh).push(item);
      }}
      root.innerHTML = groups.map(([cat, list]) => `
        <section class="group">
          <div class="group-head">
            <h2>${{cat}}</h2>
            <span>${{list.length}} 枚</span>
          </div>
          <div class="grid ${{view === 'compare' ? 'compare' : ''}}">
            ${{list.map((it) => `
              <div class="tile ${{locked ? 'is-locked' : ''}}" data-slug="${{it.slug}}">
                ${{view === 'compare' ? `
                  <div class="pair">
                    <div><img class="badge" src="${{it.oldImg}}" alt="${{it.name}} 旧版" /><span>旧版</span></div>
                    <strong>→</strong>
                    <div><img class="badge" src="${{it.newImg}}" alt="${{it.name}} Banana 3" /><span>Banana 3</span></div>
                  </div>
                ` : `<img class="badge" src="${{view === 'old' ? it.oldImg : it.newImg}}" alt="${{it.name}}" />`}}
                <h3>${{it.name}}</h3>
                <p>${{it.desc}}</p>
              </div>
            `).join('')}}
          </div>
        </section>
      `).join('');

      root.querySelectorAll('.tile').forEach((el) => {{
        el.addEventListener('click', () => {{
          const item = ITEMS.find((x) => x.slug === el.dataset.slug);
          document.getElementById('m-img').src = view === 'old' ? item.oldImg : item.newImg;
          document.getElementById('m-title').textContent = item.name;
          document.getElementById('m-desc').textContent = `${{item.category_zh}} · ${{item.desc}}`;
          modal.classList.toggle('is-locked', locked);
          modal.showModal();
        }});
      }});
    }}

    document.getElementById('btn-theme').addEventListener('click', () => {{
      const htmlEl = document.documentElement;
      htmlEl.dataset.theme = htmlEl.dataset.theme === 'dark' ? 'light' : 'dark';
    }});
    document.getElementById('btn-lock').addEventListener('click', (e) => {{
      locked = !locked;
      e.currentTarget.classList.toggle('is-active', locked);
      render();
    }});
    document.querySelectorAll('[data-view]').forEach((btn) => {{
      btn.addEventListener('click', () => {{
        view = btn.dataset.view;
        document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('is-active', b === btn));
        render();
      }});
    }});
    document.getElementById('m-close').addEventListener('click', () => modal.close());
    modal.addEventListener('click', (e) => {{ if (e.target === modal) modal.close(); }});
    render();
  </script>
</body>
</html>
"""
    out_path = ROOT / "preview.html"
    out_path.write_text(html_content, encoding="utf-8")
    return out_path


def main() -> None:
    badges = extract_all_badges()
    collection = render_collection_board(badges)
    comparison = render_comparison_board(badges)
    preview = write_preview_html()
    print("Extracted badges:", len(badges))
    print("Collection board:", collection)
    print("Comparison board:", comparison)
    print("Preview HTML:", preview)


if __name__ == "__main__":
    main()
