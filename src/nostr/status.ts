// 空の合図：いまの様子（NIP-38 のユーザーステータス、kind 30315・d タグ "general"）。
// 「ごはん中」「作業中」などを上げると、フォローしている人のホームの空に小さな狼煙として灯る。
// 標準の形式なので、ほかのクライアント（Amethyst・Damus など）でも名前の横に出る
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { useMinuteNow } from "@/lib/clock";
import { cleanName } from "@/lib/format";
import { isHttpUrl } from "@/lib/openUrl";
import { genuineGate } from "./genuineCopies";
import { ndk } from "./ndk";
import { CHAT_D, chatUntil, MAX_CHAT_TEXT, newerPresence, ONLINE_D, ONLINE_TTL_SEC, presenceAlive, readPresence, type ChatDuration, type Presence } from "./presenceMath";
import { signAndPublishReplaceable } from "./signers";

export const STATUS_KIND = 30315 as NDKKind;

export type Status = { pubkey: string; text: string; at: number; expires?: number };
/** 聴いている曲（NIP-38 の d タグ "music"）。url：曲へのリンク（r タグ。https のものだけ） */
export type Music = Status & { url?: string };

/** 曲の合図が消えるまでの長さ（分）。NIP-38 は「曲が終わる時刻」を勧めているが、曲の長さはわからないので決めた長さにする */
export const MUSIC_MINUTES = 15;
const MAX_MUSIC_TEXT = 120;

/** よく使う合図と、何時間で消えるか */
export const STATUS_PRESETS: { text: string; hours: number }[] = [
  { text: "🍚 ごはん中", hours: 1 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
  { text: "💻 作業中", hours: 3 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
  { text: "☕ 休憩中", hours: 0.5 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
  { text: "🚃 移動中", hours: 1 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
  { text: "📚 勉強中", hours: 3 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
  { text: "🎮 遊び中", hours: 3 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
  { text: "🎧 音楽を聴いてる", hours: 2 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
  { text: "😴 おやすみ", hours: 8 }, // i18n-ignore（出すところ・上げるところで t() で訳す）
];

type StatusState = {
  byPubkey: Record<string, Status>;
  musicByPubkey: Record<string, Music>;
  /** 今ひま（d = noroshi-chat。presenceMath.ts） */
  chatByPubkey: Record<string, Presence>;
  /** オンライン（d = noroshi-online。presenceMath.ts） */
  onlineByPubkey: Record<string, Presence>;
};
const EMPTY: StatusState = { byPubkey: {}, musicByPubkey: {}, chatByPubkey: {}, onlineByPubkey: {} };
export const useStatusStore = create<StatusState>()(() => ({ ...EMPTY }));

/** 聞く d タグ（合図・曲・今ひま・オンライン） */
const STATUS_DS = ["general", "music", CHAT_D, ONLINE_D];

const nowSec = () => Math.floor(Date.now() / 1000);

function toStatus(e: NDKEvent): Status | null {
  if (e.tagValue("d") !== "general") return null;
  const expires = Number(e.tagValue("expiration") ?? 0) || undefined;
  return { pubkey: e.pubkey, text: e.content.trim(), at: e.created_at ?? 0, expires };
}

/** 曲の合図を読む（他人が書いたものなので、見えない文字を取り、長さを切る。リンクは https だけ） */
function toMusic(e: NDKEvent): Music | null {
  if (e.tagValue("d") !== "music") return null;
  const expires = Number(e.tagValue("expiration") ?? 0) || undefined;
  const r = e.tagValue("r");
  const url = r && r.length <= 500 && isHttpUrl(r) && r.startsWith("https://") ? r : undefined;
  return { pubkey: e.pubkey, text: cleanName(e.content).trim().slice(0, MAX_MUSIC_TEXT), at: e.created_at ?? 0, expires, url };
}

/** 今ひま・オンラインを置き場に入れる（新しいものだけ）。入れたら true */
function putPresence(e: NDKEvent): boolean {
  const d = e.tagValue("d");
  if (d !== CHAT_D && d !== ONLINE_D) return false;
  const raw = readPresence({ pubkey: e.pubkey, content: e.content, created_at: e.created_at, tags: e.tags }, d, nowSec());
  if (!raw) return true;
  // 他人が書いたひとことなので、見えない文字・向きを変える記号を取る
  const p: Presence = { ...raw, text: d === CHAT_D ? cleanName(raw.text).trim().slice(0, MAX_CHAT_TEXT) : raw.text };
  const field = d === CHAT_D ? "chatByPubkey" : "onlineByPubkey";
  useStatusStore.setState((st) => (newerPresence(st[field][p.pubkey], p) ? { [field]: { ...st[field], [p.pubkey]: p } } : st));
  return true;
}

function put(e: NDKEvent) {
  if (putPresence(e)) return;
  const m = toMusic(e);
  if (m) {
    useStatusStore.setState((st) => {
      const prev = st.musicByPubkey[m.pubkey];
      if (prev && prev.at >= m.at) return st;
      return { musicByPubkey: { ...st.musicByPubkey, [m.pubkey]: m } };
    });
    return;
  }
  const s = toStatus(e);
  if (!s) return;
  useStatusStore.setState((st) => {
    const prev = st.byPubkey[s.pubkey];
    if (prev && prev.at >= s.at) return st;
    return { byPubkey: { ...st.byPubkey, [s.pubkey]: s } };
  });
}

const alive = (s: Status | undefined, now = nowSec()): s is Status => !!s && !!s.text && (!s.expires || s.expires > now);

/** その人のいまの合図（なければ null） */
export function useStatus(pubkey: string | undefined): Status | null {
  const s = useStatusStore((st) => (pubkey ? st.byPubkey[pubkey] : undefined));
  return alive(s) ? s : null;
}

/** その人のいま聴いている曲（なければ null） */
export function useMusic(pubkey: string | undefined): Music | null {
  const m = useStatusStore((st) => (pubkey ? st.musicByPubkey[pubkey] : undefined));
  return alive(m) ? m : null;
}

/** いま合図を上げている人（新しい順） */
export function useLiveStatuses(pubkeys: Set<string>, max = 4): Status[] {
  const byPubkey = useStatusStore((st) => st.byPubkey);
  const now = nowSec();
  return Object.values(byPubkey)
    .filter((s) => pubkeys.has(s.pubkey) && alive(s, now))
    .sort((a, b) => b.at - a.at)
    .slice(0, max);
}

let sub: NDKSubscription | null = null;
let watching = "";

/**
 * 人の名前の下に出す（今ひま・オンライン・合図・聴いている曲）ので、署名を確かめた本物だけを置く。
 * NDK は署名の確かめを後回しにして先に渡すので、onEvent でそのまま置くと、偽の署名の合図が友だちの名前で出ていた。
 * 同じ id の偽の写しが先に届いても、本物を通す（onEventDup）
 */
const statusGate = genuineGate((e) => put(e), 2000);

/** フォローしている人と自分の合図を聞く（Services から。人が変わったら聞き直す） */
export function watchStatuses(pubkeys: string[]) {
  const key = [...pubkeys].sort().join(",");
  if (key === watching) return;
  watching = key;
  sub?.stop();
  sub = null;
  if (pubkeys.length === 0) return;
  sub = ndk.subscribe(
    // 合図は数時間で消えるものなので、2 日より前のものは聞かない
    { kinds: [STATUS_KIND], authors: pubkeys, "#d": STATUS_DS, since: nowSec() - 2 * 86400 },
    // 人の名前の下に出す言葉なので、署名を確かめてから置く（statusGate）。確かめていないものを端末のキャッシュに入れない
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      skipVerification: true,
      dontSaveToCache: true,
      onEvent: (e, relay) => statusGate.event(e, relay),
      onEventDup: (e, relay) => statusGate.dup(e, relay),
    },
  );
}

export function stopStatuses() {
  sub?.stop();
  sub = null;
  watching = "";
  useStatusStore.setState({ ...EMPTY });
}

/** 一人分だけ取りに行く（フォローしていない人のプロフィールを開いたとき） */
export function fetchStatus(pubkey: string) {
  ndk
    .fetchEvents(
      { kinds: [STATUS_KIND], authors: [pubkey], "#d": STATUS_DS },
      { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, skipVerification: true, dontSaveToCache: true },
    )
    .then((events) => {
      for (const e of events) statusGate.event(e);
    })
    .catch(() => {});
}

/** 合図を上げる。hours 後に消える（NIP-40 の expiration）。text が空なら合図を下ろす */
export async function setStatus(me: string, text: string, hours?: number) {
  const tags = [["d", "general"]];
  if (text && hours) tags.push(["expiration", String(nowSec() + Math.round(hours * 3600))]);
  const event = new NDKEvent(ndk, { kind: STATUS_KIND, content: text, tags, pubkey: me });
  const prev = useStatusStore.getState().byPubkey[me];
  await signAndPublishReplaceable(event, (prev?.at ?? 0) + 1);
  put(event);
}

/**
 * 聴いている曲を上げる（NIP-38 の d タグ "music"）。MUSIC_MINUTES 分で消える。url：曲へのリンク（https。なくてもよい）。
 * text が空なら下ろす
 */
export async function setMusic(me: string, text: string, url?: string) {
  const tags = [["d", "music"]];
  const title = text.trim().slice(0, MAX_MUSIC_TEXT);
  if (title) {
    tags.push(["expiration", String(nowSec() + MUSIC_MINUTES * 60)]);
    if (url && url.length <= 500 && url.startsWith("https://") && isHttpUrl(url)) tags.push(["r", url]);
  }
  const event = new NDKEvent(ndk, { kind: STATUS_KIND, content: title, tags, pubkey: me });
  const prev = useStatusStore.getState().musicByPubkey[me];
  await signAndPublishReplaceable(event, (prev?.at ?? 0) + 1);
  put(event);
}


// ── 今ひま・オンライン（presenceMath.ts。DM の一覧の行の札と緑の点。今ひまは狼煙ボタンから出す）

/** その人のいまの今ひま（なければ null） */
export function useChat(pubkey: string | undefined): Presence | null {
  const p = useStatusStore((st) => (pubkey ? st.chatByPubkey[pubkey] : undefined));
  // 分ごとの時計（期限が来たら、遅くとも 1 分で出さなくなる）
  const now = useMinuteNow();
  return presenceAlive(p, now) ? p : null;
}

/** その人がいまオンラインか */
export function useOnline(pubkey: string | undefined): boolean {
  const p = useStatusStore((st) => (pubkey ? st.onlineByPubkey[pubkey] : undefined));
  // 分ごとの時計（期限が来たら、遅くとも 1 分で出さなくなる）
  const now = useMinuteNow();
  return presenceAlive(p, now);
}

/** 今ひまを出す。text：ひとこと（空なら「話しかけて OK」）。choice の長さで消える */
export async function setChat(me: string, text: string, choice: ChatDuration) {
  const body = text.trim().slice(0, MAX_CHAT_TEXT);
  const tags = [
    ["d", CHAT_D],
    ["expiration", String(chatUntil(choice, new Date()))],
  ];
  await publishPresence(me, "chatByPubkey", body, tags);
}

/** 今ひまを下ろす */
export async function clearChat(me: string) {
  await publishPresence(me, "chatByPubkey", "", [["d", CHAT_D]]);
}

/** オンラインを出す（on）・下ろす。出すのは presence 見張り（Services）だけ */
export async function setOnline(me: string, on: boolean) {
  const tags = on
    ? [
        ["d", ONLINE_D],
        ["expiration", String(nowSec() + ONLINE_TTL_SEC)],
      ]
    : [["d", ONLINE_D]];
  await publishPresence(me, "onlineByPubkey", on ? "online" : "", tags);
}

async function publishPresence(me: string, field: "chatByPubkey" | "onlineByPubkey", content: string, tags: string[][]) {
  const event = new NDKEvent(ndk, { kind: STATUS_KIND, content, tags, pubkey: me });
  const prev = useStatusStore.getState()[field][me];
  await signAndPublishReplaceable(event, (prev?.at ?? 0) + 1);
  put(event);
}
