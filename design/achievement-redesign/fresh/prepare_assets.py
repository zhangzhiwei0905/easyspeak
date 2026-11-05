"""Prepare complete, consistently framed achievement artwork from source sheets."""

from pathlib import Path

from PIL import Image, ImageChops, ImageOps


HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[2] / "web" / "public" / "achievements" / "fresh"


def on_white(image):
    rgba = image.convert("RGBA")
    background = Image.new("RGBA", rgba.size, "white")
    return Image.alpha_composite(background, rgba).convert("RGB")


def save_icon(image, name):
    # Trim sheet whitespace while retaining pale petals and soft contact shadows.
    difference = ImageChops.difference(image, Image.new("RGB", image.size, "white"))
    red, green, blue = difference.split()
    mask = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    bounds = mask.point(lambda value: 255 if value > 34 else 0).getbbox()
    if bounds:
        left, top, right, bottom = bounds
        image = image.crop((
            max(0, left - 28), max(0, top - 28),
            min(image.width, right + 28), min(image.height, bottom + 28),
        ))
    art = ImageOps.contain(image, (352, 352), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (384, 384), "white")
    canvas.paste(art, ((384 - art.width) // 2, (384 - art.height) // 2))
    canvas.save(OUTPUT / f"{name}.webp", quality=91, method=6)
    return canvas


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    bases = on_white(Image.open(HERE / "families-source.png"))
    for index, category in enumerate(("learning", "streak", "word", "phrase", "quiz", "comeback")):
        column, row = index % 3, index // 3
        save_icon(bases.crop((column * 512, row * 512, (column + 1) * 512, (row + 1) * 512)), category)

    streak = on_white(Image.open(HERE / "streak-source.png"))
    streak.save(HERE / "streak-preview.png")
    streak_boxes = (
        (0, 0, 768, 480), (768, 0, 1536, 480),
        (0, 480, 768, 1024), (768, 480, 1536, 1024),
    )
    for target, bounds in zip((3, 7, 14, 30), streak_boxes):
        save_icon(streak.crop(bounds), f"streak-{target}")

    families = {
        "learning": (1, 10, 30),
        "word": (10, 50, 100),
        "phrase": (10, 30, 50),
        "quiz": (20, 100, 500),
    }
    for category, targets in families.items():
        sheet = on_white(Image.open(HERE / f"{category}-source.png"))
        # The word edit shifts its third group across the nominal grid boundary.
        columns = (0, 495, 975, 1536) if category == "word" else (0, 512, 1024, 1536)
        for index, target in enumerate(targets):
            save_icon(sheet.crop((columns[index], 0, columns[index + 1], sheet.height)), f"{category}-{target}")

    # A review board contains actual runtime assets, not a separate design mockup.
    board = Image.new("RGB", (1536, 5 * 384), "white")
    all_families = {"streak": (3, 7, 14, 30), **families}
    for row, (category, targets) in enumerate(all_families.items()):
        for column, target in enumerate(targets):
            board.paste(Image.open(OUTPUT / f"{category}-{target}.webp"), (column * 384, row * 384))
    board.save(HERE / "collection-board.png")
    print(f"Prepared {len(list(OUTPUT.glob('*.webp')))} fresh achievement illustrations")


if __name__ == "__main__":
    main()
