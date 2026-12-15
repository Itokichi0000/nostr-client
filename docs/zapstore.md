# Zapstore に Android 版を出す手順

Android 版の Noroshi を [Zapstore](https://zapstore.dev)（Nostr で配るアプリの置き場）に出すときの手順です。
掲載ページは https://zapstore.dev/apps/com.matthew.noroshi です（2026-12-01 に 0.1.0 を掲載。0.2.0 は出さずに 0.2.1 を出す）。
道具の `zsp` は版で使い方が変わるので、実際に流す前に `zsp --help` と Zapstore の公式の案内でも確かめてください。

## 変えないもの

- **Android のパッケージ名**：`com.matthew.noroshi`（`app.json` の `android.package`）。変えると別のアプリになり、更新が届きません
- **APK の署名の鍵**：EAS Build が預かっている鍵（証明書の SHA-256 は `f19c3c9a…`）。`scripts/android.sh` が Mac の鍵（`~/.noroshi/android/release.keystore`）で作った APK は、**Zapstore には出さない**（鍵が違う）
- **出す人の Nostr の鍵**：開発者の npub（`src/legal/legal.json` の連絡先）。nsec を環境変数・シェルの履歴・ファイルに残さず、署名アプリ（NIP-46）かブラウザ拡張（NIP-07）で署名する

## Google のライブラリを外した APK

Zapstore は APK の中身を読み、Google のライブラリがあると掲載ページに印を付けます（0.1.0 には「Google services」「Shares data」が付いた）。
Noroshi は Android で FCM（プッシュ）も Play Install Referrer も使っていないので、Zapstore 用の APK からは外します。

- EAS の `android-apk` プロファイルは `NOROSHI_NO_GOOGLE=1` で作る（`eas.json`）。`plugins/withoutGoogle.js` が、アプリに詰める部品から
  `com.google.firebase`・`com.google.android.gms`・`com.google.android.datatransport`・`com.android.installreferrer` を外し、
  FCM の受け口（`ExpoFirebaseMessagingService`）・FCM の meta-data・expo-image-picker が足す Play 開発者サービスの目印（`ModuleDependencies`）もマニフェストから外す
- この APK では Android のプッシュの登録をしない（`src/nostr/push.ts`）。アプリを閉じているあいだの通知は、自分の通知サーバー＋ntfy で届ける
- 確かめ方：作った APK に Google のクラスが残っていないか

  ```bash
  unzip -p app.apk 'classes*.dex' | strings | grep -E 'Lcom/google/(firebase|android/gms)|Lcom/android/installreferrer' | head
  ```

  何も出なければよい

## プライバシーのための Zapstore 版だけの違い（2026-12-11）

Zapstore の利用者は Google を避け、プライバシーを重く見る人が多い。Zapstore 版（`android-apk`）だけ、次のようにしている。

| 何を | どうしたか | どこで |
| --- | --- | --- |
| Expo の更新サーバー（u.expo.dev） | つながない（`updates.enabled: false`・確かめない）。開くたびに第三者へ届く通信になり、Zapstore が確かめた APK と違うコードをあとから届けられる形にもなるため。直しは APK を出し直して届ける | `app.config.js` |
| 使わない権限（`SYSTEM_ALERT_WINDOW`） | 外す（React Native の開発用の画面のためにライブラリが足すもの） | `plugins/withoutGoogle.js` |
| 外のサービスに自動でつながる機能 | オフで始める：リンクのプレビュー（開いた人の IP が相手のサイトにわかる）・新しいブロックで流れ星（mempool.space に毎分）。設定でオンにできる | `src/lib/prefs.ts`（`EXPO_PUBLIC_ZAPSTORE`） |
| 翻訳 | Google 翻訳を開かない（設定にも出さない）。翻訳サーバー（LibreTranslate・DeepL）を入れたときだけ訳す | `src/lib/translate.ts`・`TranslateSettings.tsx` |

- 印は `eas.json` の `EXPO_PUBLIC_ZAPSTORE=1`（JavaScript で読むのは `src/lib/zapstoreBuild.ts` だけ）。iPhone・Web・Mac は今までどおり
- 前の版から更新した人の設定（リンクのプレビューなど）は、保存してあるものをそのまま使う（変わるのは新しく入れた人の初期値だけ）
- 確かめ方：APK のマニフェストに `expo.modules.updates.ENABLED` が false、`EXPO_UPDATE_URL` と `SYSTEM_ALERT_WINDOW` がないこと

  ```bash
  aapt2 dump xmltree app.apk --file AndroidManifest.xml | grep -E 'updates.ENABLED|EXPO_UPDATE_URL|SYSTEM_ALERT'
  ```

## 毎回の手順

1. 版を上げる：`app.json` の `version`（**版の番号は本人が決める**）。Android の versionCode は `eas.json` の `autoIncrement` が上げる
2. EAS で本番の署名の APK を作る：

   ```bash
   npx eas-cli@latest build --platform android --profile android-apk
   ```

   できた APK を `zapstore-build/noroshi.apk` に置き、署名とパッケージ名を確かめる（Android SDK の `apksigner`・`aapt`）：

   ```bash
   apksigner verify --print-certs zapstore-build/noroshi.apk
   ```

   証明書の SHA-256 が前に出した APK と同じ（`f19c3c9a…`）か、パッケージ名が `com.matthew.noroshi` かを見る。上の「Google のクラスが残っていないか」も見る
3. `docs/zapstore/release-notes.md` に、この版で変わったことを書く（見出しに版の番号）
4. 確かめる：

   ```bash
   zsp check zapstore.yaml
   ```

5. 出す（署名アプリで承認する）：

   ```bash
   zsp publish zapstore.yaml
   ```

6. zapstore.dev と Zapstore のアプリで、新しい版が出て入れられるか、掲載ページの印（Google services・Shares data・No source）が消えたかを確かめる

## 設定（zapstore.yaml）

リポジトリ直下の `zapstore.yaml`。ソースは公開しているので `repository` にリンクを書いている（掲載ページの「Source code」に出る）。
アイコン・スクリーンショット（`docs/zapstore/`）の場所は実在するものにする（ないと Blossom への送信で失敗する）。

## 気をつけること

- **EAS Update（OTA）で届くのは JavaScript の変更だけ**です。ネイティブの部品・`app.json`・ライブラリが変わったら、
  Zapstore にも新しい APK を出す（TestFlight と同じ判断。CLAUDE.md 10-64 章）
- Zapstore に出した版と、`scripts/android.sh` で自分の端末に入れた版は鍵が違うので、上書きして入れられません
  （CLAUDE.md 10-61 章）
