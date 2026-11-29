// Marmot の招待（Welcome、kind 444）の受け口。招待は DM と同じ封筒（NIP-59 の kind 1059）で、自分の DM 用リレーに届く。
// DM の受信（dm/store.ts）が封筒を開けて、中身が kind 444 ならここへ渡す。
// 封筒は開けたあと「処理済み」になり二度と開かないので、受け取ったらすぐ端末に置く（開き直しても残るように）。
// ここは DM の受信から読むので、重いライブラリ（marmot-ts）を import しない
import { isFollowing } from "../myFollows";
import { isMarmotOn } from "./flags";
import { planWelcomeStore } from "./inboxPolicy";
import { openMarmotStores } from "./kvStore";

export const WELCOME_KIND = 444;

export type WelcomeRumor = { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string };
export type StoredWelcome = { rumor: WelcomeRumor; receivedAt: number };

/** 1 つの招待の大きさの上限（大きなグループの招待は数十 KB。それよりずっと大きいものは置かない） */
const MAX_WELCOME_CHARS = 600_000;

const STORE = "welcomes";

let listener: ((owner: string) => void) | null = null;

/** 招待が増えたら知らせる（動いている Marmot の部分が、一覧を読み直す） */
export function onWelcomeStored(fn: ((owner: string) => void) | null) {
  listener = fn;
}

export const welcomeStore = (owner: string) => openMarmotStores(owner).store<StoredWelcome>(STORE);

/** 届いた招待を端末に置く。Marmot を使っていないアカウントの分は置かない（鍵パッケージがないので、参加できない） */
export function receiveWelcome(owner: string, rumor: WelcomeRumor) {
  if (rumor.kind !== WELCOME_KIND || !isMarmotOn(owner)) return;
  if (!/^[0-9a-f]{64}$/.test(rumor.id) || !/^[0-9a-f]{64}$/.test(rumor.pubkey)) return;
  if (typeof rumor.content !== "string" || rumor.content.length > MAX_WELCOME_CHARS) return;
  void (async () => {
    try {
      const store = welcomeStore(owner);
      const keys = await store.keys();
      if (keys.includes(rumor.id)) return;
      // 1 人あたりの数と全体の数を守る。いっぱいなら、フォローしていない人の古いものから捨てる（inboxPolicy.ts）
      const slots = await Promise.all(
        keys.map(async (key) => {
          const w = await store.getItem(key);
          return { key, from: w?.rumor.pubkey ?? "", receivedAt: w?.receivedAt ?? 0 };
        }),
      );
      const plan = planWelcomeStore(slots, rumor.pubkey, isFollowing);
      if (!plan.accept) return;
      for (const k of plan.evict) await store.removeItem(k);
      const tags = rumor.tags.filter((t) => Array.isArray(t) && t.every((x) => typeof x === "string")).slice(0, 64);
      await store.setItem(rumor.id, {
        rumor: { id: rumor.id, pubkey: rumor.pubkey, created_at: Number(rumor.created_at) || 0, kind: WELCOME_KIND, tags, content: rumor.content },
        receivedAt: Date.now(),
      });
      listener?.(owner);
    } catch {
      // 置けなかったら、この招待はあきらめる（招待した人に、もう一度招待してもらう）
    }
  })();
}
