# 素材とライセンスの記録

更新日：2026-11-25

Noroshi が使っている素材（アイコン・書体・効果音・絵）と、そのライセンス。
ライブラリ（npm のパッケージ）のライセンスは README の「使っているライブラリ」にある。素材を足したら、ここに 1 行足す。

## アイコン・書体

| 素材 | 使いみち | ライセンス | 入手元 |
| --- | --- | --- | --- |
| pixelarticons | 画面のアイコン（SVG のパスを同梱） | MIT | https://github.com/halfmage/pixelarticons |
| Feather（settings の歯車だけ） | 設定の歯車のアイコン（SVG のパスを `src/components/icons/data.ts` に同梱） | MIT | https://github.com/feathericons/feather |
| M PLUS Rounded 1c | 見出し・名前・数字 | SIL Open Font License 1.1 | Google Fonts |

## 効果音

どれも `scripts/make-sounds.mjs` が数式から作る合成音（サイン波と雑音）。外の音源は使っていない（ライセンスの確かめが要らない）。

| 音 | 使いみち |
| --- | --- |
| send・zap・alert | 送った・Zap・通知 |
| coin・puff・crackle・pop | 演出レイヤー（コイン・煙・火・紙吹雪） |
| key・ding | タイプライター音（遊び機能。打鍵・送るときのベル） |
| bootChime・bootSmoke・bootBell | 起動音（遊び機能。チャイム・のろし・鐘） |

## 絵

| 素材 | 作り方 |
| --- | --- |
| アプリのアイコン（「の」） | 自作（`assets/icon/noroshi-art.svg`） |
| のろしスタンプ・文字スタンプ | 自作（`scripts/stamps/`。文字は M PLUS Rounded 1c で描く） |
| のろしくん・広場のドット絵・演出の粒 | 自作（コードで描く） |
| 壁紙の模様・季節フレームの飾り | 自作（コードで描く SVG。`components/scene2/`） |

## 外のデータ

| データ | 取り先 | 条件 |
| --- | --- | --- |
| ブロック高・価格・半減期 | mempool.space の公開 API | 鍵なし・無料。使う機能がオンのあいだだけ問い合わせる |

## これから足すとき

- 無料で使える素材（GitHub で公開されているものなど）を使うときは、ライセンスの原文を読み、再配布・改変・商用の条件を確かめる
- 表示（クレジット）が要るライセンスは、ここと、アプリの 設定 → アプリの情報 に書く
- ライセンスがはっきりしない素材は使わない
