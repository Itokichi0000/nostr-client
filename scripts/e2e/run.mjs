// Web 版を、テスト用のリレーとブラウザで自動で動かして確かめる（直したあとに壊れていないかを見る）。
//
//   npm run e2e              … Web 版を作り直してから確かめる
//   npm run e2e -- --no-build … 前に作ったもの（.e2e-dist）で確かめる
//
// はじめてのときだけ、ブラウザを入れる：npx playwright install chromium
// 公開リレーにはつながない（テスト用のリレーだけ）。ブラウザ拡張（NIP-07）は、テストの中で作った鍵で代わりをする
//
// 中身：harness.mjs（共通の道具）と tests/*.mjs（確かめ。番号の順に流れる）。
// 確かめを足すときは、まとまりの合う tests/ のファイルの末尾に test() を足す（新しいまとまりなら、番号の続きでファイルを作って下に足す）
import { main } from "./harness.mjs";

import "./tests/01-core.mjs";
import "./tests/02-noroshi-features.mjs";
import "./tests/03-dm-relays.mjs";
import "./tests/04-forgery.mjs";
import "./tests/05-dm-features.mjs";
import "./tests/06-conveniences.mjs";
import "./tests/07-looks-media-groups.mjs";
import "./tests/08-screens-plaza-profile.mjs";
import "./tests/09-amethyst-account-safety.mjs";
import "./tests/10-amethyst-emoji-feeds.mjs";
import "./tests/11-amethyst-lists.mjs";
import "./tests/12-amethyst-alerts-posts.mjs";
import "./tests/13-amethyst-media.mjs";
import "./tests/14-doodle.mjs";
import "./tests/15-amethyst-articles-events.mjs";
import "./tests/16-amethyst-money.mjs";
import "./tests/17-amethyst-performance.mjs";
import "./tests/18-amethyst-relays.mjs";
import "./tests/19-relay-efficiency.mjs";
import "./tests/20-details-writing.mjs";
import "./tests/21-details-reading.mjs";
import "./tests/22-designs.mjs";
import "./tests/23-phase1-first.mjs";
import "./tests/24-phase1-second.mjs";
import "./tests/25-phase0-foundation.mjs";
import "./tests/26-post-release-audit.mjs";
import "./tests/27-mochi-menu.mjs";
import "./tests/28-motion.mjs";
import "./tests/29-pre-release-review.mjs";
import "./tests/30-translate.mjs";
import "./tests/31-marmot.mjs";
import "./tests/32-play-defaults.mjs";
import "./tests/33-play-post2.mjs";
import "./tests/34-play-post1.mjs";
import "./tests/35-play-scene1.mjs";
import "./tests/36-play-draw2.mjs";
import "./tests/37-play-modes1.mjs";
import "./tests/38-play-collect7.mjs";
import "./tests/39-play-scene2.mjs";
import "./tests/40-play-modes2.mjs";
import "./tests/41-play-react4.mjs";
import "./tests/42-play-live8.mjs";
import "./tests/43-tour.mjs";

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
