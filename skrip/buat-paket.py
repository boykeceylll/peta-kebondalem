#!/usr/bin/env python3
"""Buat ZIP bersih proyek untuk analisis (mis. Claude/ChatGPT) atau arsip.

Tidak menyertakan .git, backup *.bak-*, dist/, rilis/, __pycache__, atau ZIP lain.

Pemakaian:
  python skrip/buat-paket.py
  python skrip/buat-paket.py --out ~/storage/downloads/peta-kebondalem-untuk-chatgpt.zip
"""
import argparse
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "rilis" / "peta-kebondalem-analisis-claude.zip"
PREFIX = "peta-kebondalem"

ROOT_FILES = [
    "index.html",
    "admin.html",
    "admin.css",
    "admin.js",
    "style.css",
    "app.js",
    "peta2d.js",
    "motion.js",
    "config.js",
    "manifest.webmanifest",
    "sw.js",
    "netlify.toml",
    "wrangler.toml",
    "_headers",
    ".nojekyll",
    ".gitignore",
    "README.md",
    "CATATAN-ANALISIS.md",
    "CATATAN-CHATGPT.md",
]
DIRS = ["bahasa", "data", "fonts", "icons", "vendor/maplibre", "vendor/leaflet", "skrip", ".github"]
LEWATI_BAGIAN = {".git", "dist", "rilis", "__pycache__", "node_modules"}


def kumpulkan_file():
    files = []
    for rel in ROOT_FILES:
        p = ROOT / rel
        if not p.is_file():
            raise SystemExit(f"File tidak ditemukan: {rel}")
        files.append(p)
    for rel_dir in DIRS:
        base = ROOT / rel_dir
        if not base.is_dir():
            raise SystemExit(f"Folder tidak ditemukan: {rel_dir}")
        for p in sorted(base.rglob("*")):
            if not p.is_file():
                continue
            bagian = set(p.relative_to(ROOT).parts)
            if bagian & LEWATI_BAGIAN:
                continue
            if p.name.endswith((".pyc", ".bak")) or ".bak-" in p.name:
                continue
            files.append(p)
    return files


def main():
    parser = argparse.ArgumentParser(description="Buat ZIP bersih proyek peta-kebondalem.")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="path ZIP keluaran")
    args = parser.parse_args()

    out = Path(args.out).expanduser().resolve()
    files = kumpulkan_file()
    out.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in files:
            arcname = f"{PREFIX}/{p.relative_to(ROOT).as_posix()}"
            zf.write(p, arcname)

    print(f"ZIP dibuat: {out}")
    print(f"Isi: {len(files)} file, {out.stat().st_size / 1024:.1f} KiB")


if __name__ == "__main__":
    main()
