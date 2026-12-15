# Noroshi 0.2.1

ソースを公開し、Google のライブラリを外し、外へ勝手につながらない形にしました。 / Source code is now public, Google libraries are gone, and the app no longer contacts third parties on its own.

- ソースコードを MIT で公開（https://github.com/Itokichi0000/nostr-client） / Source code published under MIT
- Firebase（FCM）と Play Install Referrer を外した（データを Google に送る部品がない） / Removed Firebase (FCM) and Play Install Referrer — nothing sends data to Google
- 開いても開発者・Expo のサーバーには何も送らない（アップデートは Zapstore から） / Sends nothing to the developer or Expo when opened — updates come through Zapstore
- リンクのプレビュー・ブロック高はオフで始まる（設定でオン）。翻訳で Google 翻訳を開かない。使わない権限（ほかのアプリの上に重ねる）を外した / Link previews and block height start off (turn on in Settings); translation never opens Google Translate; removed an unused permission (draw over other apps)
- Amber などの署名アプリでログイン（NIP-55） / Sign in with a signer app such as Amber (NIP-55)
- Tor を通してリレーにつなげる（設定 → リレー → くわしい設定） / Connect to relays over Tor (Settings → Relays → Advanced)
- 写真の送信・翻訳のしかた（LibreTranslate・DeepL）・落書きの GIF などの直し / Fixes for photo uploads, translation (LibreTranslate, DeepL), doodle GIFs and more
