# ラジオたいそう皆勤賞のバッジの絵（512 四方の PNG）。python3 scripts/make-taiso-badge.py で assets/badges/radio-taiso.png を作る
# 金のメダルに朱色のリボン、真ん中に「皆勤賞」、上に「ラジオたいそう」、下に 10 のハンコ
import math
from PIL import Image, ImageDraw, ImageFont

S = 512
FONT = "node_modules/@expo-google-fonts/m-plus-rounded-1c/900Black/MPLUSRounded1c_900Black.ttf"
SHU = (217, 65, 43)
GOLD = (247, 190, 60)
GOLD_D = (205, 140, 30)
CREAM = (255, 246, 222)

img = Image.new("RGBA", (S * 2, S * 2), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
k = 2  # 2 倍で描いて縮める（ふちをなめらかに）

def P(x, y):
    return (x * k, y * k)

# リボン（2 本）
for sx in (-1, 1):
    cx = 256 + sx * 70
    pts = [P(cx - 46, 300), P(cx + 46, 300), P(cx + 46 + sx * 20, 500), P(cx + sx * 10, 460), P(cx - 46 + sx * 20, 500)]
    d.polygon(pts, fill=SHU)
    d.line([P(cx - 20, 300), P(cx - 20 + sx * 10, 470)], fill=(255, 255, 255, 120), width=6 * k)

# メダル（ふち → 地 → 内側）
R = 190
c = (256 * k, 236 * k)
d.ellipse([c[0] - R * k, c[1] - R * k, c[0] + R * k, c[1] + R * k], fill=GOLD_D)
d.ellipse([c[0] - (R - 14) * k, c[1] - (R - 14) * k, c[0] + (R - 14) * k, c[1] + (R - 14) * k], fill=GOLD)
d.ellipse([c[0] - (R - 34) * k, c[1] - (R - 34) * k, c[0] + (R - 34) * k, c[1] + (R - 34) * k], fill=CREAM)
# ふちの点（ぎざぎざ）
for i in range(36):
    a = i / 36 * math.tau
    x = c[0] + math.cos(a) * (R - 7) * k
    y = c[1] + math.sin(a) * (R - 7) * k
    d.ellipse([x - 4 * k, y - 4 * k, x + 4 * k, y + 4 * k], fill=(255, 225, 120))

def text(s, size, y, fill):
    f = ImageFont.truetype(FONT, size * k)
    w = d.textlength(s, font=f)
    d.text((c[0] - w / 2, y * k), s, font=f, fill=fill)

text("ラジオたいそう", 30, 118, GOLD_D)
text("皆勤賞", 92, 168, SHU)
# 10 のハンコ（2 列に 5 こ）
for i in range(10):
    row, col = divmod(i, 5)
    x = c[0] + (col - 2) * 34 * k
    y = (300 + row * 32) * k
    d.ellipse([x - 12 * k, y - 12 * k, x + 12 * k, y + 12 * k], outline=SHU, width=3 * k)
    f = ImageFont.truetype(FONT, 14 * k)
    w = d.textlength("出", font=f)
    d.text((x - w / 2, y - 11 * k), "出", font=f, fill=SHU)

img.resize((S, S), Image.LANCZOS).save("assets/badges/radio-taiso.png", optimize=True)
print("assets/badges/radio-taiso.png")
