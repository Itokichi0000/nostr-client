// Web 版（画面確認用）は localStorage を使う
export const kv = {
  getItem: (key: string): string | null => globalThis.localStorage?.getItem(key) ?? null,
  setItem: (key: string, value: string): void => globalThis.localStorage?.setItem(key, value),
  removeItem: (key: string): void => globalThis.localStorage?.removeItem(key),
};
