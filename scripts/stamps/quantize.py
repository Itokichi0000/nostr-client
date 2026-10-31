# スタンプの PNG を 48 色に減らす（アプリに同梱する data.ts を小さくするため。透明はそのまま）。
# 使い方: cd scripts/stamps && python3 quantize.py zabuton harisen moji_doon …（assets/stamps/<名前>.png を書き換える）
import os
import sys

from PIL import Image

here = os.path.dirname(os.path.abspath(__file__))
for name in sys.argv[1:]:
    path = os.path.join(here, "../../assets/stamps", f"{name}.png")
    im = Image.open(path).convert("RGBA")
    im.quantize(colors=48, method=Image.Quantize.FASTOCTREE).save(path, optimize=True)
    print("quantized", name, os.path.getsize(path), "bytes")
