// 使い捨て投稿（遊び機能 burner）：その場で作った鍵で kind 1 に署名して送り、鍵を捨てる。
// 鍵を作る・署名するのは NDK（NDKPrivateKeySigner）。鍵はこの関数の中にだけあり、どこにも保存しない・記録に出さない。
// 写真・メンション（p タグ）・ハッシュタグのタグは付けない（本文から足すタグも付けない：skipContentTagging）。
// いまログインしているアカウントの署名者は使わない（ndk.signer に触らない）
import { NDKEvent, NDKPrivateKeySigner, NDKRelaySet } from "@nostr-dev-kit/ndk";

import { t } from "@/i18n";
import { kv } from "@/lib/kv";
import { burnerBody, burnerWaitMs } from "@/lib/play/burner";
import { isPlayOn } from "@/lib/play/flags";
import { assertNoSecret } from "@/lib/secretGuard";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { relaysFor } from "./relayUse";

/** 前に上げた時刻（端末ごと。開き直しても、1 分に 1 回までを守る） */
const LAST_KEY = "noroshi.burner.lastAt";
let lastAt = 0;

function readLast(): number {
  if (lastAt) return lastAt;
  try {
    lastAt = Number(kv.getItem(LAST_KEY)) || 0;
  } catch {
    lastAt = 0;
  }
  return lastAt;
}

function remember(at: number) {
  lastAt = at;
  try {
    kv.setItem(LAST_KEY, String(at));
  } catch {
    // 保存できなくても、メモリの時刻で守る
  }
}

/** 次に上げられるまでの残り（ミリ秒） */
export const burnerWait = (): number => burnerWaitMs(Date.now(), readLast());

/**
 * 使い捨ての鍵で上げる。返すのは、上げた投稿の id。
 * 1 分に 1 回まで・秘密鍵の入った文は送らない（呼ぶ前に stopIfSecret でわけを出す。ここは最後の守り）
 */
export async function sendBurner(text: string): Promise<string> {
  // 機能がオフ・使えない端末（iPhone・Android）では送らない（画面を出さないだけでなく、ここでも止める）
  if (!isPlayOn("burner")) throw new Error(t("使い捨て投稿はオフになっています"));
  const body = burnerBody(text);
  if (!body) throw new Error(t("本文を書いてください"));
  assertNoSecret(body);
  if (burnerWait() > 0) throw new Error(t("使い捨て投稿は 1 分に 1 回までです"));
  // 押した時点で数える（続けて押しても、2 つ目を作らない）。届かなかったら、数えなかったことにする（やり直せるように）
  const before = readLast();
  remember(Date.now());
  try {
    const signer = NDKPrivateKeySigner.generate();
    const event = new NDKEvent(ndk);
    event.kind = 1;
    event.content = body;
    event.tags = [];
    event.created_at = Math.floor(Date.now() / 1000);
    event.pubkey = (await signer.user()).pubkey;
    await event.sign(signer, { skipContentTagging: true });
    // 送り先は、ふだん読むリレーだけ。送り先を自動で決める道（publishTargets）は使わない：書いた人（使い捨ての鍵）の
    // リレー一覧を、あとでこの端末から取りに行ってしまう（使い捨ての鍵と、この端末を結びつける手がかりになる）
    await publishFast(event, { relaySet: NDKRelaySet.fromRelayUrls(relaysFor("general"), ndk, false) });
    return event.id;
  } catch (e) {
    remember(before);
    throw e;
  }
}
