// Marmot の招待（Welcome、kind 444）の受け口。招待は DM と同じ封筒（NIP-59 の kind 1059）で、自分の DM 用リレーに届く。
// DM の受信（dm/store.ts）が封筒を開けて、中身が kind 444 ならここへ渡す。
// 封筒は開けたあと「処理済み」になり二度と開かないので、受け取ったらすぐ端末に置く（開き直しても残るように）。
// ここは DM の受信から読むので、重いライブラリ（marmot-ts）を import しない
import { isMarmotOn } from "./flags";
import { openMarmotStores } from "./kvStore";

export const WELCOME_KIND = 444;

export type WelcomeRumor = { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string };
export type StoredWelcome = { rumor: WelcomeRumor; receivedAt: number };

/** 端末に置いておく招待の数（知らない人から大量に送られても、増え続けないように） */
const MAX_WELCOMES = 40;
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
      if (keys.length >= MAX_WELCOMES) {
        // 古いものから捨てる
        const all = (await Promise.all(keys.map(async (k) => ({ k, w: await store.getItem(k) })))).sort((a, b) => (a.w?.receivedAt ?? 0) - (b.w?.receivedAt ?? 0));
        for (const { k } of all.slice(0, keys.length - MAX_WELCOMES + 1)) await store.removeItem(k);
      }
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
