// NDK（3.0.3）の署名の確かめを直す。NDK より先に読み込む（ndk.ts のいちばん上）。
//
// NDK は確かめた結果を「イベントの id → 結果」で 1 分覚え、同じ id のイベントが届くと中身を見ずに「本物」とする。
// しかも届いたイベントの id が中身から計算したものと合っているかは見ていない。そのため、だれかの本物の投稿の id を
// そのまま使い、書いた人（pubkey）・本文・種類を差し替えた偽物を送ると、本物として通ってしまう
// （ほかの人になりすました投稿・偽の Zap の受領・偽のフォロー一覧など）。
// 購読に届いたイベントは、id が中身から計算したものと同じときだけ受け取る（NDK の isValid に足す）。
// id の計算（ハッシュ）は署名の確かめよりずっと軽い
import { NDKEvent } from "@nostr-dev-kit/ndk";

type Checkable = { id?: string; validate: () => boolean; getEventHash: () => string };

/** id が中身から計算したものと同じか */
export function idMatchesContent(event: Pick<Checkable, "id" | "getEventHash">): boolean {
  if (typeof event.id !== "string" || !/^[0-9a-f]{64}$/.test(event.id)) return false;
  try {
    return event.getEventHash() === event.id;
  } catch {
    return false;
  }
}

const desc = Object.getOwnPropertyDescriptor(NDKEvent.prototype, "isValid");
// ライブラリの中身が変わっていたら（版が上がったなど）触らない
if (desc?.get && desc.configurable) {
  Object.defineProperty(NDKEvent.prototype, "isValid", {
    configurable: true,
    get(this: Checkable) {
      return this.validate() && idMatchesContent(this);
    },
  });
}

