"""Rasterize the existing E wordmark; does not generate a new brand identity."""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--font", default="/System/Library/Fonts/Supplemental/Georgia Bold Italic.ttf")
    args = parser.parse_args()
    output = Path(__file__).resolve().parents[3] / "web/public/icons"
    output.mkdir(parents=True, exist_ok=True)
    for name, size in [
        ("icon-180.png", 180),
        ("icon-192.png", 192),
        ("icon-512.png", 512),
        ("icon-maskable-512.png", 512),
    ]:
        scale = 3
        image = Image.new("RGB", (size * scale, size * scale), "#24664F")
        draw = ImageDraw.Draw(image)
        font = ImageFont.truetype(args.font, round(size * scale * 0.61))
        bounds = draw.textbbox((0, 0), "E", font=font)
        position = (
            (size * scale - bounds[2] - bounds[0]) / 2,
            (size * scale - bounds[3] - bounds[1]) / 2,
        )
        draw.text(position, "E", font=font, fill="white")
        image.resize((size, size), Image.Resampling.LANCZOS).save(output / name)


if __name__ == "__main__":
    main()
