#!/usr/bin/env python3
"""Buat ikon PNG sederhana untuk PWA (180, 192, 512 px)."""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "icons")


def draw_icon(size, path):
    scale = size / 512.0
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Latar biru membulat
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(96 * scale), fill=(27, 111, 209, 255))

    # Jalan/peta lipat abstrak (putih transparan)
    for i, x0 in enumerate((0.14, 0.42, 0.70)):
        x = int(x0 * size)
        w = int(0.14 * size)
        y_top = int((0.18 if i % 2 == 0 else 0.14) * size)
        y_bot = int((0.86 if i % 2 == 0 else 0.82) * size)
        d.rounded_rectangle([x, y_top, x + w, y_bot], radius=int(12 * scale), fill=(255, 255, 255, 40))

    # Pin lokasi putih
    cx, cy = size / 2.0, size * 0.43
    R = size * 0.155
    d.ellipse([cx - R, cy - R, cx + R, cy + R], fill=(255, 255, 255, 255))
    d.polygon(
        [(cx - R * 0.86, cy + R * 0.5), (cx + R * 0.86, cy + R * 0.5), (cx, cy + R * 1.9)],
        fill=(255, 255, 255, 255),
    )
    d.ellipse(
        [cx - R * 0.42, cy - R * 0.42, cx + R * 0.42, cy + R * 0.42],
        fill=(27, 111, 209, 255),
    )

    img.save(path, "PNG")


def main():
    os.makedirs(OUT, exist_ok=True)
    for size in (180, 192, 512):
        draw_icon(size, os.path.join(OUT, f"icon-{size}.png"))
    print("Ikon dibuat di", OUT)


if __name__ == "__main__":
    main()
