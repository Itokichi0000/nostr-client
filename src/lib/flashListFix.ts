// FlashList（2.0）が、隠れているあいだに一覧が減るとエラーの画面になるのを直す。
//
// Web 版の ListGuard は、ほかの画面を開いているあいだ一覧を React の Activity（hidden）で止める。
// 止めると FlashList の後片付け（effect の cleanup）が走り、RecyclerViewManager は「捨てた」（_isDisposed）になる。
// その状態でデータが届いて一覧が減ると（ミュート・通知の入れ替えなど）、processDataUpdate は
// 見えている行を計算し直せず（updateScrollOffset が何もしない）、前の「見えている行」のまま描く行を決めるので、
// もうない行（data[index] が undefined）の keyExtractor を呼んで落ちていた（2026-10-27 本人の報告、Mac アプリ）。
//
// ここでは、捨てた状態のあいだも、データが変わったときだけは計算し直させる。見えるようになれば、ライブラリが自分で戻す
import { RecyclerViewManager } from "@shopify/flash-list/dist/recyclerview/RecyclerViewManager";

type Internals = { _isDisposed: boolean; processDataUpdate: () => void };

const proto = RecyclerViewManager.prototype as unknown as Internals;
// ライブラリの中身が変わっていたら（版が上がったなど）触らない
if (typeof proto.processDataUpdate === "function") {
  const original = proto.processDataUpdate;
  proto.processDataUpdate = function (this: Internals) {
    if (this._isDisposed !== true) return original.call(this);
    this._isDisposed = false;
    try {
      original.call(this);
    } finally {
      this._isDisposed = true;
    }
  };
}

// 行の大きさの知らせ（onLayout）が、一覧が減ったあとに届くと、もうない行の番号で getLayout を呼び、
// 「index out of bounds, not enough layouts」を投げていた（描いている途中ではなく知らせの中なので画面は戻るが、
// Web ではページのエラー、iPhone の開発ビルドでは赤い画面になる）。出してすぐ消す行（タイムラインの偽の署名の投稿を、
// 見えたときに確かめて隠す：nostr/verifyShown.ts）で起きやすい。もうない行には空の大きさを返す
// （FlashList は大きさが合わないとして、一覧を測り直すだけ）。描くときの行の番号は processDataUpdate がそろえる
type Manager = { layoutManager?: { getLayoutCount?: () => number }; getLayout: (index: number) => unknown };
const manager = RecyclerViewManager.prototype as unknown as Manager;
if (typeof manager.getLayout === "function") {
  const getLayout = manager.getLayout;
  manager.getLayout = function (this: Manager, index: number) {
    const count = this.layoutManager?.getLayoutCount?.();
    if (typeof count === "number" && index >= count) return { x: 0, y: 0, width: 0, height: 0 };
    return getLayout.call(this, index);
  };
}

// 隠れている一覧（Web 版でほかの画面を開いているあいだ・戻る途中で、まだ display: none のとき）を測ると、一覧の高さも行の高さも 0 になる。
// FlashList はそれをそのまま覚え、全部の行が同じ位置（0）に重なっているとして、全部の行（300 行ほど）を一度に描いていた
// （投稿を開いて戻るたびに、ホームが数秒止まっていた。2026-11-03 の測定で、戻る瞬間に 410 の違う行を描いていた）。
// 一覧の大きさが 0 と測られたときは、前の大きさのまま・行の大きさも覚え直さない。見えるようになって測り直したら、いつもどおり
type Sized = {
  layoutManager?: unknown;
  propsRef?: { horizontal?: boolean | null };
  updateLayoutParams: (windowSize: { width: number; height: number }, firstItemOffset: number) => void;
  modifyChildrenLayout: (layoutInfo: unknown[], dataLength: number) => boolean;
  __zeroWindow?: boolean;
};
const sized = RecyclerViewManager.prototype as unknown as Sized;
if (typeof sized.updateLayoutParams === "function" && typeof sized.modifyChildrenLayout === "function") {
  const updateLayoutParams = sized.updateLayoutParams;
  sized.updateLayoutParams = function (this: Sized, windowSize, firstItemOffset) {
    const main = this.propsRef?.horizontal ? windowSize?.width : windowSize?.height;
    this.__zeroWindow = !(typeof main === "number" && main > 0);
    if (this.__zeroWindow && this.layoutManager) return;
    return updateLayoutParams.call(this, windowSize, firstItemOffset);
  };
  const modifyChildrenLayout = sized.modifyChildrenLayout;
  sized.modifyChildrenLayout = function (this: Sized, layoutInfo, dataLength) {
    // 行の数（一覧が減った・増えた）は覚え直す。0 と測った行の大きさだけを捨てる
    // （行の数まで覚え直さないと、隠れているあいだに一覧が減ったとき、もうない行の keyExtractor を呼んで落ちる。10-42 章）
    if (this.__zeroWindow) return modifyChildrenLayout.call(this, [], dataLength);
    return modifyChildrenLayout.call(this, layoutInfo, dataLength);
  };
}
