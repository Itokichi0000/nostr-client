// 人を通報する（NIP-56 kind 1984。p タグだけ）。投稿の通報（actions.ts の report）と同じく、理由だけを付ける。
// 通報は公開されるイベントなので、本文は空にする
import { NDKEvent, NDKKind } from "@nostr-dev-kit/ndk";

import type { ReportReason } from "./actions";
import { useAccount } from "./account";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { signEvent } from "./signers";
import { t } from "@/i18n";

export async function reportUser(pubkey: string, reason: ReportReason): Promise<void> {
  const me = useAccount.getState().pubkey;
  if (!ndk.signer || !me) throw new Error(t("署名方式でログインすると使えます"));
  if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new Error(t("この人の公開鍵を読み取れませんでした"));
  if (pubkey === me) throw new Error(t("自分は通報できません"));
  // 書き手を決めておく（署名のあいだにアカウントを切り替えたら、送らない）
  const event = new NDKEvent(ndk, { kind: NDKKind.Report, content: "", tags: [["p", pubkey, reason]], pubkey: me });
  await signEvent(event);
  await publishFast(event);
}
