// リアクションを押した瞬間の手ごたえ。ハリセン（なんでやねん）を付けたときは、投稿をバシッと揺らして強めに震わせる
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { HARISEN_CONTENT, smackNote } from "@/lib/comedy";
import { feedback } from "@/lib/feedback";
import { ZABUTON_CONTENT } from "@/lib/zabuton";
import { useAccount } from "@/nostr/account";
import { addZabuton } from "@/nostr/zabutonCount";

/** on：付けた（false は取り消し）。label はリアクションの中身（:noroshi_harisen: など） */
export function comedyFeel(event: NDKEvent, label: string, on: boolean) {
  // 座布団は、プロフィールの「もらった座布団」の覚えている数も合わせる（座布団没収なら減らす）
  // （自分の投稿に自分で付けた座布団は数えない）
  if (label === ZABUTON_CONTENT && event.pubkey !== useAccount.getState().pubkey) addZabuton(event.pubkey, on ? 1 : -1);
  if (on && label === HARISEN_CONTENT) {
    smackNote(event.id);
    feedback.smack();
    return;
  }
  feedback.pop(on);
}
