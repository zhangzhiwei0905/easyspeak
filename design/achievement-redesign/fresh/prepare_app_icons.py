"""Build native/PWA icons from the selected generated artwork without publishing."""

from pathlib import Path
import shutil
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw, ImageOps


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
BACKGROUND = "#F0F7F3"
BACKUP = HERE / "previous-app-icons"


def preserve(path):
    if path.exists():
        backup = BACKUP / path.relative_to(ROOT)
        if not backup.exists():
            backup.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, backup)


def save(image, path):
    preserve(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)


def foreground(art, size, fraction):
    contained = ImageOps.contain(art, (round(size * fraction), round(size * fraction)), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(contained, ((size - contained.width) // 2, (size - contained.height) // 2))
    return canvas


def main():
    raw = Image.open(HERE / "app-icon-source.png").convert("RGBA")
    # Ignore almost-transparent generation speckles when finding the real object.
    bounds = raw.getchannel("A").point(lambda value: 255 if value > 80 else 0).getbbox()
    art = raw.crop(bounds) if bounds else raw
    main_icon = Image.new("RGBA", (1024, 1024), BACKGROUND)
    main_icon = Image.alpha_composite(main_icon, foreground(art, 1024, 0.68)).convert("RGB")
    main_icon.save(HERE / "app-icon-final.png")
    main_icon.resize((256, 256), Image.Resampling.LANCZOS).save(HERE / "app-icon-preview.png")
    save(main_icon, ROOT / "assets/icon-only.png")
    save(main_icon, ROOT / "assets/icon-source.png")
    for name, size in (
        ("icon-180.png", 180), ("icon-192.png", 192),
        ("icon-512.png", 512), ("icon-maskable-512.png", 512),
    ):
        icon = main_icon.resize((size, size), Image.Resampling.LANCZOS)
        save(icon, ROOT / "web/public/icons" / name)
        save(icon, ROOT / "web/public/icons" / name.replace("icon-", "app-20261103-"))

    save(main_icon, ROOT / "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png")
    densities = {
        "ldpi": (36, None), "mdpi": (48, 108), "hdpi": (72, 162),
        "xhdpi": (96, 216), "xxhdpi": (144, 324), "xxxhdpi": (192, 432),
    }
    for density, (size, adaptive_size) in densities.items():
        folder = ROOT / "android/app/src/main/res" / f"mipmap-{density}"
        square = main_icon.resize((size, size), Image.Resampling.LANCZOS)
        save(square, folder / "ic_launcher.png")
        mask = Image.new("L", (size * 4, size * 4), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, size * 4, size * 4), fill=255)
        rounded = square.convert("RGBA")
        rounded.putalpha(mask.resize((size, size), Image.Resampling.LANCZOS))
        save(rounded, folder / "ic_launcher_round.png")
        if adaptive_size:
            # Android's adaptive foreground has a larger moving canvas.
            save(foreground(art, adaptive_size, 0.54), folder / "ic_launcher_foreground.png")

    color_path = ROOT / "android/app/src/main/res/values/ic_launcher_background.xml"
    preserve(color_path)
    tree = ET.parse(color_path)
    color = tree.getroot().find("color[@name='ic_launcher_background']")
    if color is None:
        raise RuntimeError("Missing Android launcher background color")
    color.text = BACKGROUND
    tree.write(color_path, encoding="utf-8", xml_declaration=True)

    preview = Image.new("RGB", (864, 416), "white")
    for x, size in ((24, 320), (392, 192), (640, 96), (784, 48)):
        preview.paste(main_icon.resize((size, size), Image.Resampling.LANCZOS), (x, (416 - size) // 2))
    preview.save(HERE / "app-icon-sizes.png")
    print("Updated Web/PWA, iOS, and Android icon resources; originals backed up.")


if __name__ == "__main__":
    main()
