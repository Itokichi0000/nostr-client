// アプリの設定（テーマ・効果音・触覚・リレー・ミュート・通知）。端末内にだけ保存する。
// 秘密鍵や NWC 接続文字列はここに入れない（expo-secure-store 側）。
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DEFAULT_RELAYS, INITIAL_RELAY_MODE, LEGACY_DEFAULT_RELAYS, type RelayMode } from "@/config/relays";
import { isAccentPref, isPaletteId, isThemeMode, type AccentPref, type PaletteId, type ThemeMode } from "@/theme/themes";
import {
  cleanStoryRingLook,
  DEFAULT_ACTION_STYLE,
  DEFAULT_POST_FRAME,
  DEFAULT_POST_LAYOUT,
  DEFAULT_REACTION_STYLE,
  DEFAULT_REPOST_STYLE,
  LEGACY_DEFAULT_LOOK,
  DEFAULT_STORY_RING_LOOK,
  isActionStyle,
  isPostFrame,
  isPostLayout,
  isReactionStyle,
  isRepostStyle,
  type ActionStyleId,
  type PostFrameId,
  type PostLayoutId,
  type PostLook,
  type ReactionStyleId,
  type RepostStyleId,
  type StoryRingLook,
} from "@/theme/postLook";
import { isPlazaOutfit, type PlazaOutfit } from "@/components/plaza/plazaSeason";
import { kv } from "./kv";
import { isProfileLayoutPref, type ProfileLayoutPref } from "./profileLayout";
import type { AppTone } from "./tone";
import type { LangPref } from "@/i18n";

/** 広場（ホームのタブ）に集まる人：フォローの人・日本語のリレーの人 */
export type PlazaSource = "follow" | "japanese";

/** 触覚の強さ（lib/feedback.ts） */
export type HapticLevel = "off" | "gentle" | "normal" | "strong";
export const HAPTIC_LEVELS: HapticLevel[] = ["off", "gentle", "normal", "strong"];

export type NotifyType = "reaction" | "reply" | "mention" | "repost" | "zap" | "dm";
/** キーワード通知の言葉の上限（検索リレーに言葉ごとに聞くので、増やしすぎない） */
export const MAX_ALERT_WORDS = 10;
/** 投稿したら知らせる人の数（X・Instagram のベル） */
export const MAX_POST_ALERTS = 50;
/** リポストを隠す人の数の上限 */
const MAX_HIDE_REPOSTS = 500;
/** 通知を切った会話（スレッド）の数の上限（古いものから外す） */
const MAX_MUTED_THREADS = 300;
/** おやすみ時間（この時刻のあいだは、通知の音・触覚・Mac の通知を出さない。時は 0〜23） */
export type QuietHours = { on: boolean; from: number; to: number };
const isHour = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23;
const HEX64 = /^[0-9a-f]{64}$/;
export const NOTIFY_TYPES: NotifyType[] = ["reaction", "reply", "mention", "repost", "zap", "dm"];

type Prefs = {
  /** 見た目：端末に合わせる・ライト・ダーク */
  themeMode: ThemeMode;
  /** アクセントの色（炎のオレンジ・Misskey の黄緑など）。"theme" は色のテーマにもとからある色 */
  accent: AccentPref;
  setAccent: (accent: AccentPref) => void;
  /** 色のテーマ（アプリ全体の色。いつもの・Genesis・和紙と墨など。theme/themes.ts の PALETTES） */
  palette: PaletteId;
  /** 色のテーマを選ぶ。アクセントの色は、そのテーマのもとの色に戻す（選んだテーマの色で見えるように） */
  setPalette: (palette: PaletteId) => void;
  sound: boolean;
  /** 触覚の強さ（オフ・ひかえめ・ふつう・しっかり） */
  haptics: HapticLevel;
  setHaptics: (level: HapticLevel) => void;
  relayMode: RelayMode;
  relays: string[];
  /** 自分のリレー一覧（NIP-65）があればそれを使う（nostter と同じ）。オフならいつも relays を使う */
  useNip65Relays: boolean;
  setUseNip65Relays: (on: boolean) => void;
  /** フェーズ5：本文にこの言葉を含む投稿を隠す */
  mutedWords: string[];
  /** キーワード通知：この言葉を含む投稿が上がったら「通知」に出す（だれの投稿でも） */
  alertWords: string[];
  addAlertWord: (word: string) => void;
  removeAlertWord: (word: string) => void;
  /** フェーズ5：この人の投稿を隠す（端末内だけのミュート） */
  mutedPubkeys: string[];
  /** 期限つきのミュート（公開鍵 → この時刻（UNIX 秒）まで）。ないものは「ずっと」 */
  muteUntil: Record<string, number>;
  /** 投稿したら「通知」に出す人（X・Instagram のベル） */
  postAlerts: string[];
  setPostAlert: (pubkey: string, on: boolean) => void;
  /** この人のリポストをタイムラインに出さない（X の「リポストを非表示」。その人の投稿は出す） */
  hideRepostsOf: string[];
  setHideReposts: (pubkey: string, on: boolean) => void;
  /** 通知を切った会話（投稿・スレッドのいちばん上の id）。返信・いいねなどの通知を出さない（X の「この会話をミュート」） */
  mutedThreads: string[];
  setThreadMuted: (ids: string[], on: boolean) => void;
  /** 通知は、フォローしている人からのものだけ出す（Zap は除く） */
  alertsFollowingOnly: boolean;
  setAlertsFollowingOnly: (on: boolean) => void;
  /** おやすみ時間 */
  quietHours: QuietHours;
  setQuietHours: (q: QuietHours) => void;
  /** 投稿したあと 5 秒だけ「取り消す」を出してから上げる（Gmail・X の送信の取り消し） */
  undoSend: boolean;
  setUndoSend: (on: boolean) => void;
  /** プッシュ通知の種類ごとのオン・オフ */
  notify: Record<NotifyType, boolean>;
  /** 最後に見ていたフィード（follow / topic / japanese / list:…） */
  lastFeed: string;
  setLastFeed: (id: string) => void;
  /** Zap の画面で最初に選ばれている金額。⚡ の長押しではこの金額をすぐ送る */
  zapAmount: number;
  setZapAmount: (sats: number) => void;
  /** 投稿のリンクのプレビューを出す（ページを取りに行くので、相手のサイトにアクセスが残る） */
  linkPreviews: boolean;
  setLinkPreviews: (on: boolean) => void;
  /** 「リレー」フィードで読むリレー（そのリレーに届いた投稿をすべて流す） */
  globalRelay: string;
  setGlobalRelay: (url: string) => void;
  /** 最近使った絵文字（新しい順。カスタム絵文字は画像の URL つき、のろしスタンプは URL なし） */
  recentEmojis: { label: string; url?: string }[];
  pushRecentEmoji: (e: { label: string; url?: string }) => void;
  /** 画像・動画を置く Blossom サーバー */
  mediaServer: string;
  setMediaServer: (url: string) => void;
  /** フォローのタイムラインに返信も出す */
  showReplies: boolean;
  setShowReplies: (on: boolean) => void;
  /** Zap を受け取ったら、ホームの空に花火を上げる */
  zapFireworks: boolean;
  setZapFireworks: (on: boolean) => void;
  /** ビットコインの新しいブロックが掘られたら、ホームの空に流れ星を流す（mempool.space に接続する） */
  blockMeteors: boolean;
  setBlockMeteors: (on: boolean) => void;
  /** ＋ の長押しで送るリアクション（+ は ❤️。のろしスタンプ・カスタム絵文字は :shortcode: と画像） */
  quickReaction: { label: string; url?: string };
  setQuickReaction: (r: { label: string; url?: string }) => void;
  /** ⚡ を 1 回押すだけで既定の金額を送る（オフなら Zap の画面を開き、長押しで既定の金額） */
  oneTapZap: boolean;
  setOneTapZap: (on: boolean) => void;
  /** ホームの上に出すフィード（並びの順。id。list:… も入る）。「フォロー」はいつも先頭に出すので入れない */
  homeFeeds: string[];
  setHomeFeeds: (ids: string[]) => void;
  /** 下のメニューのタブの並び（ルート名。長押しして左右に動かすと変わる。components/TabBar.tsx） */
  tabOrder: string[];
  setTabOrder: (order: string[]) => void;
  /** 広場（ホームのタブ、components/plaza）に集まる人。広場の上の切り替えで変える */
  plazaSource: PlazaSource;
  setPlazaSource: (v: PlazaSource) => void;
  /** アプリ内保存の鍵：Face ID はアプリを開いたときに 1 回だけ（オフなら署名のたびに確かめる） */
  unlockOnce: boolean;
  setUnlockOnce: (on: boolean) => void;
  /** パソコンの広い画面の列の幅（左のメニュー・真ん中・右の列）。つまみを引いて変える */
  layout: Layout;
  setLayout: (l: Partial<Layout>) => void;
  /** ほかの人のプロフィールを見たら、相手にだけ足あとを残す（footprints.ts） */
  leaveFootprints: boolean;
  setLeaveFootprints: (on: boolean) => void;
  /** ほかの人のけむりを見たら、上げた人にだけ「見ました」を知らせる（stories.ts の sendStoryView） */
  storyViews: boolean;
  setStoryViews: (on: boolean) => void;
  /** けむりが消えるまでの時間（前回選んだもの） */
  storyHours: number;
  setStoryHours: (h: number) => void;
  /** 投稿の下のボタン（返信・リポスト・リアクション・Zap）の形（theme/postLook.ts） */
  actionStyle: ActionStyleId;
  setActionStyle: (s: ActionStyleId) => void;
  /** 投稿の枠（一覧の行をカードにするか、その人の色を付けるか） */
  postFrame: PostFrameId;
  setPostFrame: (f: PostFrameId) => void;
  /** 投稿の中の並べ方（名前にマーカー・吹き出し・便箋など） */
  postLayout: PostLayoutId;
  setPostLayout: (l: PostLayoutId) => void;
  /** 人のプロフィールの形（本人の選んだ形に合わせる・いつもこの形。lib/profileLayout.ts） */
  profileLayout: ProfileLayoutPref;
  setProfileLayout: (l: ProfileLayoutPref) => void;
  /** 押されたスタンプ（リアクション）の並べ方 */
  reactionStyle: ReactionStyleId;
  setReactionStyle: (s: ReactionStyleId) => void;
  /** リポスト（のろしを継ぐ）の見せ方 */
  repostStyle: RepostStyleId;
  setRepostStyle: (s: RepostStyleId) => void;
  /** 投稿の見た目をまとめて変える（組み合わせを選んだとき） */
  setPostLook: (look: PostLook) => void;
  /** けむり（ストーリー）の輪の色・太さ・見た人の輪・親しい友達の輪 */
  storyRing: StoryRingLook;
  setStoryRing: (r: Partial<StoryRingLook>) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setSound: (on: boolean) => void;
  setRelayMode: (mode: RelayMode) => void;
  addRelay: (url: string) => void;
  removeRelay: (url: string) => void;
  resetRelays: () => void;
  addMutedWord: (word: string) => void;
  removeMutedWord: (word: string) => void;
  toggleMutedPubkey: (pubkey: string) => void;
  setNotify: (type: NotifyType, on: boolean) => void;
  /** 自分の投稿を消すとき、ちゃぶ台をひっくり返す演出を出す（lib/comedy.ts） */
  chabudai: boolean;
  setChabudai: (on: boolean) => void;
  // ─── 季節と行事・神社（まとまり 3・4） ───
  /** 季節の行事の演出（お花見・七夕・十五夜・大晦日・お正月の日に、ホームの空に 1 日 1 回） */
  seasonalShows: boolean;
  setSeasonalShows: (on: boolean) => void;
  /** Zap の画面を賽銭箱にする（ご縁の金額の札・チャリン） */
  saisenZap: boolean;
  setSaisenZap: (on: boolean) => void;
  // ── のろしくんとアプリの口調（components/mascot・lib/tone.ts）
  /** ゆるキャラ「のろしくん」を、空の画面・読み込み・エラーの画面に出す */
  mascot: boolean;
  setMascot: (on: boolean) => void;
  /** アプリの口調（知らせ・空の画面・読み込み・エラー・よく出るボタンの文） */
  appTone: AppTone;
  setAppTone: (tone: AppTone) => void;
  /** 画面の言葉：端末に合わせる・日本語・英語（src/i18n） */
  language: LangPref;
  setLanguage: (l: LangPref) => void;
  /** 広場での自分の服（ふだん・法被・浴衣・甚平・ねこ・たぬき）。自分の画面の中だけ（components/plaza/plazaSeason.ts） */
  plazaOutfit: PlazaOutfit;
  setPlazaOutfit: (o: PlazaOutfit) => void;
  // ─── Amethyst・動画と写真 ───
  /** 投稿の中の画像を、押すまで読まない（通信を減らしたい人向け。灰色の枠と「押して読む」） */
  imagesOnTap: boolean;
  setImagesOnTap: (on: boolean) => void;
  /** 動画の投稿の表紙（サムネイル）も、押すまで読まない（動画そのものは、いつも押してから読む） */
  videosOnTap: boolean;
  setVideosOnTap: (on: boolean) => void;
};

export type Layout = { nav: number; column: number; rail: number };
export const DEFAULT_LAYOUT: Layout = { nav: 250, column: 600, rail: 320 };
/** それぞれの列の幅の下限と上限 */
export const LAYOUT_LIMITS: Record<keyof Layout, [number, number]> = { nav: [200, 360], column: [460, 1100], rail: [260, 480] };
const clampN = (v: unknown, [lo, hi]: [number, number], d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v))) : d);
export function clampLayout(l: Partial<Layout> | undefined): Layout {
  return {
    nav: clampN(l?.nav, LAYOUT_LIMITS.nav, DEFAULT_LAYOUT.nav),
    column: clampN(l?.column, LAYOUT_LIMITS.column, DEFAULT_LAYOUT.column),
    rail: clampN(l?.rail, LAYOUT_LIMITS.rail, DEFAULT_LAYOUT.rail),
  };
}

/** 下のメニューのタブ（ルート名）の初めの並び。me はメニュー（機能の一覧）、profile はマイページ（自分のプロフィール） */
export const DEFAULT_TAB_ORDER = ["index", "alerts", "dm", "me", "profile"];
/** マイページのタブを足す前（2026-10-30 まで）の 4 つのタブ */
const LEGACY_TAB_ORDER = ["me", "index", "alerts", "dm"];
/** 下のメニューの並びとして使えるか（同じタブを 1 つずつ、全部そろっている） */
export const isTabOrder = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length === DEFAULT_TAB_ORDER.length && DEFAULT_TAB_ORDER.every((t) => v.includes(t));

/** ホームに初めから出すフィード（「フォロー」のほか）。ほかは「＋」から足す */
export const DEFAULT_HOME_FEEDS = ["highlights", "japanese", "plaza"];

export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      themeMode: "system",
      accent: "flame",
      setAccent: (accent) => set({ accent: isAccentPref(accent) ? accent : "flame" }),
      palette: "noroshi",
      setPalette: (palette) => set({ palette: isPaletteId(palette) ? palette : "noroshi", accent: "theme" }),
      sound: true,
      haptics: "normal",
      setHaptics: (haptics) => set({ haptics }),
      relayMode: INITIAL_RELAY_MODE,
      relays: DEFAULT_RELAYS,
      useNip65Relays: true,
      setUseNip65Relays: (useNip65Relays) => set({ useNip65Relays }),
      mutedWords: [],
      mutedPubkeys: [],
      muteUntil: {},
      postAlerts: [],
      setPostAlert: (pubkey, on) =>
        set((s) => ({
          postAlerts: on ? [...s.postAlerts.filter((p) => p !== pubkey), pubkey].slice(-MAX_POST_ALERTS) : s.postAlerts.filter((p) => p !== pubkey),
        })),
      hideRepostsOf: [],
      setHideReposts: (pubkey, on) =>
        set((s) => ({
          hideRepostsOf: on
            ? [...s.hideRepostsOf.filter((p) => p !== pubkey), pubkey].slice(-MAX_HIDE_REPOSTS)
            : s.hideRepostsOf.filter((p) => p !== pubkey),
        })),
      mutedThreads: [],
      setThreadMuted: (ids, on) =>
        set((s) => {
          const rest = s.mutedThreads.filter((t) => !ids.includes(t));
          return { mutedThreads: on ? [...rest, ...ids].slice(-MAX_MUTED_THREADS) : rest };
        }),
      alertsFollowingOnly: false,
      setAlertsFollowingOnly: (alertsFollowingOnly) => set({ alertsFollowingOnly }),
      quietHours: { on: false, from: 23, to: 7 },
      setQuietHours: (quietHours) => set({ quietHours }),
      undoSend: true,
      setUndoSend: (undoSend) => set({ undoSend }),
      alertWords: [],
      addAlertWord: (word) =>
        set((s) => {
          const w = word.trim();
          return !w || s.alertWords.some((x) => x.toLowerCase() === w.toLowerCase())
            ? s
            : { alertWords: [...s.alertWords, w].slice(0, MAX_ALERT_WORDS) };
        }),
      removeAlertWord: (word) => set((s) => ({ alertWords: s.alertWords.filter((w) => w !== word) })),
      notify: { reaction: true, reply: true, mention: true, repost: true, zap: true, dm: true },
      lastFeed: "follow",
      setLastFeed: (lastFeed) => set({ lastFeed }),
      zapAmount: 21,
      setZapAmount: (zapAmount) => set({ zapAmount }),
      linkPreviews: true,
      setLinkPreviews: (linkPreviews) => set({ linkPreviews }),
      globalRelay: "wss://yabu.me",
      setGlobalRelay: (globalRelay) => set({ globalRelay }),
      recentEmojis: [],
      pushRecentEmoji: (e) =>
        set((s) => ({ recentEmojis: [e, ...s.recentEmojis.filter((x) => x.label !== e.label)].slice(0, 14) })),
      mediaServer: "https://blossom.band",
      setMediaServer: (mediaServer) => set({ mediaServer }),
      showReplies: true,
      setShowReplies: (showReplies) => set({ showReplies }),
      zapFireworks: true,
      setZapFireworks: (zapFireworks) => set({ zapFireworks }),
      blockMeteors: true,
      setBlockMeteors: (blockMeteors) => set({ blockMeteors }),
      quickReaction: { label: "+" },
      setQuickReaction: (quickReaction) => set({ quickReaction }),
      oneTapZap: false,
      setOneTapZap: (oneTapZap) => set({ oneTapZap }),
      homeFeeds: DEFAULT_HOME_FEEDS,
      setHomeFeeds: (ids) => set({ homeFeeds: [...new Set(ids.filter((id) => id !== "follow"))] }),
      tabOrder: DEFAULT_TAB_ORDER,
      setTabOrder: (order) => set({ tabOrder: isTabOrder(order) ? [...order] : DEFAULT_TAB_ORDER }),
      plazaSource: "follow",
      setPlazaSource: (plazaSource) => set({ plazaSource: plazaSource === "japanese" ? "japanese" : "follow" }),
      unlockOnce: true,
      setUnlockOnce: (unlockOnce) => set({ unlockOnce }),
      layout: DEFAULT_LAYOUT,
      setLayout: (l) => set((s) => ({ layout: clampLayout({ ...s.layout, ...l }) })),
      leaveFootprints: true,
      setLeaveFootprints: (leaveFootprints) => set({ leaveFootprints }),
      storyViews: true,
      setStoryViews: (storyViews) => set({ storyViews }),
      storyHours: 24,
      setStoryHours: (storyHours) => set({ storyHours }),
      actionStyle: DEFAULT_ACTION_STYLE,
      setActionStyle: (actionStyle) => set({ actionStyle }),
      postFrame: DEFAULT_POST_FRAME,
      setPostFrame: (postFrame) => set({ postFrame }),
      postLayout: DEFAULT_POST_LAYOUT,
      setPostLayout: (postLayout) => set({ postLayout }),
      profileLayout: "owner",
      setProfileLayout: (profileLayout) => set({ profileLayout: isProfileLayoutPref(profileLayout) ? profileLayout : "owner" }),
      reactionStyle: DEFAULT_REACTION_STYLE,
      setReactionStyle: (reactionStyle) => set({ reactionStyle }),
      repostStyle: DEFAULT_REPOST_STYLE,
      setRepostStyle: (repostStyle) => set({ repostStyle }),
      setPostLook: (l) => set({ postLayout: l.layout, postFrame: l.frame, actionStyle: l.action, reactionStyle: l.reaction, repostStyle: l.repost }),
      storyRing: DEFAULT_STORY_RING_LOOK,
      setStoryRing: (r) => set((s) => ({ storyRing: cleanStoryRingLook({ ...s.storyRing, ...r }) })),
      setThemeMode: (themeMode) => set({ themeMode }),
      setSound: (sound) => set({ sound }),
      setRelayMode: (relayMode) => set({ relayMode }),
      addRelay: (url) => set((s) => (s.relays.includes(url) ? s : { relays: [...s.relays, url] })),
      removeRelay: (url) => set((s) => ({ relays: s.relays.filter((r) => r !== url) })),
      resetRelays: () => set({ relays: DEFAULT_RELAYS }),
      addMutedWord: (word) =>
        set((s) => {
          const w = word.trim();
          return !w || s.mutedWords.includes(w) ? s : { mutedWords: [...s.mutedWords, w] };
        }),
      removeMutedWord: (word) => set((s) => ({ mutedWords: s.mutedWords.filter((w) => w !== word) })),
      toggleMutedPubkey: (pubkey) =>
        set((s) => {
          // 外すとき・付け直すときは、期限も消す（期限つきにするのは mute.ts の mute）
          const { [pubkey]: _gone, ...muteUntil } = s.muteUntil;
          return {
            mutedPubkeys: s.mutedPubkeys.includes(pubkey) ? s.mutedPubkeys.filter((p) => p !== pubkey) : [...s.mutedPubkeys, pubkey],
            muteUntil,
          };
        }),
      setNotify: (type, on) => set((s) => ({ notify: { ...s.notify, [type]: on } })),
      chabudai: true,
      setChabudai: (chabudai) => set({ chabudai }),
      // ─── 季節と行事・神社（まとまり 3・4） ───
      seasonalShows: true,
      setSeasonalShows: (seasonalShows) => set({ seasonalShows }),
      saisenZap: false,
      setSaisenZap: (saisenZap) => set({ saisenZap }),
      // ── のろしくんとアプリの口調
      mascot: true,
      setMascot: (mascot) => set({ mascot }),
      appTone: "normal",
      setAppTone: (appTone) => set({ appTone }),
      language: "auto",
      setLanguage: (language) => set({ language }),
      plazaOutfit: "normal",
      setPlazaOutfit: (plazaOutfit) => set({ plazaOutfit: isPlazaOutfit(plazaOutfit) ? plazaOutfit : "normal" }),
      // ─── Amethyst・動画と写真 ───
      imagesOnTap: false,
      setImagesOnTap: (imagesOnTap) => set({ imagesOnTap }),
      videosOnTap: false,
      setVideosOnTap: (videosOnTap) => set({ videosOnTap }),
    }),
    {
      name: "sats-os-nostr.prefs",
      // 同期ストレージなので起動直後から値が読める（テーマのちらつき防止、NDK の初期化に使う）
      storage: createJSONStorage(() => kv),
      version: 4,
      // 版 2：ホームの上の「今日のハイライト」のボタンを、フィードのタブ（ハイライト）に移した。前の版の人にも 1 回だけ足す
      // 版 3：投稿の見た目のおすすめを「もちもち」にした（2026-11-01）。前のおすすめ（ぽかぽか）のままの人だけ移す（自分で選んだ人はそのまま）
      // 版 4：広場を、見出しの切り替え（タイムライン／広場）からホームのタブ（日本語のとなり）に移した（2026-11-02）。
      // 前の版の人にも 1 回だけ足す。広場で見ていた人は、広場のタブを開いたまま（日本語の広場を見ていたら、日本語の広場）
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Partial<Prefs>;
        if (version < 2 && Array.isArray(p.homeFeeds) && !p.homeFeeds.includes("highlights")) {
          p.homeFeeds = ["highlights", ...p.homeFeeds];
        }
        if (version < 3) {
          const keys = Object.keys(LEGACY_DEFAULT_LOOK) as (keyof typeof LEGACY_DEFAULT_LOOK)[];
          if (keys.every((k) => p[k] === undefined || p[k] === LEGACY_DEFAULT_LOOK[k])) for (const k of keys) delete p[k];
        }
        if (version < 4) {
          if (Array.isArray(p.homeFeeds) && !p.homeFeeds.includes("plaza")) {
            const at = p.homeFeeds.indexOf("japanese");
            p.homeFeeds = at >= 0 ? [...p.homeFeeds.slice(0, at + 1), "plaza", ...p.homeFeeds.slice(at + 1)] : [...p.homeFeeds, "plaza"];
          }
          const old = p as Partial<Prefs> & { homeView?: unknown };
          if (old.homeView === "plaza") {
            p.plazaSource = p.lastFeed === "japanese" ? "japanese" : "follow";
            p.lastFeed = "plaza";
          }
          delete old.homeView;
        }
        return p as Prefs;
      },
      // 古い保存データに新しい項目の初期値を足す
      merge: (persisted, current) => {
        const p = { ...((persisted ?? {}) as Partial<Prefs>) };
        // 以前の初期値のままなら、新しい初期値（nostter と同じ）にそろえる
        const same = (a: string[], b: string[]) => a.length === b.length && a.every((u) => b.includes(u));
        if (p.relays && same(p.relays, LEGACY_DEFAULT_RELAYS)) p.relays = DEFAULT_RELAYS;
        if (p.mediaServer === "https://blossom.primal.net") p.mediaServer = current.mediaServer;
        // Sats-OS の頃の 6 テーマ（themeId）は使わない
        delete (p as Record<string, unknown>).themeId;
        // 以前の「全部出して、出さないものを選ぶ」形（feedOrder・hiddenFeeds）はやめた。
        // フィードが多すぎたので、少ない初期値（DEFAULT_HOME_FEEDS）から、自分で足す形にそろえる
        delete (p as Record<string, unknown>).feedOrder;
        delete (p as Record<string, unknown>).hiddenFeeds;
        // Web（nsite）はホームのフィードから左のメニューに移した
        if (Array.isArray(p.homeFeeds)) p.homeFeeds = p.homeFeeds.filter((id) => id !== "web");
        // 知らない形（あとの版で足したもの・壊れた値）は初期値に戻す
        if (p.actionStyle !== undefined && !isActionStyle(p.actionStyle)) delete p.actionStyle;
        // 色：知らない明るさ・アクセントの色・色のテーマは初期値に戻す
        if (p.themeMode !== undefined && !isThemeMode(p.themeMode)) delete p.themeMode;
        if (p.accent !== undefined && !isAccentPref(p.accent)) delete p.accent;
        if (p.palette !== undefined && !isPaletteId(p.palette)) delete p.palette;
        if (p.postFrame !== undefined && !isPostFrame(p.postFrame)) delete p.postFrame;
        delete (p as Record<string, unknown>).homeView;
        if (p.plazaSource !== undefined && p.plazaSource !== "follow" && p.plazaSource !== "japanese") delete p.plazaSource;
        if (p.haptics !== undefined && !HAPTIC_LEVELS.includes(p.haptics)) delete p.haptics;
        // マイページのタブを足す前の並び：初めの並びのままなら新しい初めの並びに、自分で並べ替えていたらその並びのうしろに足す
        if (Array.isArray(p.tabOrder) && p.tabOrder.length === LEGACY_TAB_ORDER.length && LEGACY_TAB_ORDER.every((t) => p.tabOrder!.includes(t)))
          p.tabOrder = p.tabOrder.every((t, i) => t === LEGACY_TAB_ORDER[i]) ? DEFAULT_TAB_ORDER : [...p.tabOrder, "profile"];
        if (p.tabOrder !== undefined && !isTabOrder(p.tabOrder)) delete p.tabOrder;
        if (p.storyHours !== undefined && ![6, 12, 24].includes(p.storyHours)) delete p.storyHours;
        if (p.postLayout !== undefined && !isPostLayout(p.postLayout)) delete p.postLayout;
        if (p.profileLayout !== undefined && !isProfileLayoutPref(p.profileLayout)) delete p.profileLayout;
        if (p.reactionStyle !== undefined && !isReactionStyle(p.reactionStyle)) delete p.reactionStyle;
        if (p.repostStyle !== undefined && !isRepostStyle(p.repostStyle)) delete p.repostStyle;
        if (p.postAlerts !== undefined)
          p.postAlerts = Array.isArray(p.postAlerts) ? p.postAlerts.filter((x) => typeof x === "string" && HEX64.test(x)).slice(-MAX_POST_ALERTS) : [];
        for (const key of ["hideRepostsOf", "mutedThreads"] as const)
          if (p[key] !== undefined)
            p[key] = Array.isArray(p[key])
              ? p[key].filter((x) => typeof x === "string" && HEX64.test(x)).slice(key === "hideRepostsOf" ? -MAX_HIDE_REPOSTS : -MAX_MUTED_THREADS)
              : [];
        if (p.quietHours !== undefined) {
          const q = p.quietHours as Partial<QuietHours> | null;
          p.quietHours = q && typeof q === "object" && isHour(q.from) && isHour(q.to) ? { on: q.on === true, from: q.from, to: q.to } : current.quietHours;
        }
        // のろしくんとアプリの口調：知らない値は初期値に戻す
        if (p.appTone !== undefined && !["normal", "kansai", "bushi", "gyaru"].includes(p.appTone)) delete p.appTone;
        if (p.language !== undefined && !["auto", "ja", "en"].includes(p.language)) delete p.language;
        if (p.mascot !== undefined && typeof p.mascot !== "boolean") delete p.mascot;
        if (p.plazaOutfit !== undefined && !isPlazaOutfit(p.plazaOutfit)) delete p.plazaOutfit;
        if (p.muteUntil !== undefined) {
          const clean: Record<string, number> = {};
          if (p.muteUntil && typeof p.muteUntil === "object")
            for (const [k, v] of Object.entries(p.muteUntil)) if (HEX64.test(k) && typeof v === "number" && Number.isFinite(v)) clean[k] = v;
          p.muteUntil = clean;
        }
        return {
          ...current,
          ...p,
          notify: { ...current.notify, ...(p.notify ?? {}) },
          layout: clampLayout(p.layout),
          storyRing: cleanStoryRingLook(p.storyRing),
        };
      },
    },
  ),
);

/** いまがおやすみ時間か（from から to の前まで。23 時から 7 時のように日をまたいでもよい） */
export function inQuietHours(q: QuietHours = usePrefs.getState().quietHours, at = new Date()): boolean {
  if (!q.on || q.from === q.to) return false;
  const h = at.getHours();
  return q.from < q.to ? h >= q.from && h < q.to : h >= q.from || h < q.to;
}
