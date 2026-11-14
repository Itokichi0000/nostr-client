// アカウントを消す（NIP-62 Request to Vanish、kind 62）。全部のリレー宛て（["relay","ALL_RELAYS"]）の依頼を、
// 自分の書き込みリレー・つないでいるリレー・プロフィールを集めているリレーに送り、名前・画像を空にしたプロフィール（kind 0）を出す。
// Nostr では、だれかが代わりに消すしくみはない。依頼を読まないリレー・クライアントは消さないことがある（画面で伝える）。
// App Store のガイドライン 5.1.1(v)（アカウントを作れるアプリは、アプリの中から消せるように）のため
import { calculateRelaySetFromEvent, NDKEvent, NDKKind, NDKRelaySet, NDKRelayStatus, normalizeRelayUrl, type NDKRelay } from "@nostr-dev-kit/ndk";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "./account";
import { fetchLatestOwn } from "./actions";
import { ndk } from "./ndk";
import { publishFast, type Delivery } from "./publishFast";
import { signEvent } from "./signers";
import { useActiveRelays } from "./userRelays";
import { t } from "@/i18n";

export const VANISH_KIND = 62;
/** 全部のリレー宛て（NIP-62） */
export const ALL_RELAYS = "ALL_RELAYS";
/** 理由（content）の長さの上限 */
export const MAX_REASON = 500;

const norm = (u: string) => {
  try {
    return normalizeRelayUrl(u);
  } catch {
    return u;
  }
};

/** 送り先：NDK が決める自分の書き込みリレー＋いまつながっているリレー＋使うリレー＋プロフィールを集めているリレー */
async function vanishRelays(event: NDKEvent): Promise<NDKRelaySet> {
  const relays = new Map<string, NDKRelay>();
  const add = (r: NDKRelay) => relays.set(norm(r.url), r);
  if (usePrefs.getState().relayMode === "dev") {
    // 開発のときはテスト用リレーだけ（公開リレーには送らない）
    for (const r of NDKRelaySet.fromRelayUrls([DEV_RELAY_URL], ndk).relays) add(r);
    return new NDKRelaySet(new Set(relays.values()), ndk);
  }
  try {
    for (const r of (await calculateRelaySetFromEvent(ndk, event)).relays) add(r);
  } catch {}
  for (const r of ndk.pool.relays.values()) if (r.status >= NDKRelayStatus.CONNECTED) add(r);
  const more = [...useActiveRelays.getState().urls, ...METADATA_RELAYS].filter((u) => !relays.has(norm(u)));
  if (more.length > 0) for (const r of NDKRelaySet.fromRelayUrls(more, ndk).relays) add(r);
  return new NDKRelaySet(new Set(relays.values()), ndk);
}

/** 全部の返事がそろうのを、上限つきで待つ（そろわなければ、そこまでの数） */
async function settle(settled: Promise<Delivery>, ms: number, sofar: () => Delivery): Promise<Delivery> {
  return Promise.race([settled, new Promise<Delivery>((r) => setTimeout(() => r(sofar()), ms))]);
}

export type VanishResult = { delivered: number; targets: number; profileCleared: boolean };

/**
 * 消す依頼を出す。step で、いまの段階を知らせる。
 * 依頼がどのリレーにも届かなければ投げる（このときは、まだログアウトしない）
 */
export async function requestVanish(reason: string, step?: (text: string) => void): Promise<VanishResult> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));

  step?.(t("消す依頼に署名しています…"));
  // 書き手を決めておく（署名のあいだにアカウントを切り替えたら、署名しない）
  const request = new NDKEvent(ndk, {
    kind: VANISH_KIND,
    content: [...reason.trim()].slice(0, MAX_REASON).join(""),
    tags: [["relay", ALL_RELAYS]],
    pubkey: me,
  });
  await signEvent(request);

  step?.(t("リレーに消す依頼を送っています…"));
  const relaySet = await vanishRelays(request);
  let latest: Delivery = { targets: [...relaySet.relays].map((r) => r.url), ok: [], failed: [] };
  const { settled } = await publishFast(request, { relaySet, onDelivery: (d) => (latest = d) });
  const delivery = await settle(settled, 10_000, () => latest);

  step?.(t("プロフィールを空にしています…"));
  let profileCleared = false;
  try {
    const { event: old } = await fetchLatestOwn(NDKKind.Metadata, me, 4000);
    const blank = new NDKEvent(ndk, {
      kind: NDKKind.Metadata,
      content: JSON.stringify({ name: "", display_name: "", about: "", picture: "", banner: "", website: "", nip05: "", lud16: "" }),
      tags: [],
      pubkey: me,
    });
    // 依頼より後の時刻にする（依頼を読んだリレーにも、空のプロフィールは残る）
    blank.created_at = Math.max(Math.floor(Date.now() / 1000), (request.created_at ?? 0) + 1, (old?.created_at ?? 0) + 1);
    await signEvent(blank);
    const sent = await publishFast(blank, { relaySet });
    await settle(sent.settled, 6000, () => ({ targets: [], ok: [], failed: [] }));
    profileCleared = true;
  } catch {
    // 依頼は届いているので、プロフィールが空にできなくても進める（画面で伝える）
  }
  return { delivered: delivery.ok.length, targets: delivery.targets.length, profileCleared };
}
