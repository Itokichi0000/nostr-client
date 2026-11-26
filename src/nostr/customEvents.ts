// Noroshi だけの kind・タグ・d タグ・プロフィールの項目の名前を、1 か所にまとめたもの。仕様は docs/custom-events.md。
//
// 決まり：
// - 既存の NIP があるものは NIP に従う。ここに足すのは、NIP にないものだけ
// - 独自のデータは「知らないクライアントが無視しても困らない形」で付ける（追加のタグか、別のイベント）
// - 新しい kind は、NIP の一覧（https://github.com/nostr-protocol/nips の README）と、ほかのクライアントが使っている番号に
//   重ならないことを調べてから足す。タグの名前は noroshi- で始める
// - 足したら docs/custom-events.md に書き、tests/unit/customEvents.test.ts を通す
// - このファイルは、同じく部品を持たない doodleSpec.ts のほかは何も import しない（ユニットテストと通知サーバーの確かめから、そのまま読めるように）

import { DOODLE_REF_TAG, DOODLE_STROKES_KIND } from "./doodleSpec";

/** 独自の kind（足あと・「見ました」はギフトラップ（NIP-59）の中の rumor で、リレーにそのままは出ない。落書きの描き順は公開） */
export const CUSTOM_KINDS = {
  /** 足あと：プロフィールを見たことを、相手にだけ知らせる（nostr/footprints.ts。通知サーバーの server/src/format.js と同じ値） */
  footprint: 2771,
  /** 「見ました」：Kemuri を見たことを、上げた人にだけ知らせる（nostr/stories.ts） */
  storyView: 2772,
  /** 落書きの描き順（公開のイベント。値と形は nostr/doodleSpec.ts・docs/doodle.md） */
  doodleStrokes: DOODLE_STROKES_KIND,
  /** DM の既読：最後に読んだ相手のメッセージを、その相手にだけ知らせる（nostr/dm/receiptMath.ts。通知サーバーの server/src/format.js と同じ値） */
  dmRead: 2781,
  /** DM の入力中：いま打っていることを、その相手にだけ知らせる（nostr/dm/receiptMath.ts。通知サーバーの server/src/format.js と同じ値） */
  dmTyping: 2782,
} as const;

/**
 * 独自の一時イベント（kind 20000〜29999。リレーは保存せず、いま購読している人にだけ配る）。公開のイベントなので、だれでも読める。
 * 焚き火部屋（遊び機能 campfireRoom）・乾杯（kanpai）。docs/custom-events.md
 */
export const LIVE_KINDS = {
  /** 焚き火部屋に「いる」（本文なし。1 分ごとに出しなおす） */
  campfire: 20771,
  /** 乾杯を押した */
  kanpai: 20772,
} as const;

/** 公開の投稿・Kemuri に付ける独自のタグ */
export const CUSTOM_TAGS = {
  // ── Kemuri（ストーリー。kind 20 に付ける。nostr/stories.ts）
  /** t タグの値：この写真・文は Kemuri（24 時間までで消えるもの） */
  story: "noroshi-story",
  /** rumor の中：見せる相手（"chosen" は選んだ人だけ） */
  storyAudience: "noroshi-audience",
  /** 文字だけの Kemuri の地の色（theme/storyLook.ts の id） */
  storyBg: "noroshi-bg",
  /** 文字だけの Kemuri の文字の大きさ */
  storySize: "noroshi-size",
  /** ほかの人の Kemuri を載せたとき：元の人の公開鍵 */
  storyFrom: "noroshi-from",
  /** ほかの人の Kemuri を載せたとき：元の文（元が消えても見えるように） */
  storyFromText: "noroshi-from-text",
  /** コメントをみんなに見せるか（"everyone"）、上げた人にだけか（"author"）。nostr/storyStickers.ts */
  storyComments: "noroshi-comments",
  /** ステッカー（投票・質問・クイズ・絵文字スライダー・カウントダウン・メンション・リンク・「あなたも」）。nostr/storyStickers.ts */
  storySticker: "noroshi-sticker",
  /** 置いた文字（位置・大きさ・色・書体・寄せ・回転・地）。nostr/storyStickers.ts */
  storyText: "noroshi-text",
  /** 写真・地の上にペンで描いた線（lib/doodleCodec.ts で縮めたもの） */
  storyInk: "noroshi-ink",
  /** 「あなたも」のお題をつないで上げた Kemuri：元の Kemuri の id とお題 */
  storyAddYours: "noroshi-addyours",
  /** ステッカーの答え（コメント kind 1111 に付ける）：ステッカーの id と値。nostr/storyComments.ts */
  storyAnswer: "noroshi-answer",
  /** ハイライト：Kemuri を期限のない投稿（写真・文字は kind 20、動画は kind 22）として上げ直したもの。値は元の Kemuri の id */
  storyHighlight: "noroshi-highlight",
  /** ハイライトのまとまり（kind 30006）の色：src/theme/highlightLook.ts の id。知らない id は読み飛ばす */
  highlightColor: "noroshi-color",
  /** ハイライトのまとまりの表紙の絵文字（写真のない表紙に大きく出す。8 文字まで） */
  highlightEmoji: "noroshi-emoji",
  /** ハイライトのまとまりの並び順（整数の文字列。大きいものが先） */
  highlightPos: "noroshi-pos",
  // ── 落書き：kind 1 から描き順のイベント（kind 2773）を指す（nostr/doodleSpec.ts・docs/doodle.md）
  doodleRef: DOODLE_REF_TAG,
  // ── 合言葉投稿（遊び機能 secretWord。kind 1 に付ける。lib/play/secretWord.ts）
  /** この投稿の本文は、合言葉で包んである（値は形の版 "v1"） */
  secret: "noroshi-secret",
  /** 合言葉のヒント（書いた人が付けたときだけ） */
  secretHint: "noroshi-secret-hint",
  // ── 俳句モード（遊び機能 haiku。kind 1 に付ける。lib/play/haiku.ts）
  /** 俳句・川柳（値は句の形 "5-7-5"）。本文は 3 行の文のまま */
  verse: "noroshi-verse",
  // ── 投稿の遊び（kind 1 などに付ける。読み書きは lib/play/postPlay.ts・fortune.ts。docs/custom-events.md）
  /** スクラッチ投稿：こすると読める（content-warning と一緒に付ける） */
  scratch: "noroshi-scratch",
  /** 手紙モード：封筒の形で出す（公開の投稿。宛先は p タグ） */
  letter: "noroshi-letter",
  /** サイコロ投稿：値は d6・d20・d100。目は投稿の id から決める */
  dice: "noroshi-dice",
  /** おみくじ投稿：結果は投稿の id から決める */
  omikuji: "noroshi-omikuji",
  /** 効果音付き投稿：値は音の名前（coin・puff・crackle・pop） */
  sound: "noroshi-sound",
  /** 21 文字チャレンジ：ちょうど 21 文字の投稿 */
  challenge21: "noroshi-challenge21",
  // ── 連打リアクション（遊び機能 rapidReact。kind 7 に付ける。lib/play/reactMath.ts の rapidCount・rapidTag）
  /** 押した回数（"1"〜"100"）。ほかのクライアントでは、ふつうの 1 つのリアクション */
  rapidCount: "noroshi-count",
  // ── みんなで遊ぶ（まとまり live8。lib/play/liveMath.ts・janken.ts。docs/custom-events.md）
  /** t タグの値：焚き火部屋の「いる」・乾杯の一時イベント（LIVE_KINDS） */
  campfire: "noroshi-campfire",
  /** 焚き火部屋の名前（24 文字まで） */
  campfireRoom: "noroshi-room",
  /** じゃんけん：手と乱数のハッシュ（["noroshi-janken", "v1", <sha256>]） */
  janken: "noroshi-janken",
  /** じゃんけん：返信で出した手（rock・scissors・paper） */
  jankenMove: "noroshi-janken-move",
  /** じゃんけん：出した人が明かす手と乱数 */
  jankenReveal: "noroshi-janken-reveal",
  /** t タグの値：一斉投稿モードの時刻に書いた投稿 */
  bigBang: "noroshi-bigbang",
  /** 会場チェックイン：DM（NIP-17 の rumor）に付ける、バッジの座標（30009:<主催者>:<d>） */
  checkin: "noroshi-checkin",
  // ── 共同投稿（kind 1 にいっしょに書いた人の公開鍵、承認のリポスト kind 6 に "accept"。nostr/collabTags.ts）
  collab: "noroshi-collab",
  // ── 下書きの同期（NIP-37 の暗号化した中身に入れる。nostr/draftSync.ts）
  draftMention: "noroshi-mention",
  draftMedia: "noroshi-media",
  // ── NIP-29 の部屋の動画へのコメント（nostr/groups29.ts。名前が noroshi- で始まらないのは、作ったときの形のまま）
  videoTime: "video-t",
} as const;

/** グループ DM・DM の機能（NIP-17 の rumor の中に付ける。nostr/dm/extras.ts） */
export const DM_TAGS = {
  poll: "noroshi-poll",
  option: "noroshi-option",
  vote: "noroshi-vote",
  edit: "noroshi-edit",
  unsend: "noroshi-unsend",
  announce: "noroshi-announce",
  icon: "noroshi-icon",
  nick: "noroshi-nick",
  leave: "noroshi-leave",
  system: "noroshi-system",
  /** 既読・入力中に対応している印（1 対 1 の DM に付ける。値は "read"・"typing"。nostr/dm/receiptMath.ts） */
  receipts: "noroshi-receipts",
} as const;

/** 置き換え型のイベントの d タグ */
export const CUSTOM_D = {
  /** 親しい友達（NIP-51 kind 30000。中身は NIP-44 で自分宛てに暗号化） */
  closeFriends: "noroshi-close-friends",
  /** 自分で作った人のリスト（NIP-51 kind 30000）。うしろに乱数が付く */
  peopleListPrefix: "noroshi-list-",
  /** 自分で作ったブックマークのフォルダ（NIP-51 kind 30003）。うしろに乱数が付く */
  bookmarkFolderPrefix: "noroshi-folder-",
  /** Kemuri のハイライトの前の版の 1 つだけのまとまり（NIP-51 kind 30006）。読むだけ。書くときに新しい形へ移す */
  storyHighlights: "noroshi-highlights",
  /** Kemuri のハイライトの名前つきのまとまり（NIP-51 kind 30006）。うしろに乱数が付く */
  storyHighlightPrefix: "noroshi-highlight-",
  /** 今ひま（話しかけて OK）：NIP-38 のユーザーステータス kind 30315。本文はひとこと、expiration で消える（nostr/presenceMath.ts） */
  chatStatus: "noroshi-chat",
  /** オンライン：NIP-38 kind 30315。設定でオンにした人だけ、開いているあいだ 5 分ごとに出し直し 10 分で消える（nostr/presenceMath.ts） */
  onlineStatus: "noroshi-online",
} as const;

/** プロフィール（kind 0）の中身に足す項目（知らないクライアントは読み飛ばす） */
export const PROFILE_FIELDS = {
  /** 名刺の色（アクセントの色の id） */
  cardColor: "noroshi_color",
  /** プロフィールの形（card・wide・poster・simple） */
  layout: "noroshi_layout",
} as const;

/** ここにある名前を全部（重なりの確かめ用） */
export function allCustomNames(): string[] {
  return [...Object.values(CUSTOM_TAGS), ...Object.values(DM_TAGS), ...Object.values(CUSTOM_D), ...Object.values(PROFILE_FIELDS)];
}
