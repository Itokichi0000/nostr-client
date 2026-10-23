// NDK が使う LRU キャッシュ（typescript-lru-cache）を、使うほど重くならないように直す。
//
// このキャッシュは、入れるたび（set）に「上限を超えていないか」を見るために size を読み、
// size は期限の切れたものを探して全部の項目をなめる（cleanCache）。NDK は届いたイベントを 1 件ごとに
// 「見たイベント」（最大 1 万件・5 分）へ入れるので、開いてから 5 分ほどのあいだに 1 件の重さが 1 万倍近くまで増え、
// 公開リレーでたくさん届くと、ブラウザがすぐに重くなっていた（CPU の使い方を計って見つけた）。
//
// ここでは上限を見るときに項目数をそのまま使い、期限の切れたものは古い側（末尾）からだけ外す。
// 期限の切れた項目は get のときにも外れる（ライブラリのまま）ので、返す値は変わらない
import { LRUCache } from "typescript-lru-cache";

type Node = { prev: Node | null; isExpired: boolean };
type Internals = {
  tail: Node | null;
  lookupTable: Map<unknown, Node>;
  maxSizeInternal: number;
  removeNodeFromListAndLookupTable: (node: Node) => void;
  enforceSizeLimit: () => void;
};

const proto = LRUCache.prototype as unknown as Internals;
// ライブラリの中身が変わっていたら（版が上がったなど）触らない
if (typeof proto.enforceSizeLimit === "function" && typeof proto.removeNodeFromListAndLookupTable === "function") {
  proto.enforceSizeLimit = function (this: Internals) {
    let node = this.tail;
    while (node !== null && (this.lookupTable.size > this.maxSizeInternal || node.isExpired)) {
      const prev = node.prev;
      this.removeNodeFromListAndLookupTable(node);
      node = prev;
    }
  };
}
