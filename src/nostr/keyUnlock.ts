// 保存した鍵を開くときの、本人の確かめ（Face ID・Touch ID・パスワード）。
// Web 版：パスワードで暗号化して保存した鍵（NIP-49 ncryptsec）を、使うときにパスワードで開く。
// 聞く画面は UnlockPrompt（ルートに 1 つ）。同じアカウントは聞くのを 1 回にまとめ、ほかのアカウントの頼みは順に聞く
// （前は、2 つ目のアカウントの頼みが 1 つ目を「あとで」にしていた）
import { create } from "zustand";
import { t } from "@/i18n";

type Request = {
  pubkey: string;
  /** 間違えたときの知らせ */
  error?: string;
  resolve: (password: string) => void;
  reject: (e: Error) => void;
};

type State = { request: Request | null; queue: Request[] };

export const useUnlockRequest = create<State>()(() => ({ request: null, queue: [] }));

export class UnlockDeclinedError extends Error {
  constructor() {
    super(t("鍵のロックを解除しなかったので、署名できませんでした"));
  }
}

/** いま出している頼みを片づけて、次の頼みを出す */
function next(): Request | null {
  const { request, queue } = useUnlockRequest.getState();
  const [head, ...rest] = queue;
  useUnlockRequest.setState({ request: head ?? null, queue: rest });
  return request;
}

/** パスワードを聞く。「あとで」なら UnlockDeclinedError */
export function askPassword(pubkey: string, error?: string): Promise<string> {
  return trackPrompt(
    new Promise<string>((resolve, reject) => {
      const req: Request = { pubkey, error, resolve, reject };
      const { request, queue } = useUnlockRequest.getState();
      if (!request) useUnlockRequest.setState({ request: req });
      else if (request.pubkey === pubkey) {
        // 同じアカウント（パスワードを間違えて聞き直すとき）は、いま出している頼みを置き換える
        request.reject(new UnlockDeclinedError());
        useUnlockRequest.setState({ request: req });
      } else useUnlockRequest.setState({ queue: [...queue.filter((q) => q.pubkey !== pubkey), req] });
    }),
  );
}

export function answerPassword(password: string) {
  next()?.resolve(password);
}

export function declinePassword() {
  next()?.reject(new UnlockDeclinedError());
}

/** パスワードを聞いている最中か（Esc で戻る操作と重ならないように） */
export function isUnlockOpen(): boolean {
  return useUnlockRequest.getState().request !== null;
}

// ─── 本人の確かめを待っているあいだ ─────────────────────────
// Face ID・Touch ID・パスワードの画面が出ているあいだは、署名を待つ上限（signers.ts の withSignerTimeout）を数えない。
// 数えていると、パスワードを思い出しているうちに DM が全部「読めなかった」になり、投稿は「署名アプリから返事がありません」になっていた

let prompts = 0;
const quietListeners = new Set<() => void>();

/** 本人の確かめを待っているあいだ、を数える */
export function trackPrompt<T>(promise: Promise<T>): Promise<T> {
  prompts += 1;
  const done = () => {
    prompts -= 1;
    if (prompts === 0) for (const fn of [...quietListeners]) fn();
  };
  promise.then(done, done);
  return promise;
}

/** いま本人の確かめの画面が出ているか */
export const isPrompting = () => prompts > 0;

/** 本人の確かめが終わったら一度だけ呼ぶ（いま出ていなければすぐ呼ぶ）。戻り値で取り消せる */
export function whenNotPrompting(fn: () => void): () => void {
  if (prompts === 0) {
    fn();
    return () => {};
  }
  const once = () => {
    quietListeners.delete(once);
    fn();
  };
  quietListeners.add(once);
  return () => quietListeners.delete(once);
}
