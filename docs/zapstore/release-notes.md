# Noroshi（次の版）

<!-- 版の番号（app.json の version）は、出す前に本人が決めて見出しに書く -->

ソースを公開し、Google のライブラリを外しました。 / Source code is now public, and Google libraries are gone.

- ソースコードを MIT で公開（https://github.com/Itokichi0000/nostr-client） / Source code published under MIT
- Firebase（FCM）と Play Install Referrer を外した（データを Google に送る部品がない） / Removed Firebase (FCM) and Play Install Referrer — nothing sends data to Google
- Amber などの署名アプリでログイン（NIP-55） / Sign in with a signer app such as Amber (NIP-55)
- Tor を通してリレーにつなげる（設定 → リレー → くわしい設定） / Connect to relays over Tor (Settings → Relays → Advanced)
- 写真の送信・翻訳のしかた（LibreTranslate・DeepL）・落書きの GIF などの直し / Fixes for photo uploads, translation (LibreTranslate, DeepL), doodle GIFs and more
