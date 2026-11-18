// 投稿の遊びで「開いた」状態を、投稿の id ごとに覚える（このアプリを開いているあいだだけ。lib/noteMemory.ts と同じ形）：
// めくったスクラッチ・開けた手紙。一覧（FlashList）は行を使い回すので、行の中の useState だけでは、
// 画面の外へ出て戻ってくると、また銀色・封筒に戻ってしまう。
// 端末には保存しない（開き直したら、もう一度こすれる・開けられる）。ログアウトで忘れる（nostr/forgetAccount.ts）

/** 覚えておく投稿の数（新しく開いたものから） */
const MAX = 500;
const scratched = new Set<string>();
const letters = new Set<string>();

function put(set: Set<string>, id: string | undefined) {
  if (!id) return;
  set.delete(id);
  set.add(id);
  if (set.size > MAX) set.delete(set.values().next().value as string);
}

/** スクラッチをめくったか */
export const isScratched = (id: string | undefined): boolean => !!id && scratched.has(id);
export const rememberScratched = (id: string | undefined) => put(scratched, id);

/** 手紙を開けたか */
export const isLetterOpened = (id: string | undefined): boolean => !!id && letters.has(id);
export const rememberLetterOpened = (id: string | undefined) => put(letters, id);

/** ログアウトのとき（次の人に、前の人が開いたものを持ち越さない） */
export function forgetPostPlayMemory() {
  scratched.clear();
  letters.clear();
}
