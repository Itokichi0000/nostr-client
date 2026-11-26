# アイコンを作り直す：assets/icon/noroshi-art.png（原本の絵、正方形）から、アプリ・Web・Android・Mac のアイコンを書き出す。
#   python3 scripts/make-app-icons.py
# 使うのは Pillow だけ（10-31 章の文字スタンプと同じ）
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ART = ROOT / "assets/icon/noroshi-art.png"
BG = (1, 1, 1)  # 絵の地（ほぼ黒）。余白・Android の地・起動画面の地はこの色

art = Image.open(ART).convert("RGB")


def square(size):
    return art.resize((size, size), Image.LANCZOS)


def padded(size, scale):
    """絵を scale に縮めて、地の色の正方形の真ん中に置く（maskable・Android の絵）"""
    out = Image.new("RGB", (size, size), BG)
    inner = round(size * scale)
    out.paste(square(inner), ((size - inner) // 2, (size - inner) // 2))
    return out


def glow_mask(size, scale):
    """明るいところ（煙・炎・水たばこ）だけの形。テーマアイコン・通知のアイコン用（色は OS が付ける）"""
    lum = padded(size, scale).convert("L")
    return lum.point(lambda v: max(0, min(255, (v - 24) * 3)))


def save(img, rel):
    path = ROOT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)
    print("書きました：", rel)


# iPhone・Expo（1024・透明なし。角は OS が丸める）と起動画面
save(square(1024), "assets/icon.png")
save(square(512), "assets/splash-icon.png")

# Web・PWA
save(square(180), "assets/icon/apple-touch-icon.png")
save(square(192), "assets/icon/icon-192.png")
save(square(512), "assets/icon/icon-512.png")
save(padded(192, 0.8), "assets/icon/icon-maskable-192.png")
save(padded(512, 0.8), "assets/icon/icon-maskable-512.png")
for n in (16, 32, 48):
    save(square(n), f"assets/icon/favicon-{n}.png")
save(square(48), "assets/favicon.png")
square(48).save(ROOT / "assets/icon/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
print("書きました： assets/icon/favicon.ico")

# Android：形が変わるアイコンは、108dp のうち見える 72dp（2/3）に絵を収める。端は地の色に溶かす
save(Image.new("RGB", (1024, 1024), BG), "assets/android/icon-background.png")
fg = padded(1024, 2 / 3).convert("RGBA")
fade = Image.new("L", (1024, 1024), 0)
ImageDraw.Draw(fade).rectangle((180, 180, 843, 843), fill=255)
fg.putalpha(fade.filter(ImageFilter.GaussianBlur(14)))
save(fg, "assets/android/icon-foreground.png")
mono = Image.new("RGBA", (1024, 1024), (255, 255, 255, 0))
mono.putalpha(glow_mask(1024, 0.6))
save(mono, "assets/android/icon-monochrome.png")
# 通知の小さなアイコン：明るいところの形だけを、24dp いっぱいに
shape = glow_mask(1024, 1.0)
box = shape.point(lambda v: 255 if v > 60 else 0).getbbox()
cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
half = max(box[2] - box[0], box[3] - box[1]) / 2 + 8
shape = shape.crop((round(cx - half), round(cy - half), round(cx + half), round(cy + half))).resize((96, 96), Image.LANCZOS)
note = Image.new("RGBA", (96, 96), (255, 255, 255, 0))
note.putalpha(shape)
save(note, "assets/android/notification-icon.png")

# Mac：1024 四方の中に、角を丸めた 824 四方の絵と、うすい影（Apple の形）
mac = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
corner = Image.new("L", (824, 824), 0)
ImageDraw.Draw(corner).rounded_rectangle((0, 0, 823, 823), radius=185, fill=255)
shadow = Image.new("L", (1024, 1024), 0)
shadow.paste(corner.point(lambda v: v * 0.28), (100, 110))
mac.putalpha(shadow.filter(ImageFilter.GaussianBlur(24)))
tile = square(824).convert("RGBA")
tile.putalpha(corner)
mac.alpha_composite(tile, (100, 100))
save(mac, "desktop/icons/icon.png")
