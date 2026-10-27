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
