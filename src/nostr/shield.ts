// 安全の設定（スパム・荒らしを自分で止める）。Nostr にはだれかが代わりに消してくれるしくみがないので、
// 見る側の Noroshi で「知らない人」「スパムらしいもの」「フォローしている人が通報したもの」をたたむ・出さない。
//
// - 知らない人：自分・フォロー・フォローのフォロー・DM で自分から話した人・「この人は大丈夫」にした人のどれでもない人。
//   フォローのフォローかは、その人を p タグに入れたフォローの人の kind 3 があるかを、まとめて問い合わせて調べる（20 人ずつ）。
//   調べ終わるまでは知らない人として扱わない（あとから隠れることはある）
// - 籠城モード：荒らしに遭ったとき、決めた時間だけ知らない人を全部止める
// - PoW（NIP-13）：知らない人でも、決めた難しさ以上の PoW のある投稿は通す
// - スパムらしさ：メンション・タグが多すぎる、同じ文の連投（ほかの人・同じ人）、知らない人のリンクだけの投稿
// - 通報：フォローしている人の通報（NIP-56 kind 1984）が決めた数より多い人・投稿
// - ミュート一覧を借りる：信頼する人の公開のミュート一覧（NIP-51 kind 10000）の人・言葉（borrowedMutes.ts）
//
// 判断はどれも端末の中だけで、リレーには何も出さない
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { METADATA_RELAYS } from "@/config/relays";
import { kv } from "@/lib/kv";
import { stripTrailingSlashes } from "@/lib/urlParts";
import { ndk } from "./ndk";
import { readRelaySet } from "./relayUse";
import { verified } from "./sigQueue";
import { t } from "@/i18n";

const HEX64 = /^[0-9a-f]{64}$/;

// ─── 設定 ─────────────────────────────────────────────

export type StrangerRule = "show" | "fold" | "hide";
// 名前と説明は読むたびにいまの言葉で返す（get にしているので、読み込みのときに t() を呼ばない）
export const STRANGER_RULES: { id: StrangerRule; label: string; desc: string }[] = [
  {
    id: "show",
    get label() {
      return t("そのまま");
    },
    get desc() {
      return t("知らない人の返信・通知も、ほかと同じように出します");
    },
  },
  {
    id: "fold",
    get label() {
      return t("たたむ");
    },
    get desc() {
      return t("知らない人の返信・通知はたたんでおき、押すと見られます（おすすめ）");
    },
  },
  {
    id: "hide",
    get label() {
      return t("出さない");
    },
    get desc() {
      return t("知らない人の返信・通知は出しません");
    },
  },
];
export const POW_LEVELS = [0, 8, 12, 16, 20] as const;
export type PowLevel = (typeof POW_LEVELS)[number];
export const REPORT_LEVELS = [0, 1, 2, 3] as const;
export type ReportLevel = (typeof REPORT_LEVELS)[number];
/** 借りるミュート一覧の人数の上限 */
export const MAX_BORROW = 5;
const MAX_TRUSTED = 500;

export type ShieldPrefs = {
  strangers: StrangerRule;
  /** 知らない人からの DM を「リクエスト」に分ける */
  dmRequests: boolean;
  /** スパムらしい投稿をたたむ */
  spamGuess: boolean;
  /** フォローしている人が何人通報したら隠すか（0 は使わない） */
  reportsFrom: ReportLevel;
  /** ミュート一覧を借りる人 */
  borrow: string[];
  /** 籠城モードの終わり（秒。0 は使っていない） */
  fortressUntil: number;
  /** 知らない人でも、この難しさ以上の PoW があれば通す（0 は使わない） */
  minPow: PowLevel;
  /** 「この人は大丈夫」にした人 */
  trusted: string[];
};

const DEFAULTS: ShieldPrefs = {
  strangers: "fold",
  dmRequests: true,
  spamGuess: true,
  reportsFrom: 2,
  borrow: [],
  fortressUntil: 0,
  minPow: 0,
  trusted: [],
};

const hexList = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && HEX64.test(x)))].slice(-max) : []);

/** 壊れた値・知らない値は初期値に戻す */
export function cleanShield(raw: unknown): ShieldPrefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof ShieldPrefs, unknown>>;
  return {
    strangers: STRANGER_RULES.some((r) => r.id === p.strangers) ? (p.strangers as StrangerRule) : DEFAULTS.strangers,
    dmRequests: typeof p.dmRequests === "boolean" ? p.dmRequests : DEFAULTS.dmRequests,
    spamGuess: typeof p.spamGuess === "boolean" ? p.spamGuess : DEFAULTS.spamGuess,
    reportsFrom: (REPORT_LEVELS as readonly unknown[]).includes(p.reportsFrom) ? (p.reportsFrom as ReportLevel) : DEFAULTS.reportsFrom,
    borrow: hexList(p.borrow, MAX_BORROW),
    fortressUntil: typeof p.fortressUntil === "number" && Number.isFinite(p.fortressUntil) ? p.fortressUntil : 0,
    minPow: (POW_LEVELS as readonly unknown[]).includes(p.minPow) ? (p.minPow as PowLevel) : DEFAULTS.minPow,
    trusted: hexList(p.trusted, MAX_TRUSTED),
  };
}

type ShieldStore = ShieldPrefs & { set: (p: Partial<ShieldPrefs>) => void };

export const useShieldPrefs = create<ShieldStore>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      set: (p) => set((s) => cleanShield({ ...s, ...p })),
    }),
    {
      name: "noroshi.shield",
      storage: createJSONStorage(() => kv),
      version: 1,
      partialize: ({ set: _set, ...rest }) => rest,
      merge: (persisted, current) => ({ ...current, ...cleanShield(persisted) }),
    },
  ),
);

export const nowSec = () => Math.floor(Date.now() / 1000);

/** 籠城モードの残り（秒）。使っていなければ 0 */
export function fortressLeft(until = useShieldPrefs.getState().fortressUntil, now = nowSec()): number {
  return Math.max(0, until - now);
}

export function startFortress(hours: number) {
  useShieldPrefs.getState().set({ fortressUntil: nowSec() + Math.round(hours * 3600) });
}
export function stopFortress() {
  useShieldPrefs.getState().set({ fortressUntil: 0 });
}

/** 「この人は大丈夫」にする・外す */
export function setTrusted(pubkey: string, on: boolean) {
  const { trusted } = useShieldPrefs.getState();
  const rest = trusted.filter((p) => p !== pubkey);
  useShieldPrefs.getState().set({ trusted: on ? [...rest, pubkey] : rest });
  trustVersion.setState((s) => ({ v: s.v + 1 }));
}

// ─── 知らない人か（つながりの輪） ─────────────────────────────

/** 調べた結果。true はフォローのフォロー */
const circle = new Map<string, { inside: boolean; at: number }>();
const CIRCLE_KEY = "noroshi.shield.circle.v1";
/** 結果を覚えておく時間（知らない人は早めに見直す） */
const INSIDE_KEEP_SEC = 7 * 86400;
const OUTSIDE_KEEP_SEC = 6 * 3600;
const MAX_CIRCLE = 4000;

/** 画面を描き直すための番号（だれにでも効く変化：自分・フォロー・「大丈夫」の一覧が変わったら増やす） */
const trustVersion = create<{ v: number }>()(() => ({ v: 0 }));

/**
 * 人ごとの変化（調べ終わった・知っている人にした）の番号。画面は、自分が聞いた人の答えが変わったときだけ描き直す
 * （前は、だれか 1 人を調べ終わるたびに、知らない人かを見る画面＝通知・DM・スレッドを全部描き直していた。2026-11-25）
 */
const pkVersion = create<{ v: number }>()(() => ({ v: 0 }));
const changedAt = new Map<string, number>();
const MAX_CHANGED = 20_000;
function notePkChanges(pks: Iterable<string>) {
  if (changedAt.size > MAX_CHANGED) {
    changedAt.clear();
    trustVersion.setState((s) => ({ v: s.v + 1 }));
  }
  const v = pkVersion.getState().v + 1;
  for (const pk of pks) changedAt.set(pk, v);
  pkVersion.setState({ v });
}
/** 画面が聞いた人を覚える（useStrangerCheck の入れもの） */
function rememberAsked(asked: Set<string>, pk: string) {
  asked.add(pk);
}
/** 画面が聞いた人のうち、いちばん新しい変化の番号 */
function askedVersion(asked: Set<string>): number {
  let max = 0;
  for (const pk of asked) {
    const v = changedAt.get(pk);
    if (v !== undefined && v > max) max = v;
  }
  return max;
}

let me: string | null = null;
let follows: Set<string> = new Set();
/** DM で自分から話した人など、ほかのところで「知っている人」にしたもの */
const known = new Set<string>();

function loadCircle() {
  circle.clear();
  try {
    const raw: unknown = JSON.parse(kv.getItem(CIRCLE_KEY) ?? "{}");
    if (raw && typeof raw === "object" && (raw as { me?: unknown }).me === me) {
      const list = (raw as { list?: unknown }).list;
      if (Array.isArray(list))
        for (const x of list)
          if (Array.isArray(x) && typeof x[0] === "string" && HEX64.test(x[0]) && typeof x[2] === "number") circle.set(x[0], { inside: x[1] === 1, at: x[2] });
    }
  } catch {}
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveCircle() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const list = [...circle.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_CIRCLE).map(([pk, r]) => [pk, r.inside ? 1 : 0, r.at]);
    try {
      kv.setItem(CIRCLE_KEY, JSON.stringify({ me, list }));
    } catch {}
  }, 2000);
}

/** Services が呼ぶ：だれの輪か・フォロー */
export function setShieldSelf(pubkey: string | null, followSet: Set<string>) {
  if (pubkey !== me) {
    me = pubkey;
    known.clear();
    queued.clear();
    loadCircle();
    useReports.setState({ pubkeys: {}, events: {} });
    trustVersion.setState((s) => ({ v: s.v + 1 }));
  }
  if (followSet.size !== follows.size) {
    follows = followSet;
    // フォローが増えたら、知らない人と決めたものは見直す
    for (const [pk, r] of circle) if (!r.inside) circle.delete(pk);
    trustVersion.setState((s) => ({ v: s.v + 1 }));
  }
}

/** DM で自分から話した人など、知っている人に足す */
export function markKnown(pubkeys: Iterable<string>) {
  const added: string[] = [];
  for (const pk of pubkeys)
    if (HEX64.test(pk) && !known.has(pk)) {
      known.add(pk);
      added.push(pk);
    }
  if (added.length > 0) notePkChanges(added);
}

const queued = new Set<string>();
let batchTimer: ReturnType<typeof setTimeout> | null = null;
let running = 0;
const BATCH = 20;
const CHUNK = 200;
const LOOKUP_TIMEOUT_MS = 8000;
/**
 * 1 つのリレーから受け取る一覧の数。フォロー一覧（kind 3）は 1 つ 20〜50KB あるので、たくさん受け取ると読むだけで JS が止まる。
 * 前は 40 で、フォローの人の書き込みリレー（数十）全部に聞き、「上限に届いた」ら 1 人ずつ同じ形で聞き直していた。
 * フォロー 700 人の公開のアカウントでは、10 秒で kind 3 を 800 件（数十 MB）受け取り、iPhone で JS が 4〜9 秒ずつ止まっていた（2026-11-25）。
 * 1 人だけ調べるとき（#p が 1 人）は、1 件あれば決まる
 */
export const lookupLimit = (people: number) => (people > 1 ? 15 : 2);

/**
 * 開いてすぐは調べない（タイムライン・通知が一度に届くところへ、大きなフォロー一覧の読み込みを重ねない）。
 * 調べ終わるまでは知らない人として扱わないので、待っても困らない（2026-11-26）
 */
const LOADED_AT = Date.now();
const FIRST_LOOKUP_AFTER_MS = 6000;

function enqueue(pk: string) {
  if (queued.has(pk) || !me || follows.size === 0) return;
  queued.add(pk);
  if (!batchTimer) batchTimer = setTimeout(runBatch, Math.max(800, LOADED_AT + FIRST_LOOKUP_AFTER_MS - Date.now()));
}

/**
 * フォロー一覧（kind 3）を探すリレー：索引のリレー（purplepag.es など。フォロー一覧をよく集めている）だけ。
 * 前は索引のリレーとふだんのリレー（合わせて 9 つほど）に聞き、リレーごとに上限まで返ってくるので、1 回の調べで
 * kind 3 を 500 件（十数 MB）ほど受け取っていた。フォロー 700 人の公開のアカウントでは、開いてから 1 分ほど、
 * 読むだけで 10 秒に 2 秒ずつ JS が止まっていた（2026-11-26）。索引のリレーが 1 つもないとき（開発リレーなど）は今までどおり
 */
const relayKey = (url: string) => stripTrailingSlashes(url.trim().toLowerCase());
const metadataUrls = new Set(METADATA_RELAYS.map(relayKey));
const isMetadataRelay = (url: string) => metadataUrls.has(relayKey(url));
function lookupRelaySet() {
  return readRelaySet("index", (u) => !isMetadataRelay(u)) ?? readRelaySet("index");
}

function runBatch() {
  batchTimer = null;
  // 一度に 1 つだけ（受け取る一覧が大きいので、2 つ重ねると止まる時間が倍になる）
  if (running >= 1) {
    batchTimer = setTimeout(runBatch, 800);
    return;
  }
  const batch = [...queued].slice(0, BATCH);
  if (batch.length === 0) return;
  for (const pk of batch) queued.delete(pk);
  if (queued.size > 0) batchTimer = setTimeout(runBatch, 800);
  void lookup(batch);
}

/** フォローの人の kind 3 のうち、batch のだれかを入れているものを探す */
async function lookup(batch: string[]) {
  running++;
  const owner = me;
  const authors = [...follows].filter((p) => p !== owner);
  const want = new Set(batch);
  const found = new Set<string>();
  // 確かめている途中の人（同じ人の入った一覧を何十も確かめない）
  const checking = new Set<string>();
  const subs: NDKSubscription[] = [];
  const limit = lookupLimit(batch.length);
  // 聞くのは索引のリレーだけ（フォロー一覧はよく複製されている）。フォローの人の書き込みリレー全部には聞かない
  const relaySet = lookupRelaySet();
  let full = false;
  await new Promise<void>((resolve) => {
    let open = 0;
    let done = false;
    const timer = setTimeout(() => finish(), LOOKUP_TIMEOUT_MS);
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of subs) s.stop();
      resolve();
    }
    for (let i = 0; i < authors.length; i += CHUNK) {
      open++;
      // リレーごとに返ってきた数。上限（limit）はリレーごとに効くので、上限まで返したリレーがあったときだけ「入りきらなかった」とする
      // （前は全部のリレーの分を合わせて数えていて、リレーが多いとほとんどいつも上限に届き、1 人ずつ調べ直していた）
      const got = new Map<string, number>();
      subs.push(
        ndk.subscribe(
          { kinds: [NDKKind.Contacts], authors: authors.slice(i, i + CHUNK), "#p": batch, limit },
          {
            ...(relaySet ? { relaySet } : {}),
            closeOnEose: true,
            // 端末のキャッシュは読まない。キャッシュの読み込みは JS のスレッドで同期に走り、上限（800 行）いっぱいの大きなフォロー一覧を
            // 一度に読んで止まっていた（2026-11-26）。リレーからはリレーごとに limit 件まで
            cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
            // 使うのは、まだ見つけていない人の入った一覧だけで、それは下で verified() を通してから数える（id も中身から計算し直す）。
            // NDK に全部（数百人の p タグの大きな一覧）を確かめさせない・id を計算させない。確かめていないものは端末のキャッシュに入れない
            skipVerification: true,
            skipValidation: true,
            dontSaveToCache: true,
            onEvent: (e, relay) => {
              if (relay) {
                const n = (got.get(relay.url) ?? 0) + 1;
                got.set(relay.url, n);
                if (n >= limit) full = true;
              }
              if (done) return;
              // フォロー一覧は p タグが数百〜数千ある。filter・map で配列を作らずに 1 回なめる（数百件届くと、それだけで 1 秒を超えていた）
              const tags = e.tags;
              let hits: string[] | null = null;
              for (let k = 0; k < tags.length; k++) {
                const tg = tags[k];
                if (tg[0] !== "p") continue;
                const pk = tg[1];
                if (want.has(pk) && !found.has(pk) && !checking.has(pk)) (hits ??= []).push(pk);
              }
              if (!hits) return;
              for (const h of hits) checking.add(h);
              void verified(e).then((ok) => {
                for (const h of hits) checking.delete(h);
                if (!ok) return;
                for (const h of hits) found.add(h);
                // 全員見つかったら、残りの返事を待たない
                if (found.size >= want.size) finish();
              });
            },
            onEose: () => {
              open--;
              if (open <= 0) setTimeout(finish, 300);
            },
          },
        ),
      );
    }
    if (open === 0) finish();
  });
  running--;
  if (owner !== me) return;
  const at = nowSec();
  for (const pk of batch) {
    if (found.has(pk)) circle.set(pk, { inside: true, at });
    // 返ってきた数が上限に届いたときは、ほかの人の分が入りきらなかったかもしれない。1 人ずつ調べ直す
    else if (full && batch.length > 1) enqueue(pk);
    else circle.set(pk, { inside: false, at });
  }
  saveCircle();
  notePkChanges(batch);
}

/**
 * 知らない人か。true / false / null（まだわからない＝知らない人として扱わない）。
 * わからないときは調べる順番に入れる
 */
export function strangerState(pk: string): boolean | null {
  if (!me || pk === me || follows.has(pk) || known.has(pk)) return false;
  if (useShieldPrefs.getState().trusted.includes(pk)) return false;
  // フォローを読み込めていないうちは、だれも知らない人にしない
  if (follows.size === 0) return null;
  const r = circle.get(pk);
  if (r && nowSec() - r.at < (r.inside ? INSIDE_KEEP_SEC : OUTSIDE_KEEP_SEC)) return !r.inside;
  enqueue(pk);
  return r ? !r.inside : null;
}

/** 画面で使う：知らない人か（調べ終わるたびに描き直す） */
export function useStrangerCheck(): (pk: string) => boolean {
  const v = trustVersion((s) => s.v);
  const trusted = useShieldPrefs((s) => s.trusted);
  // この画面が聞いた人。その人たちの答えが変わったときだけ描き直す（ほかの画面のための調べでは描き直さない）
  const [asked] = useState(() => new Set<string>());
  const mine = useSyncExternalStore(pkVersion.subscribe, () => askedVersion(asked));
  return useMemo(
    () => (pk: string) => {
      rememberAsked(asked, pk);
      return strangerState(pk) === true;
    },
    // v・trusted・聞いた人の答えが変わったら作り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [v, trusted, mine, asked],
  );
}

/** いまの知らない人の扱い（籠城モードのあいだは「出さない」） */
export function strangerRule(p: ShieldPrefs = useShieldPrefs.getState(), now = nowSec()): StrangerRule {
  return fortressLeft(p.fortressUntil, now) > 0 ? "hide" : p.strangers;
}

export function useStrangerRule(): StrangerRule {
  const strangers = useShieldPrefs((s) => s.strangers);
  const until = useShieldPrefs((s) => s.fortressUntil);
  // 籠城の終わりは 1 分ごとに見直す（Services の見張りが期限を過ぎたら 0 にする）
  return until > nowSec() ? "hide" : strangers;
}

// ─── PoW（NIP-13） ─────────────────────────────────────────

/** id の先頭の 0 のビットの数 */
export function powOf(id: string): number {
  let bits = 0;
  for (const ch of id) {
    const n = parseInt(ch, 16);
    if (Number.isNaN(n)) return 0;
    if (n === 0) {
      bits += 4;
      continue;
    }
    bits += Math.clz32(n) - 28;
    break;
  }
  return bits;
}

/** NIP-13：nonce タグで決めた難しさ（目標）と、実際の 0 の数の小さいほう。nonce タグがなければ 0 */
export function eventPow(e: { id: string; tags: string[][] }): number {
  const nonce = e.tags.find((t) => t[0] === "nonce");
  if (!nonce) return 0;
  const target = Number(nonce[2]);
  const actual = powOf(e.id);
  return Number.isFinite(target) && target > 0 ? Math.min(target, actual) : actual;
}

// ─── スパムらしさ ─────────────────────────────────────────

const MAX_MENTIONS = 15;
const MAX_TAGS = 10;
/** 同じ文を見た記録（文 → 書いた人と時刻） */
const echoes = new Map<string, { authors: Set<string>; byAuthor: Map<string, Set<string>>; at: number }>();
const MAX_ECHOES = 3000;
const ECHO_WINDOW_SEC = 6 * 3600;
const normCache = new WeakMap<object, string>();

function normalized(e: NDKEvent): string {
  const hit = normCache.get(e);
  if (hit !== undefined) return hit;
  const n = e.content
    .slice(0, 400)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "URL")
    .replace(/nostr:\S+/g, "")
    .replace(/[\s　]+/g, "");
  normCache.set(e, n);
  return n;
}

/** 同じ文が何回・何人から届いたかを数える（一覧に出すときに呼ぶ） */
function echo(e: NDKEvent): { authors: number; selfRepeats: number } {
  const n = normalized(e);
  if (n.length < 16) return { authors: 1, selfRepeats: 1 };
  const at = e.created_at ?? 0;
  let rec = echoes.get(n);
  if (!rec || Math.abs(at - rec.at) > ECHO_WINDOW_SEC) {
    if (echoes.size >= MAX_ECHOES) {
      const first = echoes.keys().next().value;
      if (first !== undefined) echoes.delete(first);
    }
    rec = { authors: new Set(), byAuthor: new Map(), at };
    echoes.set(n, rec);
  }
  rec.authors.add(e.pubkey);
  const mine = rec.byAuthor.get(e.pubkey) ?? new Set<string>();
  mine.add(e.id);
  rec.byAuthor.set(e.pubkey, mine);
  return { authors: rec.authors.size, selfRepeats: mine.size };
}

/**
 * スパムらしいわけ（なければ空）。フォロー・自分には呼ばない。
 * stranger は関数でも渡せる（リンクだけの投稿のときだけ聞く。知らない人かを調べると、フォローの人の kind 3 を問い合わせるため）
 */
export function spamReasons(e: NDKEvent, stranger: boolean | (() => boolean)): string[] {
  const out: string[] = [];
  if (e.kind !== NDKKind.Text && e.kind !== NDKKind.GenericReply) return out;
  const mentions = new Set(e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1])).size;
  if (mentions > MAX_MENTIONS) out.push(t("{n} 人へのメンション", { n: mentions }));
  const tags = e.tags.filter((tag) => tag[0] === "t").length;
  if (tags > MAX_TAGS) out.push(t("ハッシュタグが {n} 個", { n: tags }));
  const { authors, selfRepeats } = echo(e);
  if (authors >= 3) out.push(t("同じ文が {n} 人から", { n: authors }));
  else if (selfRepeats >= 3) out.push(t("同じ文の連投"));
  if (/https?:\/\//.test(e.content)) {
    const text = e.content.replace(/https?:\/\/\S+/g, "").replace(/nostr:\S+/g, "").trim();
    if (text.length < 12 && (typeof stranger === "function" ? stranger() : stranger)) out.push(t("知らない人のリンクだけの投稿"));
  }
  return out;
}

// ─── フォローしている人の通報（NIP-56） ──────────────────────────

type Reports = { pubkeys: Map<string, Set<string>>; events: Map<string, Set<string>> };
export const useReports = create<{ pubkeys: Record<string, number>; events: Record<string, number> }>()(() => ({ pubkeys: {}, events: {} }));

let reportSubs: NDKSubscription[] = [];
let reportFlush: ReturnType<typeof setTimeout> | null = null;

/** フォローしている人の通報を読む（Services が、ログイン・フォローが変わったときに呼ぶ。setShieldSelf のあと） */
export function watchReports(): () => void {
  for (const s of reportSubs) s.stop();
  reportSubs = [];
  const owner = me;
  if (!owner || follows.size === 0) return () => {};
  const authors = [...follows].filter((p) => p !== owner);
  const acc: Reports = { pubkeys: new Map(), events: new Map() };
  const flush = () => {
    reportFlush = null;
    useReports.setState({
      pubkeys: Object.fromEntries([...acc.pubkeys].map(([k, v]) => [k, v.size])),
      events: Object.fromEntries([...acc.events].map(([k, v]) => [k, v.size])),
    });
  };
  const add = (map: Map<string, Set<string>>, key: string, by: string) => {
    if (!HEX64.test(key)) return;
    const set = map.get(key) ?? new Set<string>();
    set.add(by);
    map.set(key, set);
  };
  for (let i = 0; i < authors.length; i += CHUNK) {
    reportSubs.push(
      ndk.subscribe(
        { kinds: [1984 as NDKKind], authors: authors.slice(i, i + CHUNK), since: nowSec() - 90 * 86400, limit: 500 },
        {
          closeOnEose: true,
          cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
          // 下で verified() を通してから数える。NDK にも確かめさせると 2 重になる。確かめる前のものは端末のキャッシュに入れない
          skipVerification: true,
          dontSaveToCache: true,
          onEvent: (e) => {
            // 急がない（後回しの列で確かめる）。開いた直後に数百件を急ぎの列に積み、画面に出す投稿の確かめを待たせていた
            void verified(e, false).then((ok) => {
              if (!ok || e.pubkey === owner) return;
              const eTags = e.tags.filter((t) => t[0] === "e" && t[1]);
              // 投稿の通報なら投稿を、人の通報（e タグなし）なら人を数える
              if (eTags.length > 0) for (const t of eTags) add(acc.events, t[1], e.pubkey);
              else for (const t of e.tags) if (t[0] === "p" && t[1]) add(acc.pubkeys, t[1], e.pubkey);
              if (!reportFlush) reportFlush = setTimeout(flush, 400);
            });
          },
        },
      ),
    );
  }
  return () => {
    for (const s of reportSubs) s.stop();
    reportSubs = [];
    if (reportFlush) clearTimeout(reportFlush);
    reportFlush = null;
  };
}

// ─── まとめ：この投稿をどう出すか ─────────────────────────────

/** null は出す。fold はたたんで出す（押すと見える）、hide は出さない */
export type ShieldVerdict = null | { mode: "fold" | "hide"; reasons: string[] };

/**
 * 投稿をどう出すか。where は場所：
 * - "feed"：タイムライン・検索など（知らない人のきまりは使わない。スパムらしさ・通報だけ）
 * - "reply"：スレッドの返信・自分への返信やメンション（知らない人のきまりも使う）
 */
export function useShield(where: "feed" | "reply"): (e: NDKEvent) => ShieldVerdict {
  const isStranger = useStrangerCheck();
  const rule = useStrangerRule();
  const spamGuess = useShieldPrefs((s) => s.spamGuess);
  const reportsFrom = useShieldPrefs((s) => s.reportsFrom);
  const minPow = useShieldPrefs((s) => s.minPow);
  const reports = useReports();
  return useMemo(() => {
    return (e: NDKEvent): ShieldVerdict => {
      if (e.pubkey === me || follows.has(e.pubkey)) return null;
      // タイムライン（feed）では、知らない人かはリンクだけの投稿のスパムらしさにしか使わない。そのときだけ聞く。
      // 前はフォローしていない人の投稿が並ぶたびに聞き、日本語・リレーのフィードでは、知らない人を調べる問い合わせ（フォローの人の
      // kind 3）と、調べ終わるたびの一覧の描き直しが続いていた
      const stranger = where === "reply" ? isStranger(e.pubkey) : () => isStranger(e.pubkey);
      const reasons: string[] = [];
      if (reportsFrom > 0) {
        const n = Math.max(reports.events[e.id] ?? 0, reports.pubkeys[e.pubkey] ?? 0);
        if (n >= reportsFrom) return { mode: "hide", reasons: [t("フォローしている {n} 人が通報", { n })] };
      }
      if (spamGuess) reasons.push(...spamReasons(e, stranger));
      if (where === "reply" && stranger === true && rule !== "show" && !(minPow > 0 && eventPow(e) >= minPow)) {
        if (rule === "hide") return { mode: "hide", reasons: [t("知らない人"), ...reasons] };
        reasons.unshift(t("知らない人"));
      }
      return reasons.length > 0 ? { mode: "fold", reasons } : null;
    };
  }, [isStranger, rule, spamGuess, reportsFrom, minPow, reports, where]);
}

/** 通知・DM の音と数のための、知らない人か（籠城中・「出さない」「たたむ」のとき） */
export function silencedStranger(pk: string): boolean {
  if (strangerRule() === "show") return false;
  return strangerState(pk) === true;
}

/** グループの会話で話した人が、全員知らない人か（1 人でも知っている人が話していれば、リクエストにしない） */
function onlyStrangersSpoke(list: readonly { sender: string }[] | undefined, isStranger: (pk: string) => boolean): boolean {
  if (!list || list.length === 0) return false;
  const seen = new Set<string>();
  for (const m of list) {
    if (seen.has(m.sender)) continue;
    seen.add(m.sender);
    if (!isStranger(m.sender)) return false;
  }
  return true;
}

/**
 * DM の「リクエスト」か：知らない人からの会話で、自分からまだ何も送っていないもの。リクエストは未読の数・音に入れない。
 * グループ（g- で始まる）は、話した人が全員知らない人のとき（list：その会話のメッセージ）。
 * グループの「参加者」は送った人が好きに書けるので、知らない人が宛先に自分の友だちを 1 人足すだけで、リクエストの箱・籠城モードを
 * すり抜けて受信箱に入り、音も鳴っていた。見るのは、本当に話した人（封の署名で確かめた送り主）だけ
 */
export function isDmRequest(peer: string, sentByMe: boolean, p: ShieldPrefs = useShieldPrefs.getState(), list?: readonly { sender: string }[]): boolean {
  if (sentByMe) return false;
  if (!p.dmRequests && strangerRule(p) !== "hide") return false;
  if (peer.startsWith("g-")) return onlyStrangersSpoke(list, (pk) => strangerState(pk) === true);
  return strangerState(peer) === true;
}

/** 画面で使う：DM のリクエストか */
export function useDmRequestCheck(): (peer: string, sentByMe: boolean, list?: readonly { sender: string }[]) => boolean {
  const isStranger = useStrangerCheck();
  const dmRequests = useShieldPrefs((s) => s.dmRequests);
  const rule = useStrangerRule();
  return useMemo(() => {
    return (peer: string, sentByMe: boolean, list?: readonly { sender: string }[]) => {
      if (sentByMe) return false;
      if (!dmRequests && rule !== "hide") return false;
      if (peer.startsWith("g-")) return onlyStrangersSpoke(list, isStranger);
      return isStranger(peer);
    };
  }, [isStranger, dmRequests, rule]);
}
