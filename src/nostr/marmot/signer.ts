// Marmot（marmot-ts）に渡す署名者。いまログインしている署名方式（アプリ内の鍵・リモート署名・ブラウザ拡張）にそのまま頼む。
// marmot-ts が署名を頼むのは、鍵パッケージ（kind 30443）・その取り消し（kind 5）・招待の封（kind 13）・
// 鍵パッケージに入れる本人の証明だけ。グループのメッセージ（kind 445）と招待の外の封筒（kind 1059）は、使い捨ての鍵で署名する
import { NDKEvent, type NostrEvent } from "@nostr-dev-kit/ndk";
import type { EventSigner } from "applesauce-core";

import { ndk } from "../ndk";
import { AccountChangedError, signEvent, withSignerTimeout } from "../signers";
import { t } from "@/i18n";

export function marmotSigner(owner: string): EventSigner {
  /** いまの署名者が、このアカウントのものか（切り替えたあとに、前のアカウントのグループへ別の鍵で署名・復号しない） */
  const mine = async () => {
    const signer = ndk.signer;
    if (!signer) throw new Error(t("署名方式でログインすると使えます"));
    if ((await withSignerTimeout(signer.user())).pubkey !== owner) throw new AccountChangedError();
    return signer;
  };
  return {
    getPublicKey: () => owner,
    async signEvent(draft) {
      await mine();
      const event = new NDKEvent(ndk, { ...draft, pubkey: owner } as NostrEvent);
      await signEvent(event);
      return event.rawEvent() as Awaited<ReturnType<EventSigner["signEvent"]>>;
    },
    nip44: {
      encrypt: async (pubkey, plaintext) => withSignerTimeout((await mine()).encrypt(ndk.getUser({ pubkey }), plaintext, "nip44")),
      decrypt: async (pubkey, ciphertext) => withSignerTimeout((await mine()).decrypt(ndk.getUser({ pubkey }), ciphertext, "nip44")),
    },
  };
}
