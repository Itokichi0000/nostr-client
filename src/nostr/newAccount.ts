// 新しいアカウントを作る。鍵の生成・署名は NDK（NDKPrivateKeySigner）に任せ、自前の暗号処理はしない。
// 作った鍵（nsec）は画面に出して控えてもらうだけで、ログや AsyncStorage には入れない（4章）
import { NDKEvent, NDKKind, NDKPrivateKeySigner, NDKRelaySet } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";

import { DEV_RELAY_URL, METADATA_RELAYS, RECOMMENDED_DM_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { rememberContacts } from "./actions";
import { rememberOwnInbox } from "./dm/store";
import { ndk } from "./ndk";
import { newSeedWords, nsecFromWords } from "./seedWords";

export type NewKey = {
  nsec: string;
  npub: string;
  pubkey: string;
  /** 12 語の言葉（NIP-06）。この鍵を作った言葉で、控えるためだけに画面に出す（保存しない） */
  words?: string;
};

/**
 * 新しい鍵を作る（まだどこにも保存しない）。12 語の言葉（NIP-06）でも控えられるよう、言葉を作ってから鍵を導く
 * （言葉の生成・鍵の導き出しは nostr-tools の nip06。できなければ、これまでどおり NDK に鍵だけ作らせる）
 */
export function generateKey(): NewKey {
  try {
    const words = newSeedWords();
    const signer = new NDKPrivateKeySigner(nsecFromWords(words));
    return { nsec: signer.nsec, npub: signer.npub, pubkey: signer.pubkey, words };
  } catch {
    const signer = NDKPrivateKeySigner.generate();
    return { nsec: signer.nsec, npub: signer.npub, pubkey: signer.pubkey };
  }
}

const PUBLISH_TIMEOUT_MS = 10_000;

/** リレーに届くのを待たずに、作ったプロフィールを画面に出す（名前・アイコンがすぐ出るように） */
export function showStarterProfile(pubkey: string, profile: { name: string; about?: string }) {
  const name = profile.name.trim();
  useUserProfilesStore.getState().setProfile(pubkey, { name, displayName: name, about: profile.about?.trim() || undefined });
}

/**
 * 始めるのに要るものを出す：プロフィール（kind 0）、リレー一覧（kind 10002）、DM を受け取るリレー（kind 10050）。
 * ほかのクライアントからも見つけてもらえるよう、プロフィールを集めているリレー（purplepag.es など）にも送る
 */
export async function publishStarterEvents(nsec: string, profile: { name: string; about?: string }): Promise<void> {
  const signer = new NDKPrivateKeySigner(nsec);
  const dev = usePrefs.getState().relayMode === "dev";
  const appRelays = dev ? [DEV_RELAY_URL] : usePrefs.getState().relays;
  const targets = dev ? [DEV_RELAY_URL] : [...new Set([...appRelays, ...METADATA_RELAYS])];
  const now = Math.floor(Date.now() / 1000);

  const name = profile.name.trim();
  const meta: Record<string, string> = { name, display_name: name };
  if (profile.about?.trim()) meta.about = profile.about.trim();

  // 出した DM 用リレーを、リレーに届くのを待たずに覚えて読みはじめる（届く前に調べると「見つからない」になり、DM が届かなかった）
  const dmRelays = (dev ? [DEV_RELAY_URL] : RECOMMENDED_DM_RELAYS).slice();
  rememberOwnInbox(signer.pubkey, dmRelays);
  const events = [
    new NDKEvent(ndk, { kind: NDKKind.Metadata, content: JSON.stringify(meta), tags: [], created_at: now }),
    new NDKEvent(ndk, { kind: NDKKind.RelayList, content: "", tags: appRelays.map((u) => ["r", u]), created_at: now }),
    // フォロー一覧（kind 3）も空で作っておく。ないと、はじめてのフォローで「一覧が見つからない」になる
    new NDKEvent(ndk, { kind: NDKKind.Contacts, content: "", tags: [], created_at: now }),
    new NDKEvent(ndk, {
      kind: NDKKind.DirectMessageReceiveRelayList,
      content: "",
      // DM 用リレーはおすすめのもの（開発リレーのときは開発リレー）
      tags: dmRelays.map((u) => ["relay", u]),
      created_at: now,
    }),
  ];
  const relaySet = NDKRelaySet.fromRelayUrls(targets, ndk);
  // プロフィールが届かなかったときだけ失敗にする（リレー一覧はあとから設定で出し直せる）
  for (const [i, e] of events.entries()) {
    await e.sign(signer);
    if (e.kind === NDKKind.Contacts) rememberContacts(e);
    const sent = e.publish(relaySet, PUBLISH_TIMEOUT_MS);
    if (i === 0) await sent;
    else await sent.catch(() => {});
  }
}
