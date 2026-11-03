// 送信の取り消し（Gmail・X と同じ）。投稿画面を閉じてから数秒待って上げ、そのあいだは「取り消す」を出す。
// 署名は先に済ませておき、取り消したら上げずに捨てる（下書きは上がるまで残しておくので、取り消したらそこから開き直せる）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { AppState } from "react-native";

import { feedback } from "@/lib/feedback";
import { removeDraft } from "@/lib/drafts";
import { publishSigned } from "@/nostr/actions";
import { hideEvent } from "@/nostr/hidden";
import { ndk } from "@/nostr/ndk";
import { dismissToast, toast } from "../overlay/Toast";

/** 上げるまで待つ時間 */
export const UNDO_MS = 5000;

type Pending = { timer: ReturnType<typeof setTimeout>; toastId: number; fire: () => void };
const pending = new Map<string, Pending>();

/**
 * アプリが裏に回る（画面を消す・ほかのアプリへ）ときは、待たずにすぐ上げる。iPhone は裏に回るとタイマーが止まるので、
 * 前は「上げます…」のまま開き直すまで上がらなかった（ほかの人から見ると、投稿できていない）
 */
let watching = false;
function watchBackground() {
  if (watching) return;
  watching = true;
  AppState.addEventListener("change", (state) => {
    if (state === "active") return;
    for (const p of [...pending.values()]) {
      clearTimeout(p.timer);
      p.fire();
    }
  });
}


/** 取り消したときに開き直す投稿画面 */
export type Reopen = { draft: string; reply?: string; quote?: string; community?: string };

export function sendWithUndo(
  event: NDKEvent,
  opts: { replyTo?: NDKEvent; waiting: string; done: string; draftKey: string; draftOwner?: string; reopen: Reopen },
) {
  const fire = () => {
    if (!pending.has(event.id)) return;
    pending.delete(event.id);
    dismissToast(entry.toastId);
    publishSigned(event, opts.replyTo)
      .then(() => {
        removeDraft(opts.draftKey, opts.draftOwner);
        feedback.sent();
        toast(opts.done);
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(`${e instanceof Error ? e.message : String(e)}（下書きに残しています）`, "error", {
          action: { label: "開く", onPress: () => router.push({ pathname: "/compose", params: opts.reopen }) },
          ms: 8000,
        });
      });
  };
  const entry: Pending = {
    fire,
    timer: setTimeout(fire, UNDO_MS),
    toastId: toast(opts.waiting, "ok", {
      ms: UNDO_MS,
      action: {
        label: "取り消す",
        onPress: () => {
          const p = pending.get(event.id);
          if (!p) return;
          clearTimeout(p.timer);
          pending.delete(event.id);
          // 先に出しておいた自分の投稿を、一覧から消す（リレーには上げていない）
          hideEvent(event.id);
          toast("取り消しました。下書きに残しています", "ok", {
            action: { label: "開く", onPress: () => router.push({ pathname: "/compose", params: opts.reopen }) },
            ms: 6000,
          });
        },
      },
    }),
  };
  pending.set(event.id, entry);
  watchBackground();
  // 自分の一覧（ホーム・プロフィール・スレッド）には、上げるのを待たずにすぐ出す（取り消したら消す）。
  // 前は 5 秒待って上げるまで、自分の投稿がどこにも出ず「投稿できない」ように見えていた
  try {
    ndk.subManager.dispatchEvent(event.rawEvent(), undefined, true);
  } catch {
    // 出せなくても、上げるのはこのあと
  }
}
