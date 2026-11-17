# Noroshi の独自イベント・独自タグの仕様

更新日：2026-11-17

Noroshi は、できるだけ既存の NIP に従う。この文書は、NIP にない **Noroshi だけのデータ**の形をまとめたもの。
名前と番号は `src/nostr/customEvents.ts` の 1 か所にあり、ユニットテスト（`tests/unit/customEvents.test.ts`）が、
ここに全部書いてあること・NIP の kind と重ならないことを確かめる。

## 決まり

1. **ほかのクライアントで壊れないこと**がいちばん。独自のデータは、知らないクライアントが無視しても困らない形で付ける
   （追加のタグか、別のイベント）。本文は、ほかのクライアントでもそのまま読める文にする
2. 既存の NIP があるものは、必ずそれに従う。ここに足すのは、NIP にないものだけ
3. 新しい kind は、[NIP の一覧](https://github.com/nostr-protocol/nips)と重ならない番号を調べてから決める。
   タグの名前は `noroshi-` で始める。1 文字のタグ（リレーが索引にする）は独自に使わない
4. 他人が書いた独自のタグは、形と長さを確かめてから使う（読むところは、機能ごとに 1 か所）。知らない値は捨てる
5. 「だれが何を見たか」「どこにいるか」がわかるデータは、公開しない。ギフトラップ（NIP-59）で相手にだけ届け、
   本人が選んだときだけ送る
6. 秘密鍵・ウォレットの接続文字列を、独自のイベント・タグに入れない

## 独自の kind

どちらも、ギフトラップ（kind 1059）の中の rumor として送る。リレーにそのままの形では出ない。

| kind | 名前 | 中身 | 送り方 | コード |
| --- | --- | --- | --- | --- |
| 2771 | 足あと | 本文なし。`["p", 見られた人]` | 見た人の Noroshi が、見られた人の DM 用リレーへ。外の封筒に `["k","2771"]` と 30 日の `expiration`。自分宛ての控えは送らない | `src/nostr/footprints.ts` |
| 2772 | 見ました | Kemuri を見たこと。`["e", Kemuri の id]`・`["p", 上げた人]` | 上げた人にだけ。外の封筒に `["k","2772"]` と `expiration` | `src/nostr/stories.ts` |

- 送るのは、署名の確認が出ないログイン（秘密鍵をアプリに保存していて、鍵が開いているとき）で、設定がオンのときだけ
- 外の封筒の `k` タグは、通知サーバーが「新しい DM」と知らせないためのもの（`server/src/format.js`。番号はここと同じ）
- ほかのクライアント：NIP-17 を読むクライアントは、知らない kind の rumor として読み飛ばす

## 公開の投稿に付ける独自のタグ

### Kemuri（ストーリー）

土台は NIP-68 の写真の投稿（kind 20）＋ NIP-40 の `expiration`（24 時間まで）。ほかのクライアントでは、期限つきの写真・文の投稿に見える。

| タグ | 形 | 意味 |
| --- | --- | --- |
| `t` | `["t", "noroshi-story"]` | これは Kemuri（タイムラインに並べず、上の列に出す） |
| `noroshi-bg` | `["noroshi-bg", 地の色の id]` | 文字だけの Kemuri の地の色（`src/theme/storyLook.ts`。知らない id は捨てる） |
| `noroshi-size` | `["noroshi-size", 大きさの id]` | 文字だけの Kemuri の文字の大きさ |
| `noroshi-from` | `["noroshi-from", 元の人の公開鍵]` | ほかの人の Kemuri を自分の Kemuri に載せた。`["q", 元の id, "", 元の人]` と一緒に付ける |
| `noroshi-from-text` | `["noroshi-from-text", 文（500 文字まで）]` | 載せた元が文字だけのとき、その文（元が消えても見えるように） |
| `noroshi-audience` | `["noroshi-audience", "chosen"]` | **rumor の中だけ**。選んだ人だけに見せる Kemuri（親しい友達・選んだ人には、1 人ずつギフトラップで送る） |

- 読むのは `parseStory`（`src/nostr/stories.ts`）だけ。期限が 24 時間より長いものは Kemuri として扱わない
- `noroshi-from` の名前・アイコンは、元のイベントを取り寄せて署名と書いた人を確かめてから出す（載せた人の申告を信じない）

### 落書き：描く過程の再生

仕様は [docs/doodle.md](./doodle.md)（定数は `src/nostr/doodleSpec.ts`）。ここには名前だけを書く。

| 名前 | 値 | 何か |
| --- | --- | --- |
| 描き順のイベントの kind | `2773` | 落書きの線を描いた順に持つ、公開のイベント（ふつうの、置き換えないイベント） |
| `noroshi-doodle` | `["noroshi-doodle", 描き順のイベントの id, リレーの手がかり, 画像の sha256]` | kind 1 から描き順のイベントを指す（e タグは使わない） |

### NIP-29 の部屋の動画へのコメント

| タグ | 形 | 意味 |
| --- | --- | --- |
| `video-t` | `["video-t", 秒]`（`["video", URL]` と一緒に） | 部屋の返信（kind 9）が、動画のこの場面へのコメントであること。知らないクライアントでは、ふつうの返信 |

名前が `noroshi-` で始まらないのは、作ったときの形のまま（変えると、前のコメントが読めなくなる）。

## DM（NIP-17 の rumor）の中の独自のタグ

グループ DM・1 対 1 の DM の機能。本文は、ほかのアプリでも読める文にして、Noroshi の印をタグに入れる。
読むのは `readExtras`（`src/nostr/dm/extras.ts`）だけ。

| タグ | 形 | 意味 |
| --- | --- | --- |
| `noroshi-poll` | `["noroshi-poll", 質問, "single" か "multi"]` | 投票（選択肢は `noroshi-option`） |
| `noroshi-option` | `["noroshi-option", 選択肢]` | 投票の選択肢（並んだ順） |
| `noroshi-vote` | `["noroshi-vote", 投票の id, "0,2"]` | 投票の答え（選んだ番号） |
| `noroshi-edit` | `["noroshi-edit", 相手のメッセージの id]` | 編集（書いた本人のメッセージにだけ効く） |
| `noroshi-unsend` | `["noroshi-unsend", メッセージの id]` | 送信取消（書いた本人のメッセージにだけ効く） |
| `noroshi-announce` | `["noroshi-announce", メッセージの id]`（空で外す） | アナウンス（会話の上に出す） |
| `noroshi-icon` | `["noroshi-icon", 絵文字]` | グループのアイコン |
| `noroshi-nick` | `["noroshi-nick", 呼び名]` | グループの中の自分の呼び名 |
| `noroshi-leave` | `["noroshi-leave"]` | グループを抜けた |
| `noroshi-system` | `["noroshi-system", "rename" か "create"]` | 名前を変えた・グループを作った、の知らせ |

## 下書きの同期（NIP-37）の中の独自のタグ

NIP-37（kind 31234）の、NIP-44 で自分宛てに暗号化した中身に入れる。リレーには暗号文しか出ない。

| タグ | 形 | 意味 |
| --- | --- | --- |
| `noroshi-mention` | `["noroshi-mention", 表示の名前, 公開鍵]` | 下書きの中のメンション |
| `noroshi-media` | `["noroshi-media", JSON]` | 下書きに付けた、置き終わった写真・動画 |

## 置き換え型のイベントの d タグ

| kind | d タグ | 意味 |
| --- | --- | --- |
| 30000（NIP-51） | `noroshi-close-friends` | 親しい友達。人の一覧は NIP-44 で自分宛てに暗号化（公開のタグに入れない） |
| 30000（NIP-51） | `noroshi-list-<乱数>` | Noroshi で作った人のリスト（ほかのクライアントでも NIP-51 のリストとして読める） |
| 30003（NIP-51） | `noroshi-folder-<乱数>` | Noroshi で作ったブックマークのフォルダ（NIP-51 のブックマークのセット。名前は `title`、中の投稿は公開の `e` タグ。ほかのクライアントでもそのまま読める） |

## プロフィール（kind 0）に足す項目

知らないクライアントは読み飛ばす。保存するときは、ほかのクライアントが書いた知らない項目を消さない。

| 項目 | 値 | 意味 |
| --- | --- | --- |
| `noroshi_color` | アクセントの色の id | 名刺の色（`src/lib/cardColor.ts`） |
| `noroshi_layout` | `card`・`wide`・`poster`・`simple` | プロフィールの形（`src/lib/profileLayout.ts`） |

## 足すときの手順

1. 既存の NIP でできないかを先に調べる（NIP の原文を読む）
2. `src/nostr/customEvents.ts` に名前・番号を足す
3. この文書に、形・意味・ほかのクライアントでの見え方を書く
4. 読み書きの関数を 1 か所に作り、エンコード・デコードのユニットテストを `tests/unit/` に足す
5. `npm run test:unit` を通す（ここに書き忘れると落ちる）
