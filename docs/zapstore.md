# Zapstore に Android 版を出す手順

Android 版の Noroshi を [Zapstore](https://zapstore.dev)（Nostr で配るアプリの置き場）に出すときの手順です。
イシュー #112（外の人からの提案）をもとに、このリポジトリに合わせて書きました。`zsp` の細かい使い方は版で変わるので、
実際に流す前に `zsp --help` と Zapstore の公式の案内で確かめてください（このメモの作業環境では `zsp` を動かしていません）。

## はじめに決めること（あとから変えられない）

- **Android のパッケージ名**：いまは `app.json` の `android.package` が仮の `com.example.satsosnostr` のままです。
  Zapstore も Android も、パッケージ名が違えば別のアプリとして扱うので、**はじめて出す前に** 本番の名前
  （たとえば iPhone と同じ `com.itokichi.noroshi`）に決めて書き換えてください。変えたあとはビルドし直しが要ります
- **署名の鍵**：Android のアプリの署名（APK の鍵）と、Zapstore に出すときの Nostr の鍵の 2 つがあります。
  どちらも、はじめて出したときと同じ鍵でずっと出し続ける必要があります（違う鍵だと別のアプリ・署名のエラーになる）
  - APK：EAS Build が預かっている鍵で署名されます（`eas credentials` で確かめられる）。`scripts/android.sh` で
    Mac の鍵（`~/.noroshi/android/release.keystore`）で作った APK は、**Zapstore には出さない**（鍵が違う）
  - Nostr：開発者の npub（`src/legal/legal.json` の連絡先）で署名する。nsec を環境変数・シェルの履歴・ファイルに残さず、
    ブラウザ拡張（NIP-07）か署名アプリ（NIP-46）で署名する

## 毎回の手順

1. 版を上げる：`app.json` の `version`。Android の versionCode は `eas.json` の `autoIncrement` が上げる
2. EAS で本番の署名の APK を作る：

   ```bash
   npx eas-cli@27.11.0 build --platform android --profile android-apk
   ```

   できた APK を手元に落とし、署名を確かめる（Android SDK の `apksigner`）：

   ```bash
   apksigner verify --print-certs app.apk
   ```

   前に出した APK と同じ証明書（SHA-256）か、パッケージ名が本番のものかを見る
3. リポジトリの直下に `zapstore.yaml` を置く（下の例）。アイコン・スクリーンショットの場所は実在するものにする
   （ないと Blossom への送信で失敗する）
4. 確かめる：

   ```bash
   zsp publish --check zapstore.yaml
   ```

5. 出す（ブラウザ拡張で署名を承認する）：

   ```bash
   SIGN_WITH=browser zsp publish zapstore.yaml
   ```

6. zapstore.dev と Zapstore のアプリで、新しい版が出て入れられるかを確かめる

## zapstore.yaml の例

```yaml
name: Noroshi
summary: 見たいものだけを、好みの見た目で見る Nostr クライアント
description: |
  Noroshi（のろし）は、Nostr という分散型の SNS を読み書きするためのアプリです。
  タイムライン・DM（NIP-17）・Zap・Kemuri（ストーリー）・グループチャット（Marmot）などに対応しています。
tags: [nostr, social]
license: MIT
website: https://github.com/Itokichi0000/nostr-client
icon: assets/icon/icon-512.png
images:
  - <スクリーンショットのパス>.png
release_notes: <この版で変わったことの文、または文のファイルのパス>
```

## 気をつけること

- **EAS Update（OTA）で届くのは JavaScript の変更だけ**です。ネイティブの部品・`app.json`・ライブラリが変わったら、
  Zapstore にも新しい APK を出す（TestFlight と同じ判断。CLAUDE.md 10-64 章）
- APK を GitHub Releases に置けば、`zsp` がそこから取ってくる形も使えます（リポジトリを公開したあと）。
  置かないときは、手元の APK のパスを渡します
- Zapstore に出した版と、`scripts/android.sh` で自分の端末に入れた版は鍵が違うので、上書きして入れられません
  （CLAUDE.md 10-61 章）
