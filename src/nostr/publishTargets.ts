// 公開のイベント（投稿・返信・リアクション・リポスト・削除など）の送り先を決める。
// NDK の calculateRelaySetFromEvent は 2 つの点で困っていた：
// - 書いた人のリレー一覧を覚えていない（30 分で消える）と、索引リレーから取ってくるまで待ち（1〜4 秒）、そのあいだ何も送らなかった
// - つながっている「使うと決めたリレー」を全部足すので、DM 用リレー・NIP-29 の部屋・検索・フィード・送り残しのリレーにまで、
//   いいね 1 つが 10〜20 のリレーへ送られ、断られた分が「届かなかった」に並び、送り残しにも積まれていた
// ここでは待たずに、手元でわかるものだけで決める：書いた人の書き込みリレー・ふだん読むリレー・宛先の人の読み込みリレー・タグの手がかり。
// DM の封筒・NIP-29 の部屋など、送り先の決まっているものは呼んだ側が relaySet を渡すので、ここは通らない
import { NDKRelaySet, normalizeRelayUrl, type NDKEvent } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";
import { connectAllowed } from "./relayHealth";
import { relaysFor } from "./relayUse";
import { knownWriteRelays } from "./userRelays";

type OutboxItem = { readRelays?: Set<string>; writeRelays?: Set<string> };
type Tracker = { data?: { get?: (k: string) => OutboxItem | undefined }; trackUsers?: (pubkeys: string[]) => Promise<unknown> };

const tracker = () => (ndk as unknown as { outboxTracker?: Tracker }).outboxTracker;

const norm = (url: string): string | null => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return null;
  }
};

/** NDK が覚えている人のリレー一覧（覚えていなければ undefined。ネットには聞かない） */
function outboxOf(pubkey: string): OutboxItem | undefined {
  try {
    return tracker()?.data?.get?.(pubkey);
  } catch {
    return undefined;
  }
}

/** いま取りにいっている人（同じ人を何度も聞かない） */
const tracking = new Set<string>();

/** 覚えていない人のリレー一覧を、裏で取りにいく（次に送るときのため。いま送るのは待たない） */
function trackLater(pubkey: string) {
  const t = tracker();
  if (!t?.trackUsers || tracking.has(pubkey)) return;
  tracking.add(pubkey);
  void Promise.resolve()
    .then(() => t.trackUsers!([pubkey]))
    .catch(() => undefined)
    .finally(() => tracking.delete(pubkey));
}

/**
 * コミュニティ（NIP-72）の座標 → その定義に書かれたリレー（community.ts が、署名を確かめた定義から入れる）。
 * コミュニティへの投稿は、a タグの手がかり（1 つ目のリレー）だけでなく、そのリレー全部に送る
 * （前は、コミュニティの画面が開いていてリレーにつないでいたときだけ、たまたま全部に届いていた）
 */
const communityRelays = new Map<string, string[]>();
const MAX_COMMUNITIES = 300;
const RELAYS_PER_COMMUNITY = 4;
export function rememberCommunityRelays(coord: string, relays: string[]) {
  // つないでよいリレーか（公開の設定では wss:// の公開のリレーだけ）は、送るときに connectAllowed で決める
  const list = relays.filter((u) => typeof u === "string" && u.length <= 256).slice(0, RELAYS_PER_COMMUNITY);
  communityRelays.delete(coord);
  if (list.length === 0) return;
  communityRelays.set(coord, list);
  if (communityRelays.size > MAX_COMMUNITIES) communityRelays.delete(communityRelays.keys().next().value as string);
}

/** 宛先の人の読み込みリレーを足すのは、宛先がこれより少ないときだけ（NDK と同じ） */
const MAX_P_TAGS = 5;
/** 宛先 1 人あたりの読み込みリレー（NDK と同じ） */
const READ_PER_PERSON = 2;
/** タグの手がかり（e・a の 3 つ目）から足すリレーの数（NDK と同じ） */
const MAX_HINTS = 5;

/** 送り先の URL（つないでよいものだけ。重さの記録・自動の確認でも使う） */
export function publicTargetUrls(event: NDKEvent): string[] {
  const urls = new Set<string>();
  const add = (url: string | undefined) => {
    const u = url ? norm(url) : null;
    if (u && connectAllowed(u)) urls.add(u);
  };
  // 書いた人の書き込みリレー。NDK が覚えていなければ、ログインしたときに確かめた一覧から（取り直しは裏で）
  const author = event.pubkey;
  if (author) {
    const write = outboxOf(author)?.writeRelays;
    if (!write || write.size === 0) trackLater(author);
    for (const u of write ?? []) add(u);
    for (const u of knownWriteRelays(author)) add(u);
  }
  // ふだん読むリレー（アプリのリレー＋自分のリレー一覧）。前に NDK が「つながっている使うと決めたリレー」として足していたもののうち、
  // 自分の投稿を置くリレーだけ
  for (const u of relaysFor("general")) add(u);
  // 返信・リアクション・メンションの宛先の人が読むリレー（その人の通知に届くように）
  const people = [...new Set(event.tags.filter((t) => t[0] === "p" && t[1] && t[1] !== author).map((t) => t[1]))];
  if (people.length < MAX_P_TAGS) {
    for (const pk of people) {
      const read = outboxOf(pk)?.readRelays;
      if (!read || read.size === 0) continue;
      // もう送り先に入っているもの・いまつながっているものを先に
      const score = (u: string) => (urls.has(u) ? 2 : 0) + (ndk.pool.relays.get(u)?.connected ? 1 : 0);
      for (const u of [...read].sort((a, b) => score(b) - score(a)).slice(0, READ_PER_PERSON)) add(u);
    }
  }
  // 返信先・リポスト先がどこにあるかの手がかり（wss:// のものだけ）
  const hints = new Set<string>();
  for (const t of event.tags) {
    if ((t[0] !== "e" && t[0] !== "a") || !t[2]?.startsWith("wss://")) continue;
    const u = norm(t[2]);
    if (u) hints.add(u);
    if (hints.size >= MAX_HINTS) break;
  }
  for (const u of hints) add(u);
  // コミュニティへの投稿：そのコミュニティのリレー全部（A・a タグの座標）
  for (const t of event.tags) {
    if ((t[0] !== "a" && t[0] !== "A") || !t[1]?.startsWith("34550:")) continue;
    for (const u of communityRelays.get(t[1]) ?? []) add(u);
  }
  return [...urls];
}

/** ほかの人が探しに来る一覧（プロフィール・フォロー・リレー一覧・DM 用リレー）。索引リレーにも置く */
const INDEXED_KINDS = new Set([0, 3, 10002, 10050]);
/** 一覧の中のリレーにも置くときの数の上限 */
const MAX_LISTED = 8;

/**
 * 置き換え型の一覧（プロフィール・フォロー・ミュート・リレー一覧・DM 用リレーなど）の送り先。
 * 公開のイベントの送り先に、ほかの人が探しに来るもの（kind 0・3・10002・10050）は索引リレー（purplepag.es など）を足し、
 * リレー一覧（10002）・DM 用リレー（10050）はその一覧に書いたリレーにも置く（NIP-65・NIP-17。相手がそこへ読みに来る）
 */
export function replaceableTargetUrls(event: NDKEvent): string[] {
  const urls = new Set(publicTargetUrls(event));
  const add = (url: string | undefined) => {
    const u = url ? norm(url) : null;
    if (u && connectAllowed(u)) urls.add(u);
  };
  const kind = event.kind ?? -1;
  if (INDEXED_KINDS.has(kind)) for (const u of relaysFor("index")) add(u);
  if (kind === 10002 || kind === 10050) {
    const name = kind === 10002 ? "r" : "relay";
    let n = 0;
    for (const t of event.tags) {
      if (t[0] !== name || !t[1]) continue;
      add(t[1]);
      if (++n >= MAX_LISTED) break;
    }
  }
  return [...urls];
}

/**
 * 自分の置き換え型の一覧（フォロー・ミュート・リレー一覧など）を取り直すときに聞くリレー：自分の書き込みリレーとふだんのリレー。
 * 一覧はそこに置く（replaceableTargetUrls）ので、そこから読む。読むためにつないでいるほかのリレー（DM 用リレー・部屋・検索など）には聞かない
 * （聞くと、そのリレーの返事が遅いだけで、フォロー・ミュートを押すたびに数秒待たされていた）
 */
export function ownListReadUrls(me: string): string[] {
  const urls = new Set<string>();
  const add = (url: string | undefined) => {
    const u = url ? norm(url) : null;
    if (u && connectAllowed(u)) urls.add(u);
  };
  const write = outboxOf(me)?.writeRelays;
  if (!write || write.size === 0) trackLater(me);
  for (const u of write ?? []) add(u);
  for (const u of knownWriteRelays(me)) add(u);
  for (const u of relaysFor("general")) add(u);
  return [...urls];
}

/** 置き換え型の一覧の送り先（リレーの部品。ここではつながない） */
export function replaceableRelaySet(event: NDKEvent): NDKRelaySet {
  return NDKRelaySet.fromRelayUrls(replaceableTargetUrls(event), ndk, false);
}

/** 公開のイベントの送り先（リレーの部品。ここではつながない。つなぐのは publishFast の connectNow） */
export function publicRelaySet(event: NDKEvent): NDKRelaySet {
  return NDKRelaySet.fromRelayUrls(publicTargetUrls(event), ndk, false);
}
