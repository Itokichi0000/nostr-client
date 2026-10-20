<p align="center">
  <img src="assets/icon/noroshi.svg" width="128" height="128" alt="Noroshi のアイコン">
</p>

# Noroshi（のろし）

Nostr クライアント。

名前は「狼煙（のろし）」から。丘から丘へ合図を中継していく狼煙を、中央サーバーを持たずにリレーが投稿を運ぶ Nostr になぞらえています。アイコンも、手前の丘で上げた煙を奥の丘が受け継ぐ様子を描いています。

## アイコン

`assets/icon/` にあります。SVG が原本で、PNG と ICO は SVG から書き出したものです。

| ファイル | 用途 |
|---|---|
| `noroshi.svg` | 原本（角丸） |
| `noroshi-small.svg` | 48px 以下向けの簡略版。奥の丘を省き、煙と炎を大きくしている |
| `noroshi-square.svg` | 角丸なしの全面版。OS 側で角を丸める用途向け |
| `noroshi-maskable.svg` | PWA の maskable アイコン用。絵柄を 80% に縮めてセーフゾーンに収めている |
| `favicon.ico` | 16 / 32 / 48px 入り（`noroshi-small.svg` から） |
| `favicon-16.png` `favicon-32.png` `favicon-48.png` | ファビコン（`noroshi-small.svg` から） |
| `apple-touch-icon.png` | 180px（`noroshi-square.svg` から） |
| `icon-192.png` `icon-512.png` | PWA 用（`noroshi.svg` から） |
| `icon-maskable-192.png` `icon-maskable-512.png` | PWA maskable 用（`noroshi-maskable.svg` から） |

主な色は次のとおりです。

| 用途 | 色 |
|---|---|
| 夜空（上 → 下） | `#2a1550` → `#5a2a9e` |
| 手前の丘 | `#1a0c33` |
| 奥の丘 | `#3b1d6e` |
| 煙 | `#f3ecff` |
| 炎 | `#ff8a3d` / `#ffd166` |

Web アプリに組み込むときの例:

```html
<link rel="icon" href="/assets/icon/favicon.ico" sizes="48x48">
<link rel="icon" href="/assets/icon/noroshi-small.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/icon/apple-touch-icon.png">
<meta name="theme-color" content="#2a1550">
```

```json
{
  "name": "Noroshi",
  "short_name": "Noroshi",
  "theme_color": "#2a1550",
  "background_color": "#2a1550",
  "icons": [
    { "src": "/assets/icon/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/assets/icon/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/assets/icon/icon-maskable-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable" },
    { "src": "/assets/icon/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```
