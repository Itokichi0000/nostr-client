// DM の会話の鍵（グループ）と、あとで送る DM の封筒づくり。暗号化と署名は NDK に任せる（ここでは組み立てるだけ）
import { NDKEvent, NDKKind, NDKPrivateKeySigner, type NDKSigner, type NostrEvent } from "@nostr-dev-kit/ndk";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import { ndk } from "../ndk";

/** グループの会話の鍵の頭 */
export const GROUP_PREFIX = "g-";

export const isGroupKey = (key: string) => key.startsWith(GROUP_PREFIX);

/**
 * グループの会話の鍵。参加者全員（自分を含む）の公開鍵の組で決まる（NIP-17：同じ組の DM は同じ会話）。
 * 自分を含めるので、同じ組でもアカウントごとに同じ鍵になる
 */
export function groupKey(owner: string, members: string[]): string {
  const all = [...new Set([owner, ...members])].sort();
  return GROUP_PREFIX + bytesToHex(sha256(utf8ToBytes(all.join(",")))).slice(0, 24);
}

/** NIP-59：封筒の時刻は、中身の時刻より前（2 日以内）にずらす（いつ送ったかをリレーに知られないように） */
const TWO_DAYS = 2 * 24 * 60 * 60;
const tweak = (at: number) => Math.round(at - Math.random() * TWO_DAYS * 0.5);

/**
 * あとで送る DM の封筒（kind 1059）を、いま作っておく。送る時刻 at を中身の時刻にして、封（kind 13）と封筒の時刻もそれに合わせてずらす。
 * NDK の giftWrap は「いま」の時刻で作るので、何日も先に送る封筒は、受け取る人のアプリが since で読み飛ばすおそれがある。
 * 送るときに署名アプリ・Touch ID を待たなくてよいよう、署名まで済ませておく
 */
export async function wrapForLater(rumor: NDKEvent, recipient: string, signer: NDKSigner, at: number): Promise<NostrEvent> {
  const user = ndk.getUser({ pubkey: recipient });
  const raw = rumor.rawEvent();
  delete (raw as { sig?: string }).sig;
  const seal = new NDKEvent(ndk, { kind: NDKKind.GiftWrapSeal, created_at: tweak(at), content: JSON.stringify(raw), tags: [] });
  await seal.encrypt(user, signer, "nip44");
  await seal.sign(signer);
  const once = NDKPrivateKeySigner.generate();
  const wrap = new NDKEvent(ndk, { kind: NDKKind.GiftWrap, created_at: tweak(at), content: JSON.stringify(seal.rawEvent()), tags: [] });
  wrap.tag(user);
  await wrap.encrypt(user, once, "nip44");
  await wrap.sign(once);
  return wrap.rawEvent();
}
