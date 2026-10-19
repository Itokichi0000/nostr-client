// 端末内の小さな設定保存（秘密情報は入れない。鍵は expo-secure-store 側）
import Storage from "expo-sqlite/kv-store";

export const kv = {
  getItem: (key: string): string | null => Storage.getItemSync(key),
  setItem: (key: string, value: string): void => Storage.setItemSync(key, value),
  removeItem: (key: string): void => {
    Storage.removeItemSync(key);
  },
};
