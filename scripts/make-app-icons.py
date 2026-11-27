# アイコンを作り直す：assets/icon/noroshi-art.png（原本の絵、正方形）から、アプリ・Web・Android・Mac のアイコンを書き出す。
#   node scripts/make-icon-art.mjs   （原本の SVG を PNG にする。絵を変えたときだけ）
#   python3 scripts/make-app-icons.py
# 使うのは Pillow だけ（10-31 章の文字スタンプと同じ）
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ART = ROOT / "assets/icon/noroshi-art.png"
MARK = ROOT / "assets/icon/noroshi-mark.png"  # 形だけ（透明の地に黒）。テーマアイコン・通知のアイコン用

art = Image.open(ART).convert("RGB")
BG = art.getpixel((4, 4))  # 絵の地の色。余白・Android の地はこの色（起動画面の地は app.json に同じ色を書く）
mark = Image.open(MARK).convert("RGBA").getchannel("A")


def square(size):
    return art.resize((size, size), Image.LANCZOS)


def padded(size, scale):
    """絵を scale に縮めて、地の色の正方形の真ん中に置く（maskable・Android の絵）"""
    out = Image.new("RGB", (size, size), BG)
    inner = round(size * scale)
    out.paste(square(inner), ((size - inner) // 2, (size - inner) // 2))
    return out


def glow_mask(size, scale):
    """形だけ（noroshi-mark.png）を scale に縮めて真ん中に。テーマアイコン・通知のアイコン用（色は OS が付ける）"""
    out = Image.new("L", (size, size), 0)
    inner = round(size * scale)
    out.paste(mark.resize((inner, inner), Image.LANCZOS), ((size - inner) // 2, (size - inner) // 2))
    return out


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
# maskable は真ん中の円（直径 80%）だけが見える。右上の泡が切れないよう 0.72 に
save(padded(192, 0.72), "assets/icon/icon-maskable-192.png")
save(padded(512, 0.72), "assets/icon/icon-maskable-512.png")
for n in (16, 32, 48):
    save(square(n), f"assets/icon/favicon-{n}.png")
save(square(48), "assets/favicon.png")
square(48).save(ROOT / "assets/icon/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
print("書きました： assets/icon/favicon.ico")

# Android：形が変わるアイコンは、108dp のうち見える 72dp（2/3）に絵を収める。端は地の色に溶かす
save(Image.new("RGB", (1024, 1024), BG), "assets/android/icon-background.png")
# 丸く切る機種でも右上の泡が切れないよう、見える 72dp より少し小さく（0.58）置く
fg = padded(1024, 0.58).convert("RGBA")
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
