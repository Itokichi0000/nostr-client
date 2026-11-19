# docs の目次

| ファイル | 中身 |
| --- | --- |
| [review/ARCHITECTURE.md](review/ARCHITECTURE.md) | コードの地図（フォルダ・主な流れ・確かめ方）。点検用の写しでは根元の `ARCHITECTURE.md` になる |
| [review/SECURITY.md](review/SECURITY.md) | 点検する人へ：セキュリティの読みどころ・わかっていて残しているもの。写しでは根元の `SECURITY.md` |
| [custom-events.md](custom-events.md) | Noroshi だけの kind・タグの仕様（`src/nostr/customEvents.ts` と対） |
| [doodle.md](doodle.md) | 落書き（描き順のイベント kind 2773 など）の仕様 |
| [MOTION_UX.md](MOTION_UX.md) | 動きと手ざわりの決まり（長さ・ばね・触覚） |
| [play-dev.md](play-dev.md) | 遊び機能の足し方（フラグ・登録の場所・確かめ方） |
| [roadmap.md](roadmap.md) | 機能追加のロードマップ（フェーズごとの計画と進み具合） |
| [credits.md](credits.md) | 素材とライセンスの記録 |
| [ai-factory.md](ai-factory.md) | GitHub Actions の AI Factory（issue から PR を作るしくみ）の準備 |
| [notes/](notes/) | 遊び機能のフェーズ 2〜9 を作った作業者の報告（決めたこと・実機で確かめてほしいこと） |
| [archive/](archive/) | 古い作業メモ（いまの作りとは違うところがある） |

点検用の写しは `bash scripts/make-review-copy.sh` で作り直す（`docs/` は写さず、`review/` の 2 つだけを根元に置く）。
