// Web 版：パスワードで暗号化して保存した鍵（NIP-49 ncryptsec）を、使うときにパスワードで開く。
// 聞く画面は UnlockPrompt（ルートに 1 つ）。同時に何か所から頼まれても、聞くのは 1 回だけ
import { create } from "zustand";

type Request = {
  pubkey: string;
  /** 間違えたときの知らせ */
  error?: string;
  resolve: (password: string) => void;
  reject: (e: Error) => void;
};

export const useUnlockRequest = create<{ request: Request | null }>()(() => ({ request: null }));

export class UnlockDeclinedError extends Error {
  constructor() {
    super("鍵のロックを解除しなかったので、署名できませんでした");
  }
}

/** パスワードを聞く。「あとで」なら UnlockDeclinedError */
export function askPassword(pubkey: string, error?: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    useUnlockRequest.getState().request?.reject(new UnlockDeclinedError());
    useUnlockRequest.setState({ request: { pubkey, error, resolve, reject } });
  });
}

export function answerPassword(password: string) {
  const req = useUnlockRequest.getState().request;
  useUnlockRequest.setState({ request: null });
  req?.resolve(password);
}

export function declinePassword() {
  const req = useUnlockRequest.getState().request;
  useUnlockRequest.setState({ request: null });
  req?.reject(new UnlockDeclinedError());
}

/** パスワードを聞いている最中か（Esc で戻る操作と重ならないように） */
export function isUnlockOpen(): boolean {
  return useUnlockRequest.getState().request !== null;
}
