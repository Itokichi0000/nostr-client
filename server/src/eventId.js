// NDK（3.0.3）の署名の確かめを直す。NDK を使うファイルより先に読み込む。
//
// NDK は確かめた結果を「イベントの id → 結果」で 1 分覚え、同じ id のイベントが届くと中身を見ずに「本物」とする。
// 届いたイベントの id が中身から計算したものと合っているかも見ていない。そのため、本物のイベントの id のまま
// 書いた人・種類・本文を差し替えた偽物（偽の Zap の受領・偽のプロフィール・偽のフォロー一覧）が通ってしまう。
// 購読に届いたイベントは、id が中身から計算したものと同じときだけ受け取る（NDK の isValid に足す）
import { NDKEvent } from "@nostr-dev-kit/ndk";

/** id が中身から計算したものと同じか */
export function idMatchesContent(event) {
  if (typeof event?.id !== "string" || !/^[0-9a-f]{64}$/.test(event.id)) return false;
  try {
    const e = event instanceof NDKEvent ? event : new NDKEvent(undefined, event);
    return e.getEventHash() === event.id;
  } catch {
    return false;
  }
}

const desc = Object.getOwnPropertyDescriptor(NDKEvent.prototype, "isValid");
if (desc?.get && desc.configurable) {
  Object.defineProperty(NDKEvent.prototype, "isValid", {
    configurable: true,
    get() {
      return this.validate() && idMatchesContent(this);
    },
  });
}
