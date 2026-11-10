"""Clean and palette-match the AI badge, then trace real editable SVG paths.

Run: UV_OFFLINE=1 uv run --with vtracer==0.6.15 --with pillow --with numpy python design/achievement-redesign/ultimate-20261110/prepare.py
"""
from collections import deque
from pathlib import Path
import json
import subprocess
import xml.etree.ElementTree as ET

import numpy as np
from PIL import Image
import vtracer

ROOT = Path(__file__).resolve().parent
PALETTE = ["#252735", "#ffffff", "#9bf1cd", "#ffcf3a", "#ed91c5", "#ceb0f6", "#ac79f2"]
COLORS = np.array([tuple(bytes.fromhex(c[1:])) for c in PALETTE], dtype=np.int32)
image = Image.open(ROOT / "ultimate-original.png").convert("RGBA")
pixels = np.asarray(image).copy()
mask = pixels[:, :, 3] >= 180
height, width = mask.shape
visited = np.zeros_like(mask)
components = []
for sy, sx in zip(*np.where(mask)):
    if visited[sy, sx]:
        continue
    pending = deque([(sy, sx)])
    visited[sy, sx] = True
    component = []
    while pending:
        y, x = pending.popleft()
        component.append((y, x))
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < height and 0 <= nx < width and mask[ny, nx] and not visited[ny, nx]:
                visited[ny, nx] = True
                pending.append((ny, nx))
    components.append(component)
# All intended parts share one white sticker border. Discard disconnected specks.
largest = max(components, key=len)
clean_mask = np.zeros_like(mask)
ys, xs = zip(*largest)
clean_mask[ys, xs] = True
rgb = pixels[:, :, :3].astype(np.int32)
nearest = ((rgb[:, :, None, :] - COLORS[None, None, :, :]) ** 2).sum(axis=3).argmin(axis=2)
pixels[:, :, :3] = COLORS[nearest]
pixels[:, :, 3] = np.where(clean_mask, 255, 0)
flat = Image.fromarray(pixels)
bounds = flat.getbbox()
assert bounds and bounds[0] > 0 and bounds[1] > 0 and bounds[2] < width and bounds[3] < height, "Source badge must not touch canvas edges"
crop = flat.crop(bounds)
framed = Image.new("RGBA", (crop.width + 16, crop.height + 16))
framed.paste(crop, (8, 8))
framed.save(ROOT / "ultimate-flat-source.png")
svg_path = ROOT / "ultimate.svg"
vtracer.convert_image_to_svg_py(
    str(ROOT / "ultimate-flat-source.png"), str(svg_path),
    colormode="color", hierarchical="stacked", mode="spline",
    filter_speckle=8, color_precision=8, layer_difference=16,
    corner_threshold=70, length_threshold=3.5, max_iterations=10,
    splice_threshold=45, path_precision=2,
)
ns = "http://www.w3.org/2000/svg"
ET.register_namespace("", ns)
tree = ET.parse(svg_path)
root = tree.getroot()
paths = list(root)
for item in paths:
    root.remove(item)
root.set("viewBox", "0 0 240 240")
root.set("width", "240")
root.set("height", "240")
root.set("role", "img")
ET.SubElement(root, f"{{{ns}}}title").text = "满载星光 · EasySpeak 终极成就"
# Match the exact 198/240 silhouette extent used by the selected collection.
scale = 198 / max(crop.width, crop.height)
tx = (240 - crop.width * scale) / 2 - 8 * scale
ty = (240 - crop.height * scale) / 2 - 8 * scale
group = ET.SubElement(root, f"{{{ns}}}g", {"transform": f"translate({tx:.4f} {ty:.4f}) scale({scale:.6f})"})
group.extend(paths)
tree.write(svg_path, encoding="unicode")
renderer = """
const sharp = require('sharp');
const path = require('path');
const root = process.argv[1];
(async () => {
 for (const size of [1024, 480, 240, 96, 64]) {
  await sharp(path.join(root, 'ultimate.svg'), {density: 384})
   .resize(size,size).png().toFile(path.join(root, `ultimate-${size}.png`));
 }
 await sharp(path.join(root,'ultimate-480.png')).webp({quality:95}).toFile(path.join(root,'ultimate.webp'));
})().catch(e => { console.error(e.message); process.exit(1); });
"""
subprocess.run(["node", "-e", renderer, str(ROOT)], check=True)
report = {
    "source_dimensions": list(image.size), "source_mode": image.mode,
    "source_badge_bounds": list(bounds),
    "source_components": len(components), "retained_component_pixels": len(largest),
    "removed_component_pixels": sum(map(len, components)) - len(largest),
    "palette": PALETTE, "svg_paths": len(list(root.iter(f"{{{ns}}}path"))),
    "viewBox": "0 0 240 240", "silhouette_extent": 198,
    "method": "AI raster, alpha component cleanup, existing collection palette quantization, VTracer spline tracing",
}
assert report["svg_paths"] > 0
assert not any(tag in svg_path.read_text() for tag in ["<image", "data:image", "<filter", "<linearGradient"])
for size in [1024, 480, 240, 96, 64]:
    asset = Image.open(ROOT / f"ultimate-{size}.png").convert("RGBA")
    assert asset.size == (size, size)
    alpha = asset.getchannel("A")
    assert alpha.getextrema() == (0, 255)
    assert alpha.getpixel((0, 0)) == 0
(ROOT / "asset-validation.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
print(json.dumps(report, ensure_ascii=False))
